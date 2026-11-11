/**
 * 地区与气候区主数据服务。
 *
 * 为什么这些表不走 md-workflow 的版本化实体：
 * 城市是 337 条基础主数据、按行维护、不做版本派生（每次改动有审计日志可追溯），
 * 与「产品系列/构造方案」那种需要版本并存 + 派生新草稿的实体形态不同。
 * 状态机仍沿用 md_review_status 的五个状态，保证 B 端交互一致。
 */
import { and, asc, count, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { DbExecutor } from "../../db/client.js";
import {
  climateZones,
  insulationSystems,
  regionStandardTexts,
  regions,
  standardApplicability,
  systemThicknessRules,
  thermalStandardLimits
} from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { AppError, NotFoundError } from "../../shared/errors.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import type { GeoRegionCreateBody, GeoRegionUpdateBody, GeoReviewAction } from "./geo.schemas.js";

type ReviewStatus = "DRAFT" | "PENDING_REVIEW" | "APPROVED" | "PUBLISHED" | "DISABLED" | "REJECTED";
type BuildingType = "RESIDENTIAL" | "PUBLIC";

const REVIEW_TRANSITIONS: Record<GeoReviewAction["action"], { from: ReviewStatus[]; to: ReviewStatus; permissionHint: string }> = {
  SUBMIT: { from: ["DRAFT", "REJECTED"], to: "PENDING_REVIEW", permissionHint: "提交审核" },
  APPROVE: { from: ["PENDING_REVIEW"], to: "APPROVED", permissionHint: "审核通过" },
  REJECT: { from: ["PENDING_REVIEW"], to: "REJECTED", permissionHint: "驳回" },
  PUBLISH: { from: ["APPROVED"], to: "PUBLISHED", permissionHint: "发布" },
  DISABLE: { from: ["PUBLISHED"], to: "DISABLED", permissionHint: "停用" }
};

/** 城市名与省份名会进入编码，必须拦住分隔符与空白，避免出现「浙江-杭 州市」这类脏码 */
function assertCleanName(value: string, label: string) {
  if (/[-·•/\\|]/u.test(value)) throw new AppError("GEO_NAME_INVALID", `${label}不能包含 - · / \\ | 等分隔符`, 400, { errorCode: "GEO_NAME_INVALID" });
  if (value !== value.trim()) throw new AppError("GEO_NAME_INVALID", `${label}首尾不能有空白`, 400, { errorCode: "GEO_NAME_INVALID" });
}

/** 业务校验错误：HTTP 200 + 错误码，符合本仓库「业务错误不当 5xx」的约定 */
function geoError(code: string, message: string): never {
  throw new AppError(code, message, 400, { errorCode: code });
}

export function buildRegionCode(provinceName: string, name: string) {
  return `${provinceName}-${name}`;
}

function toRegionDto(row: typeof regions.$inferSelect) {
  return {
    id: row.id,
    code: row.code,
    nationalCode: row.nationalCode,
    sourceNo: row.sourceNo,
    name: row.name,
    shortName: row.shortName,
    provinceName: row.provinceName,
    climateZoneCode: row.climateZoneCode,
    zoneLevelOne: row.zoneLevelOne,
    zoneLevelTwo: row.zoneLevelTwo,
    mappingNote: row.mappingNote,
    aliases: row.aliases,
    lifecycle: row.lifecycle,
    supersededByCode: row.supersededByCode,
    status: row.status,
    approvedAt: row.approvedAt,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt
  };
}

export async function listRegions(db: DbExecutor, query: {
  keyword?: string; provinceName?: string; climateZoneCode?: string; status?: string; page: number; pageSize: number;
}) {
  const filters = [
    query.status ? eq(regions.status, query.status as ReviewStatus) : undefined,
    query.provinceName ? eq(regions.provinceName, query.provinceName) : undefined,
    query.climateZoneCode ? eq(regions.climateZoneCode, query.climateZoneCode) : undefined,
    query.keyword
      ? or(ilike(regions.name, `%${query.keyword}%`), ilike(regions.code, `%${query.keyword}%`), ilike(regions.provinceName, `%${query.keyword}%`))
      : undefined
  ].filter(Boolean);
  const where = filters.length ? and(...filters) : undefined;
  const items = await db.select().from(regions).where(where)
    .orderBy(asc(regions.sourceNo), asc(regions.provinceName), asc(regions.name))
    .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
  const [totalRow] = await db.select({ value: count() }).from(regions).where(where);
  return { items: items.map(toRegionDto), total: Number(totalRow?.value ?? 0), page: query.page, pageSize: query.pageSize };
}

export async function getRegionDetail(db: DbExecutor, id: string) {
  const [row] = await db.select().from(regions).where(eq(regions.id, id)).limit(1);
  if (!row) throw new NotFoundError("地区不存在");
  const texts = await db.select().from(regionStandardTexts).where(eq(regionStandardTexts.regionId, id));
  return {
    ...toRegionDto(row),
    standards: texts.map(text => ({
      id: text.id,
      buildingType: text.buildingType,
      standardText: text.standardText,
      standardNo: text.standardNo,
      status: text.status
    }))
  };
}

export async function createRegion(db: DbExecutor, request: FastifyRequest, actor: AuthUser, body: GeoRegionCreateBody) {
  assertCleanName(body.name, "城市名称");
  assertCleanName(body.provinceName, "省份名称");
  const code = body.code ?? buildRegionCode(body.provinceName, body.name);
  const [duplicate] = await db.select({ id: regions.id }).from(regions).where(eq(regions.code, code)).limit(1);
  if (duplicate) geoError("GEO_REGION_DUPLICATE", `编码「${code}」已存在`);
  const [zone] = await db.select({ code: climateZones.code }).from(climateZones).where(eq(climateZones.code, body.climateZoneCode)).limit(1);
  if (!zone) geoError("GEO_CLIMATE_ZONE_NOT_FOUND", `气候区「${body.climateZoneCode}」不存在，请先维护气候区`);

  const [created] = await db.insert(regions).values({
    code,
    name: body.name,
    shortName: body.shortName ?? body.name.replace(/(地区|林区|市|盟)$/u, ""),
    provinceName: body.provinceName,
    climateZoneCode: body.climateZoneCode,
    zoneLevelOne: body.zoneLevelOne,
    zoneLevelTwo: body.zoneLevelTwo,
    mappingNote: body.mappingNote,
    aliases: body.aliases ?? [],
    status: "DRAFT",
    createdById: actor.id,
    updatedById: actor.id
  }).returning();
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.MD_ENTITY_CREATED, targetType: "region", targetId: created!.id,
    afterJson: { code, name: body.name, provinceName: body.provinceName }
  });
  return toRegionDto(created!);
}

