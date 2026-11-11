/**
 * 体系最低厚度规则。
 *
 * 作用：把「这个体系在什么部位、什么计算方法下，最少做多厚」变成可维护的主数据。
 * 没有配置时 C 端只能标「最低厚度待核验」，不能给出正式推荐（T12）。
 *
 * 唯一性：同一体系 + 同一计算方式 + 同一部位只允许一条有效规则；
 * 三条都可能为空（表示通用），因此按 COALESCE 的表达式唯一索引判重。
 */
import { and, asc, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { FastifyRequest } from "fastify";
import type { DbExecutor } from "../../db/client.js";
import { insulationSystems, systemThicknessRules } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { AppError, NotFoundError } from "../../shared/errors.js";
import { getPagination } from "../../shared/pagination.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";

type RuleInput = {
  calculationMode?: "EQUIVALENT" | "LAYERED" | null;
  applicationPart?: "EXTERNAL_WALL" | "ROOF" | null;
  minThicknessMm: number;
  maxThicknessMm?: number | null;
  note?: string | null;
};

function ruleError(code: string, message: string): never {
  throw new AppError(code, message, 400, { errorCode: code });
}

function toDto(row: typeof systemThicknessRules.$inferSelect) {
  return {
    id: row.id,
    systemId: row.systemId,
    calculationMode: row.calculationMode,
    applicationPart: row.applicationPart,
    minThicknessMm: row.minThicknessMm,
    maxThicknessMm: row.maxThicknessMm,
    note: row.note,
    status: row.status,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

/** 同体系同范围只能有一条规则；空值用 IS NULL 比较，不能用 = null */
async function assertScopeAvailable(
  db: DbExecutor,
  systemId: string,
  scope: { calculationMode?: string | null; applicationPart?: string | null },
  excludeId?: string
) {
  const [existing] = await db.select({ id: systemThicknessRules.id }).from(systemThicknessRules).where(and(
    eq(systemThicknessRules.systemId, systemId),
    scope.calculationMode ? eq(systemThicknessRules.calculationMode, scope.calculationMode as never) : isNull(systemThicknessRules.calculationMode),
    scope.applicationPart ? eq(systemThicknessRules.applicationPart, scope.applicationPart as never) : isNull(systemThicknessRules.applicationPart),
    excludeId ? ne(systemThicknessRules.id, excludeId) : undefined
  )).limit(1);
  if (existing) ruleError("THICKNESS_RULE_DUPLICATE", "该体系在相同计算方法与部位下已有规则，请直接修改现有规则");
}

async function requireSystem(app: FastifyInstance, systemId: string) {
  const [system] = await app.db.select({ id: insulationSystems.id, name: insulationSystems.name })
    .from(insulationSystems).where(eq(insulationSystems.id, systemId)).limit(1);
  if (!system) throw new NotFoundError("保温体系不存在");
  return system;
}

export async function listThicknessRules(
  app: FastifyInstance,
  query: { page: number; pageSize: number; systemId?: string; status?: string }
) {
  const { skip, take } = getPagination(query.page, query.pageSize);
  const where = and(
    query.systemId ? eq(systemThicknessRules.systemId, query.systemId) : undefined,
    query.status ? eq(systemThicknessRules.status, query.status as never) : undefined
  );
  const items = await app.db.select().from(systemThicknessRules).where(where)
    .orderBy(asc(systemThicknessRules.systemId), asc(systemThicknessRules.minThicknessMm))
    .limit(take).offset(skip);
  const [totalRow] = await app.db.select({ value: count() }).from(systemThicknessRules).where(where);
  return { items: items.map(toDto), total: Number(totalRow?.value ?? 0), page: query.page, pageSize: query.pageSize };
}

export async function createThicknessRule(
  app: FastifyInstance, request: FastifyRequest, actor: AuthUser, systemId: string, input: RuleInput
) {
  const system = await requireSystem(app, systemId);
  await assertScopeAvailable(app.db, systemId, input);
  return app.db.transaction(async tx => {
    const [created] = await tx.insert(systemThicknessRules).values({
      systemId,
      calculationMode: input.calculationMode ?? null,
      applicationPart: input.applicationPart ?? null,
      minThicknessMm: input.minThicknessMm,
      maxThicknessMm: input.maxThicknessMm ?? null,
      note: input.note ?? null,
      status: "DRAFT",
      createdById: actor.id,
      updatedById: actor.id
    }).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.MD_ENTITY_CREATED, targetType: "system_thickness_rule", targetId: created!.id,
      afterJson: { systemId, systemName: system.name, minThicknessMm: created!.minThicknessMm }
    });
    return toDto(created!);
  });
}

export async function updateThicknessRule(
  app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string, input: Partial<RuleInput>
) {
  const [existing] = await app.db.select().from(systemThicknessRules).where(eq(systemThicknessRules.id, id)).limit(1);
  if (!existing) throw new NotFoundError("厚度规则不存在");
  if (existing.status === "PUBLISHED") {
    ruleError("THICKNESS_RULE_PUBLISHED_IMMUTABLE", "已发布规则不能直接修改，请先新增一条并停用旧规则");
  }
  const nextMin = input.minThicknessMm ?? existing.minThicknessMm ?? 0;
  const nextMax = input.maxThicknessMm === undefined ? existing.maxThicknessMm : input.maxThicknessMm;
  if (nextMax != null && nextMax < nextMin) ruleError("THICKNESS_RULE_RANGE_INVALID", "最大厚度不能小于最小厚度");
  await assertScopeAvailable(app.db, existing.systemId, {
    calculationMode: input.calculationMode === undefined ? existing.calculationMode : input.calculationMode,
    applicationPart: input.applicationPart === undefined ? existing.applicationPart : input.applicationPart
  }, id);

  return app.db.transaction(async tx => {
    const [updated] = await tx.update(systemThicknessRules).set({
      calculationMode: input.calculationMode === undefined ? existing.calculationMode : input.calculationMode,
      applicationPart: input.applicationPart === undefined ? existing.applicationPart : input.applicationPart,
      minThicknessMm: nextMin,
      maxThicknessMm: nextMax,
      note: input.note === undefined ? existing.note : input.note,
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(systemThicknessRules.id, id)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.MD_ENTITY_UPDATED, targetType: "system_thickness_rule", targetId: id,
      beforeJson: { minThicknessMm: existing.minThicknessMm, maxThicknessMm: existing.maxThicknessMm },
      afterJson: { minThicknessMm: updated!.minThicknessMm, maxThicknessMm: updated!.maxThicknessMm }
    });
    return toDto(updated!);
  });
}

export async function publishThicknessRule(
  app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string
) {
  const [existing] = await app.db.select().from(systemThicknessRules).where(eq(systemThicknessRules.id, id)).limit(1);
  if (!existing) throw new NotFoundError("厚度规则不存在");
  if (existing.status !== "DRAFT") ruleError("THICKNESS_RULE_STATUS_INVALID", `当前状态「${existing.status}」不能发布`);
  return app.db.transaction(async tx => {
    const [updated] = await tx.update(systemThicknessRules).set({
      status: "PUBLISHED",
      publishedById: actor.id,
      publishedAt: new Date(),
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(systemThicknessRules.id, id)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.MD_ENTITY_PUBLISHED, targetType: "system_thickness_rule", targetId: id,
      afterJson: { systemId: existing.systemId, minThicknessMm: existing.minThicknessMm }
    });
    return toDto(updated!);
  });
}

export async function deleteThicknessRule(
  app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string
) {
  const [existing] = await app.db.select().from(systemThicknessRules).where(eq(systemThicknessRules.id, id)).limit(1);
  if (!existing) throw new NotFoundError("厚度规则不存在");
  if (existing.status !== "DRAFT") ruleError("THICKNESS_RULE_DELETE_FORBIDDEN", "只有草稿规则可以删除，已发布的请停用");
  await app.db.delete(systemThicknessRules).where(eq(systemThicknessRules.id, id));
  await writeAuditLog({
    db: app.db, request, actor,
    action: AUDIT_ACTIONS.MD_ENTITY_DELETED, targetType: "system_thickness_rule", targetId: id,
    beforeJson: { systemId: existing.systemId, minThicknessMm: existing.minThicknessMm }
  });
  return { id };
}

/**
 * 供 C 端/推荐器查询：给定体系 + 部位 + 计算方法，取已发布规则中**最严格**的下限。
 * 返回 null 表示未配置——调用方必须据此标「最低厚度待核验」，不得假设一个默认值。
 */
export async function resolveMinThickness(
  db: DbExecutor,
  systemIds: readonly string[],
  applicationPart: "EXTERNAL_WALL" | "ROOF",
  calculationMode: "EQUIVALENT" | "LAYERED"
) {
  if (!systemIds.length) return null;
  const rows = await db.select().from(systemThicknessRules).where(and(
    inArray(systemThicknessRules.systemId, [...systemIds]),
    eq(systemThicknessRules.status, "PUBLISHED"),
    sql`(coalesce(${systemThicknessRules.applicationPart}, '') in (${applicationPart}, ''))`,
    sql`(coalesce(${systemThicknessRules.calculationMode}, '') in (${calculationMode}, ''))`
  ));
  if (!rows.length) return null;
  // 多条同时命中时取最大下限：安全侧优先，宁可要求更厚
  const minThicknessMm = Math.max(...rows.map(row => row.minThicknessMm ?? 0));
  return { minThicknessMm, matchedRules: rows.map(toDto) };
}

/**
 * 按系统分别解析最低厚度。
 *
 * 一个部位可能同时挂了多个体系（例如外墙用 A、屋面用 B），各体系最低厚度不同，
 * 不能把某一个值套到所有体系上。命中多条规则时**按数值取大**（安全侧）。
 * 返回 Map<systemId, minThicknessMm>；系统没有规则时不出现在 Map 里，
 * 由推荐层回退到「该批候选里该体系最薄的一档」。
 */
export async function resolveMinThicknessBySystem(
  db: DbExecutor,
  systemIds: readonly string[],
  applicationPart: "EXTERNAL_WALL" | "ROOF",
  calculationMode: "EQUIVALENT" | "LAYERED"
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (!systemIds.length) return result;
  const rows = await db.select().from(systemThicknessRules).where(and(
    inArray(systemThicknessRules.systemId, [...systemIds]),
    eq(systemThicknessRules.status, "PUBLISHED"),
    sql`(coalesce(${systemThicknessRules.applicationPart}, '') in (${applicationPart}, ''))`,
    sql`(coalesce(${systemThicknessRules.calculationMode}, '') in (${calculationMode}, ''))`
  ));
  for (const row of rows) {
    const value = row.minThicknessMm ?? 0;
    const current = result.get(row.systemId);
    if (current == null || value > current) result.set(row.systemId, value);
  }
  return result;
}