export async function updateRegion(db: DbExecutor, request: FastifyRequest, actor: AuthUser, id: string, body: GeoRegionUpdateBody) {
  const [before] = await db.select().from(regions).where(eq(regions.id, id)).limit(1);
  if (!before) throw new NotFoundError("地区不存在");

  /**
   * 已发布城市按字段加锁，而不是整行禁改：
   * - 身份字段（省份、城市名）决定编码，编码被项目/标准限值引用 → 改了会静默错位，禁止直接改；
   * - 描述字段（气候区、一/二级分区、来源说明、别名、短名、国标码）可改，属数据修正，审计留痕。
   */
  const identityChanged = (body.name !== undefined && body.name !== before.name)
    || (body.provinceName !== undefined && body.provinceName !== before.provinceName);
  if (before.status === "PUBLISHED" && identityChanged) {
    geoError("GEO_REGION_IDENTITY_LOCKED", "已发布地区不能修改省份或城市名称（会改变编码）。如需变更请先停用，并登记旧编码重定向");
  }
  if (body.name) assertCleanName(body.name, "城市名称");
  if (body.provinceName) assertCleanName(body.provinceName, "省份名称");

  const nextCode = identityChanged
    ? buildRegionCode(body.provinceName ?? before.provinceName ?? "", body.name ?? before.name)
    : before.code;
  if (nextCode !== before.code) {
    const [duplicate] = await db.select({ id: regions.id }).from(regions).where(and(eq(regions.code, nextCode), ne(regions.id, id))).limit(1);
    if (duplicate) geoError("GEO_REGION_DUPLICATE", `编码「${nextCode}」已存在`);
  }
  if (body.climateZoneCode && body.climateZoneCode !== before.climateZoneCode) {
    const [zone] = await db.select({ code: climateZones.code }).from(climateZones).where(eq(climateZones.code, body.climateZoneCode)).limit(1);
    if (!zone) geoError("GEO_CLIMATE_ZONE_NOT_FOUND", `气候区「${body.climateZoneCode}」不存在，请先维护气候区`);
  }
  const [updated] = await db.update(regions).set({
    code: nextCode,
    name: body.name ?? before.name,
    shortName: body.shortName ?? before.shortName,
    provinceName: body.provinceName ?? before.provinceName,
    climateZoneCode: body.climateZoneCode ?? before.climateZoneCode,
    zoneLevelOne: body.zoneLevelOne ?? before.zoneLevelOne,
    zoneLevelTwo: body.zoneLevelTwo ?? before.zoneLevelTwo,
    mappingNote: body.mappingNote ?? before.mappingNote,
    aliases: body.aliases ?? before.aliases,
    nationalCode: body.nationalCode === undefined ? before.nationalCode : body.nationalCode,
    updatedById: actor.id,
    updatedAt: new Date()
  }).where(eq(regions.id, id)).returning();
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.MD_ENTITY_UPDATED, targetType: "region", targetId: id,
    beforeJson: { code: before.code, name: before.name, climateZoneCode: before.climateZoneCode },
    afterJson: { code: updated!.code, name: updated!.name, climateZoneCode: updated!.climateZoneCode }
  });
  return toRegionDto(updated!);
}

export async function deleteRegion(db: DbExecutor, request: FastifyRequest, actor: AuthUser, id: string) {
  const [before] = await db.select().from(regions).where(eq(regions.id, id)).limit(1);
  if (!before) throw new NotFoundError("地区不存在");
  if (before.status !== "DRAFT") geoError("GEO_REGION_DELETE_FORBIDDEN", "只有草稿地区可以删除，已提交/已发布的请停用");
  await db.delete(regionStandardTexts).where(eq(regionStandardTexts.regionId, id));
  await db.delete(regions).where(eq(regions.id, id));
  await writeAuditLog({
    db, request, actor,
    action: AUDIT_ACTIONS.MD_ENTITY_DELETED, targetType: "region", targetId: id,
    beforeJson: { code: before.code, name: before.name }
  });
  return { id };
}

export async function transitionRegion(db: DbExecutor, request: FastifyRequest, actor: AuthUser, id: string, action: GeoReviewAction) {
  const [before] = await db.select().from(regions).where(eq(regions.id, id)).limit(1);
  if (!before) throw new NotFoundError("地区不存在");
  const rule = REVIEW_TRANSITIONS[action.action];
  if (!rule.from.includes(before.status)) {
    geoError("GEO_STATUS_TRANSITION_INVALID", `当前状态「${before.status}」不能执行${rule.permissionHint}`);
  }
  if (action.action === "REJECT" && !action.note) geoError("GEO_REJECT_NOTE_REQUIRED", "驳回必须填写原因");
  if (action.action === "PUBLISH" && !before.climateZoneCode) {
    geoError("GEO_PUBLISH_REQUIRES_ZONE", "缺少气候区不能发布");
  }
  const now = new Date();
  const [updated] = await db.update(regions).set({
    status: rule.to,
    approvedById: rule.to === "APPROVED" ? actor.id : before.approvedById,
    approvedAt: rule.to === "APPROVED" ? now : before.approvedAt,
    publishedById: rule.to === "PUBLISHED" ? actor.id : before.publishedById,
    publishedAt: rule.to === "PUBLISHED" ? now : before.publishedAt,
    rejectReason: rule.to === "REJECTED" ? action.note : before.rejectReason,
    approvalNote: rule.to === "APPROVED" ? action.note ?? before.approvalNote : before.approvalNote,
    updatedById: actor.id,
    updatedAt: now
  }).where(and(eq(regions.id, id), eq(regions.status, before.status))).returning();
  if (!updated) geoError("GEO_STATUS_CHANGED", "地区状态已被其他操作改变，请刷新后重试");

  const auditAction = rule.to === "PENDING_REVIEW" ? AUDIT_ACTIONS.MD_ENTITY_SUBMITTED
    : rule.to === "APPROVED" ? AUDIT_ACTIONS.MD_ENTITY_APPROVED
      : rule.to === "REJECTED" ? AUDIT_ACTIONS.MD_ENTITY_REJECTED
        : rule.to === "PUBLISHED" ? AUDIT_ACTIONS.MD_ENTITY_PUBLISHED
          : AUDIT_ACTIONS.MD_ENTITY_DISABLED;
  await writeAuditLog({
    db, request, actor, action: auditAction, targetType: "region", targetId: id,
    beforeJson: { status: before.status }, afterJson: { status: updated.status, note: action.note ?? null }
  });
  return toRegionDto(updated);
}

/**
 * 城市 × 建筑类型的节能标准文本维护。
 *
 * 文本只是「依据展示」，不参与数值判断，因此修改后保留原状态并留审计痕；
 * 参与判断的 K 限值走 thermal_standard_limits，必须另走审核发布，两者不能混。
 */
export async function upsertRegionStandardText(
  db: DbExecutor,
  request: FastifyRequest,
  actor: AuthUser,
  regionId: string,
  body: { buildingType: BuildingType; standardText: string; standardNo?: string }
) {
  const [region] = await db.select().from(regions).where(eq(regions.id, regionId)).limit(1);
  if (!region) throw new NotFoundError("地区不存在");
  const [existing] = await db.select().from(regionStandardTexts).where(and(
    eq(regionStandardTexts.regionId, regionId),
    eq(regionStandardTexts.buildingType, body.buildingType)
  )).limit(1);

  const values = {
    regionId,
    buildingType: body.buildingType,
    standardText: body.standardText,
    standardNo: body.standardNo ?? existing?.standardNo ?? null,
    updatedById: actor.id,
    updatedAt: new Date()
  };
  const [row] = existing
    ? await db.update(regionStandardTexts).set(values).where(eq(regionStandardTexts.id, existing.id)).returning()
    : await db.insert(regionStandardTexts).values({
      ...values,
      // 新行跟随所在城市状态：已发布城市补录文本后立即可见，草稿城市则一起等审核
      status: region.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT",
      createdById: actor.id,
      evidenceSource: "B端手工维护"
    }).returning();

  await writeAuditLog({
    db, request, actor,
    action: existing ? AUDIT_ACTIONS.MD_ENTITY_UPDATED : AUDIT_ACTIONS.MD_ENTITY_CREATED,
    targetType: "region_standard_text", targetId: row!.id,
    beforeJson: existing ? { standardText: existing.standardText, status: existing.status } : null,
    afterJson: { regionCode: region.code, buildingType: body.buildingType, standardText: body.standardText }
  });
  return row!;
}

export async function listClimateZones(db: DbExecutor, query: { status?: string; page: number; pageSize: number }) {
  const where = query.status ? eq(climateZones.status, query.status as ReviewStatus) : undefined;
  const items = await db.select().from(climateZones).where(where)
    .orderBy(asc(climateZones.sortOrder), asc(climateZones.code))
    .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
  const [totalRow] = await db.select({ value: count() }).from(climateZones).where(where);
  return { items, total: Number(totalRow?.value ?? 0), page: query.page, pageSize: query.pageSize };
}

export async function upsertClimateZone(db: DbExecutor, request: FastifyRequest, actor: AuthUser, body: {
  code?: string; name: string; levelOneName?: string; designPrinciple?: string; sortOrder?: number;
}) {
  if (!body.code) geoError("GEO_CLIMATE_ZONE_CODE_REQUIRED", "新增气候区必须提供分区代码");
  const [existing] = await db.select().from(climateZones).where(eq(climateZones.code, body.code)).limit(1);
  const values = {
    code: body.code,
    name: body.name,
    levelOneName: body.levelOneName,
    designPrinciple: body.designPrinciple,
    sortOrder: body.sortOrder ?? existing?.sortOrder ?? 0,
    updatedById: actor.id,
    updatedAt: new Date()
  };
  const [row] = existing
    ? await db.update(climateZones).set(values).where(eq(climateZones.code, body.code)).returning()
    : await db.insert(climateZones).values({ ...values, status: "PUBLISHED", createdById: actor.id, publishedById: actor.id, publishedAt: new Date() }).returning();
  await writeAuditLog({
    db, request, actor,
    action: existing ? AUDIT_ACTIONS.MD_ENTITY_UPDATED : AUDIT_ACTIONS.MD_ENTITY_CREATED,
    targetType: "climate_zone", targetId: row!.id,
    afterJson: { code: row!.code, name: row!.name }
  });
  return row!;
}

/** 治理报表：读 v_region_orphan_codes，只展示，不提供批量改写入口 */
export async function listOrphanCodes(db: DbExecutor) {
  const rows = await db.execute<{ source_table: string; raw_value: string; row_count: number }>(
    sql`select source_table, raw_value, row_count from v_region_orphan_codes order by row_count desc, raw_value asc limit 500`
  );
  return { items: (rows as unknown as Array<{ source_table: string; raw_value: string; row_count: number }>) };
}

// ---------------------------------------------------------------- C 端只读

/** 只返回已发布地区，按编码稳定排序；不做模糊联想，避免把「朝阳」联想成多个城市 */
export async function searchPublishedRegions(db: DbExecutor, query: { keyword?: string; limit: number }) {
  const where = and(
    eq(regions.status, "PUBLISHED"),
    query.keyword
      ? or(ilike(regions.name, `%${query.keyword}%`), ilike(regions.code, `%${query.keyword}%`), ilike(regions.provinceName, `%${query.keyword}%`))
      : undefined
  );
  const items = await db.select({
    code: regions.code,
    name: regions.name,
    shortName: regions.shortName,
    provinceName: regions.provinceName,
    climateZoneCode: regions.climateZoneCode,
    zoneLevelTwo: regions.zoneLevelTwo
  }).from(regions).where(where)
    .orderBy(asc(regions.sourceNo), asc(regions.name))
    .limit(query.limit);
  return { items };
}

/**
 * 城市 × 建筑类型的标准范围。
 * 只返回已发布的标准文本与已发布且按部位/类型核验过的 K 限值；
 * 限值缺失是正常结果，不允许用气候区或邻市数据补齐。
 */
export async function getStandardScope(db: DbExecutor, code: string, buildingType: BuildingType, applicationPart?: "EXTERNAL_WALL" | "ROOF") {
  const [region] = await db.select().from(regions).where(and(eq(regions.code, code), eq(regions.status, "PUBLISHED"))).limit(1);
  if (!region) throw new NotFoundError("城市不存在或尚未发布");

  const texts = await db.select().from(regionStandardTexts).where(and(
    eq(regionStandardTexts.regionId, region.id),
    eq(regionStandardTexts.buildingType, buildingType),
    eq(regionStandardTexts.status, "PUBLISHED")
  ));
  const limits = await db.select({
    id: thermalStandardLimits.id,
    basisCode: thermalStandardLimits.basisCode,
    basisName: thermalStandardLimits.basisName,
    clauseRef: thermalStandardLimits.clauseRef,
    limitKValue: thermalStandardLimits.limitKValue,
    applicationPart: thermalStandardLimits.applicationPart,
    buildingType: thermalStandardLimits.buildingType,
    limitKExclusive: thermalStandardLimits.limitKExclusive,
    sourcePageLabel: thermalStandardLimits.sourcePageLabel
  }).from(thermalStandardLimits).where(and(
    eq(thermalStandardLimits.regionCode, code),
    eq(thermalStandardLimits.status, "PUBLISHED"),
    eq(thermalStandardLimits.buildingType, buildingType),
    applicationPart ? eq(thermalStandardLimits.applicationPart, applicationPart) : undefined
  ));

  return {
    region: {
      code: region.code,
      name: region.name,
      provinceName: region.provinceName,
      climateZoneCode: region.climateZoneCode,
      zoneLevelOne: region.zoneLevelOne,
      zoneLevelTwo: region.zoneLevelTwo,
      mappingNote: region.mappingNote
    },
    buildingType,
    standardTexts: texts.map(text => ({ standardText: text.standardText, standardNo: text.standardNo, evidenceRef: text.evidenceRef })),
    /** 空数组表示尚未为该城市配置已核验限值，前端必须提示「需输入设计目标 K」 */
    verifiedLimits: limits,
    /** 标准文本存在但限值未核验：明确告知不可据此断言达标（Q03） */
    limitsVerification: limits.length ? "VERIFIED" : "UNVERIFIED"
  };
}

/**
 * 已发布最低厚度规则里，没有规则或部位为空的体系对所有部位可见；
 * 只写了某一部位的体系，不能出现在另一个部位的选项里。
 */
export function systemVisibleForPart(
  rules: Array<{ systemId: string; applicationPart: "EXTERNAL_WALL" | "ROOF" | null }>,
  systemId: string,
  applicationPart?: "EXTERNAL_WALL" | "ROOF"
) {
  if (!applicationPart) return true;
  const own = rules.filter(rule => rule.systemId === systemId);
  if (own.length === 0 || own.some(rule => rule.applicationPart == null)) return true;
  return own.some(rule => rule.applicationPart === applicationPart);
}

/** C 端可选体系：只返回已发布体系，按名称稳定排序（D12：不硬编码业务名称） */
export async function listPublishedSystems(db: DbExecutor, applicationPart?: "EXTERNAL_WALL" | "ROOF") {
  const items = await db.select({
    id: insulationSystems.id,
    code: insulationSystems.code,
    name: insulationSystems.name,
    systemType: insulationSystems.systemType
  }).from(insulationSystems).where(eq(insulationSystems.status, "PUBLISHED")).orderBy(asc(insulationSystems.name));
  if (!applicationPart) return { items };
  const rules = await db.select({
    systemId: systemThicknessRules.systemId,
    applicationPart: systemThicknessRules.applicationPart
  }).from(systemThicknessRules).where(eq(systemThicknessRules.status, "PUBLISHED"));
  return { items: items.filter(item => systemVisibleForPart(rules, item.id, applicationPart)) };
}

/** 标准适用性（供合规解释引用，不参与候选筛选） */
export async function listStandardApplicability(db: DbExecutor, code: string) {
  return db.select().from(standardApplicability).where(and(
    eq(standardApplicability.regionCode, code),
    inArray(standardApplicability.status, ["PUBLISHED", "APPROVED"])
  ));
}
