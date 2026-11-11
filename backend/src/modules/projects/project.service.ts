import { and, count, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { DbExecutor } from "../../db/client.js";
import { departments, projects, regions, userDepartments, users } from "../../db/schema.js";
import { getPagination } from "../../shared/pagination.js";
import { AUDIT_ACTIONS, AUTH_CLIENTS, PROJECT_VISIBILITY, USER_ROLES, VISIBILITY_POLICY } from "../../shared/constants.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { BusinessError } from "../../shared/errors.js";
import { canDeleteProject, canEditProject, canManageProject } from "../../shared/permissions.js";
import type { ProjectListScope } from "./project.schemas.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";

export type CreateProjectInput = {
  name: string;
  description?: string;
  region?: string;
  buildingType?: string;
  regionCode?: string | null;
  buildingTypeCode?: "RESIDENTIAL" | "PUBLIC" | null;
  visibility: typeof PROJECT_VISIBILITY[keyof typeof PROJECT_VISIBILITY];
  visibleDepartmentId?: string | null;
  includeChildDepartments?: boolean;
};

export type CreatedProjectListInput = {
  db: DbExecutor;
  ownerUserId: string;
  page: number;
  pageSize: number;
  visibility?: typeof PROJECT_VISIBILITY[keyof typeof PROJECT_VISIBILITY];
  keyword?: string;
};

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function projectKeywordWhere(keyword: string | undefined) {
  const normalized = keyword?.trim();
  if (!normalized) return undefined;
  const pattern = `%${escapeLikePattern(normalized)}%`;
  return or(
    ilike(projects.name, pattern),
    ilike(projects.region, pattern),
    ilike(projects.buildingType, pattern)
  );
}

export async function listCreatedProjects(input: CreatedProjectListInput) {
  const { skip, take } = getPagination(input.page, input.pageSize);
  const where = and(
    eq(projects.createdById, input.ownerUserId),
    isNull(projects.deletedAt),
    input.visibility ? eq(projects.visibility, input.visibility) : undefined,
    projectKeywordWhere(input.keyword)
  );

  const [items, [totalRow]] = await Promise.all([
    input.db.select().from(projects).where(where).orderBy(desc(projects.createdAt)).offset(skip).limit(take),
    input.db.select({ value: count() }).from(projects).where(where)
  ]);

  return {
    items,
    total: totalRow?.value ?? 0,
    page: input.page,
    pageSize: input.pageSize
  };
}

/**
 * C 端可见项目：自己创建的 + 部门/子部门可见 + 全局公开。
 * 过滤在 SQL 完成，不把全量项目下发给客户端。
 */
export function clientVisibleProjectWhere(user: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds">) {
  return and(
    isNull(projects.deletedAt),
    or(
      eq(projects.createdById, user.id),
      eq(projects.visibility, PROJECT_VISIBILITY.PUBLIC),
      ...departmentVisibilityBranches(user)
    )
  );
}

/** 部门可见的两个分支：精确匹配所属部门 / 含子部门时匹配所属部门及其祖先。 */
function departmentVisibilityBranches(user: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds">) {
  const departmentIds = user.departmentIds ?? [];
  const scopeIds = user.departmentScopeIds ?? departmentIds;
  const departmentExact = departmentIds.length > 0
    ? and(
        eq(projects.visibility, PROJECT_VISIBILITY.DEPARTMENT),
        eq(projects.includeChildDepartments, false),
        inArray(projects.visibleDepartmentId, departmentIds)
      )
    : undefined;
  const departmentWithChildren = scopeIds.length > 0
    ? and(
        eq(projects.visibility, PROJECT_VISIBILITY.DEPARTMENT),
        eq(projects.includeChildDepartments, true),
        inArray(projects.visibleDepartmentId, scopeIds)
      )
    : undefined;
  return [departmentExact, departmentWithChildren];
}

/**
 * 列表视图过滤（scope）：
 * - ALL：当前用户可访问合集（本人 + 全局公开 + 可访问部门公开）。
 * - PUBLIC：全局公开 + 本人可访问的部门公开（不含他人私有）。
 * - PRIVATE：本人私有项目（现有模型下没有合同共享，私有即本人）。
 *
 * scope 是视图过滤，不是存储权限类型；所有分支都先按授权范围收口，
 * 匿名或跨部门用户无法通过猜 ID 扩大范围。
 */
export function clientProjectScopeWhere(
  user: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds">,
  scope: ProjectListScope
) {
  if (scope === "ALL") return clientVisibleProjectWhere(user);
  if (scope === "PUBLIC") {
    return and(
      isNull(projects.deletedAt),
      or(
        eq(projects.visibility, PROJECT_VISIBILITY.PUBLIC),
        ...departmentVisibilityBranches(user),
        // 本人创建的非私有项目：可见部门里可能没有本人（例如公开给其他部门），
        // 但它确实处于「公开」状态，必须在「公开」视图里找得到。
        and(
          eq(projects.createdById, user.id),
          ne(projects.visibility, PROJECT_VISIBILITY.PRIVATE)
        )
      )
    );
  }
  return and(
    isNull(projects.deletedAt),
    eq(projects.createdById, user.id),
    eq(projects.visibility, PROJECT_VISIBILITY.PRIVATE)
  );
}

/** 当前用户可见项目按可见性分类的计数（与列表同一套授权过滤）。 */
export async function getClientProjectScopeCounts(input: {
  db: DbExecutor;
  user: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds">;
}) {
  const visible = clientVisibleProjectWhere(input.user);
  const [allRow, publicRow, privateRow] = await Promise.all([
    input.db.select({ value: count() }).from(projects).where(visible),
    input.db.select({ value: count() }).from(projects).where(clientProjectScopeWhere(input.user, "PUBLIC")),
    input.db.select({ value: count() }).from(projects).where(clientProjectScopeWhere(input.user, "PRIVATE"))
  ]);
  return {
    all: allRow[0]?.value ?? 0,
    public: publicRow[0]?.value ?? 0,
    private: privateRow[0]?.value ?? 0
  };
}

/** C 端授权范围内项目列表：分页、搜索、计数共用同一 where。 */
export async function listClientProjects(input: {
  db: DbExecutor;
  user: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds">;
  scope: ProjectListScope;
  page: number;
  pageSize: number;
  keyword?: string;
}) {
  const { skip, take } = getPagination(input.page, input.pageSize);
  const where = and(
    clientProjectScopeWhere(input.user, input.scope),
    projectKeywordWhere(input.keyword)
  );
  const [items, [totalRow]] = await Promise.all([
    input.db.select().from(projects).where(where).orderBy(desc(projects.createdAt)).offset(skip).limit(take),
    input.db.select({ value: count() }).from(projects).where(where)
  ]);
  return {
    items,
    total: totalRow?.value ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    scope: input.scope
  };
}

/**
 * B 端平台项目范围：
 * - SUPER_ADMIN（B_ADMIN 令牌）看全平台。
 * - 其他后台账号只看到自己创建的项目，与详情/删除判定保持一致，
 *   避免「列表能看到、点进去 404/403」以及任意管理员默认可删他人项目。
 */
export function platformProjectScopeWhere(user: Pick<AuthUser, "id" | "role" | "clientType">) {
  if (user.role === USER_ROLES.SUPER_ADMIN && user.clientType === AUTH_CLIENTS.B_ADMIN) return undefined;
  return eq(projects.createdById, user.id);
}

export type ProjectStatistics = {
  total: number;
  public: number;
  private: number;
  department: number;
};

export async function getVisibleProjectStatistics(input: {
  db: DbExecutor;
  user: Pick<AuthUser, "id" | "role" | "clientType">;
}): Promise<ProjectStatistics> {
  const activeWhere = and(
    isNull(projects.deletedAt),
    platformProjectScopeWhere(input.user)
  );
  const [totalRow, publicRow, privateRow, departmentRow] = await Promise.all([
    input.db.select({ value: count() }).from(projects).where(activeWhere),
    input.db.select({ value: count() }).from(projects).where(and(activeWhere, eq(projects.visibility, PROJECT_VISIBILITY.PUBLIC))),
    input.db.select({ value: count() }).from(projects).where(and(activeWhere, eq(projects.visibility, PROJECT_VISIBILITY.PRIVATE))),
    input.db.select({ value: count() }).from(projects).where(and(activeWhere, eq(projects.visibility, PROJECT_VISIBILITY.DEPARTMENT)))
  ]);
  return {
    total: totalRow[0]?.value ?? 0,
    public: publicRow[0]?.value ?? 0,
    private: privateRow[0]?.value ?? 0,
    department: departmentRow[0]?.value ?? 0
  };
}

export type PlatformProjectListItem = {
  id: string;
  name: string;
  visibility: typeof projects.$inferSelect["visibility"];
  visibleDepartmentId: string | null;
  includeChildDepartments: boolean;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  createdById: string;
  createdByName: string | null;
  ownerDepartmentId: string | null;
  ownerDepartmentName: string | null;
};

/**
 * 创建者主部门子查询：只用于表达式本身，JOIN ON 不能引用 SELECT 别名。
 * 先前 `.as("owner_department_id")` 再 `eq(departments.id, alias)` 会生成
 * `ON departments.id = owner_department_id`，PostgreSQL 报 column does not exist。
 */
export function ownerDepartmentIdSql() {
  return sql<string | null>`(
    select ud.department_id from ${userDepartments} ud
    where ud.user_id = ${projects.createdById}
    order by ud.is_primary desc, ud.created_at asc
    limit 1
  )`;
}

export function platformProjectSelect(db: DbExecutor) {
  const ownerDeptId = ownerDepartmentIdSql();
  return db.select({
    id: projects.id,
    name: projects.name,
    visibility: projects.visibility,
    visibleDepartmentId: projects.visibleDepartmentId,
    includeChildDepartments: projects.includeChildDepartments,
    status: projects.status,
    createdAt: projects.createdAt,
    updatedAt: projects.updatedAt,
    createdById: projects.createdById,
    createdByName: users.displayName,
    ownerDepartmentId: sql<string | null>`${ownerDeptId}`.as("owner_department_id"),
    ownerDepartmentName: departments.name
  }).from(projects)
    .leftJoin(users, eq(users.id, projects.createdById))
    .leftJoin(departments, sql`${departments.id} = ${ownerDeptId}`);
}

export async function listPlatformProjects(input: {
  db: DbExecutor;
  page: number;
  pageSize: number;
  visibility?: typeof PROJECT_VISIBILITY[keyof typeof PROJECT_VISIBILITY];
  keyword?: string;
  /** 当前操作者：用于按对象投影 canView/canEdit/canDelete，并限定列表范围。 */
  actor: Pick<AuthUser, "id" | "role" | "clientType">;
}) {
  const { skip, take } = getPagination(input.page, input.pageSize);
  const where = and(
    isNull(projects.deletedAt),
    // 列表与详情/删除同一套范围：非超管只能看自己创建的项目。
    platformProjectScopeWhere(input.actor),
    input.visibility ? eq(projects.visibility, input.visibility) : undefined,
    projectKeywordWhere(input.keyword)
  );

  const [items, [totalRow]] = await Promise.all([
    platformProjectSelect(input.db).where(where).orderBy(desc(projects.createdAt)).offset(skip).limit(take),
    input.db.select({ value: count() }).from(projects).where(where)
  ]);

  const actor = input.actor as AuthUser;
  return {
    // 列表与详情共用 canManageProject/canEditProject/canDeleteProject，
    // 前端不再靠「字段缺失即视为可删」推断权限。
    items: items.map((item) => ({
      ...item,
      canManage: canManageProject(actor, item),
      canEdit: canEditProject(actor, item),
      canDelete: canDeleteProject(actor, item)
    })),
    total: totalRow?.value ?? 0,
    page: input.page,
    pageSize: input.pageSize
  };
}

export async function getPlatformProject(input: { db: DbExecutor; id: string }) {
  const [item] = await platformProjectSelect(input.db).where(and(
    eq(projects.id, input.id),
    isNull(projects.deletedAt)
  )).limit(1);
  return item ?? null;
}

/**
 * 可见部门只做「存在且未删除」校验。
 *
 * 产品决策（2026-10-28）：部门是可见范围的目标，不是权限来源，
 * 创建者不需要属于该部门。管理员把可见范围收敛到部门时，同样不受本人部门限制。
 */
export async function assertVisibleDepartmentAssignable(db: DbExecutor, departmentId: string | null | undefined) {
  if (!departmentId) return;
  const [row] = await db.select({ id: departments.id }).from(departments).where(and(
    eq(departments.id, departmentId),
    isNull(departments.deletedAt)
  )).limit(1);
  if (!row) throw new BusinessError("可见部门不存在");
}

export type UpdateProjectInput = {
  name?: string;
  description?: string;
  region?: string;
  buildingType?: string;
  regionCode?: string | null;
  buildingTypeCode?: "RESIDENTIAL" | "PUBLIC" | null;
};

async function withPublishedProjectIdentity<T extends { region?: string; buildingType?: string; regionCode?: string | null; buildingTypeCode?: "RESIDENTIAL" | "PUBLIC" | null }>(db: DbExecutor, patch: T): Promise<T> {
  const next = { ...patch };
  if (next.regionCode) {
    const [row] = await db.select({
      name: regions.name,
      provinceName: regions.provinceName
    }).from(regions).where(and(eq(regions.code, next.regionCode), eq(regions.status, "PUBLISHED"))).limit(1);
    if (!row) throw new BusinessError("请选择已发布的城市");
    if (next.region === undefined) next.region = [row.provinceName, row.name].filter(Boolean).join("");
  }
  if (next.buildingType === undefined && next.buildingTypeCode === "RESIDENTIAL") next.buildingType = "居住建筑";
  if (next.buildingType === undefined && next.buildingTypeCode === "PUBLIC") next.buildingType = "公共建筑";
  return next;
}

export async function updateProjectInTransaction(input: {
  db: DbExecutor;
  request: FastifyRequest;
  actor: AuthUser;
  project: typeof projects.$inferSelect;
  patch: UpdateProjectInput;
}) {
  const patch = await withPublishedProjectIdentity(input.db, input.patch);
  const [updated] = await input.db.update(projects)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(projects.id, input.project.id))
    .returning();

  await writeAuditLog({
    db: input.db,
    request: input.request,
    actor: input.actor,
    projectId: input.project.id,
    action: AUDIT_ACTIONS.PROJECT_UPDATED,
    targetType: "project",
    targetId: input.project.id,
    beforeJson: input.project,
    afterJson: updated
  });

  return updated!;
}

/**
 * 切换项目可见范围。
 *
 * 变更只影响「项目元数据」的可见范围：不扩大已有私有资料的可见性。
 * 已存在的 AI 会话、附件、AI 记忆、报告草稿与 PDF 仍按内容所有权与「已发布」判定，
 * 因此把 PRIVATE 改成 PUBLIC 不会让历史私有资料变成他人可读。
 */
export async function updateProjectVisibilityInTransaction(input: {
  db: DbExecutor;
  request: FastifyRequest;
  actor: AuthUser;
  project: typeof projects.$inferSelect;
  visibility: typeof PROJECT_VISIBILITY[keyof typeof PROJECT_VISIBILITY];
  visibleDepartmentId?: string | null;
  includeChildDepartments?: boolean;
}) {
  const nextDepartmentId = input.visibility === PROJECT_VISIBILITY.DEPARTMENT
    ? (input.visibleDepartmentId ?? input.project.visibleDepartmentId)
    : null;
  const [updated] = await input.db.update(projects)
    .set({
      visibility: input.visibility,
      visibleDepartmentId: nextDepartmentId,
      // 非部门可见时子部门开关无意义，统一回落默认值，避免残留造成后续误判。
      includeChildDepartments: input.visibility === PROJECT_VISIBILITY.DEPARTMENT
        ? (input.includeChildDepartments ?? input.project.includeChildDepartments)
        : true,
      updatedAt: new Date()
    })
    .where(eq(projects.id, input.project.id))
    .returning();

  await writeAuditLog({
    db: input.db,
    request: input.request,
    actor: input.actor,
    projectId: input.project.id,
    action: AUDIT_ACTIONS.PROJECT_VISIBILITY_CHANGED,
    targetType: "project",
    targetId: input.project.id,
    beforeJson: {
      visibility: input.project.visibility,
      visibleDepartmentId: input.project.visibleDepartmentId,
      includeChildDepartments: input.project.includeChildDepartments
    },
    afterJson: {
      visibility: updated!.visibility,
      visibleDepartmentId: updated!.visibleDepartmentId,
      includeChildDepartments: updated!.includeChildDepartments
    }
  });

  return updated!;
}

export async function createProjectInTransaction(input: {
  db: DbExecutor;
  request: FastifyRequest;
  actor: AuthUser;
  project: CreateProjectInput;
}) {
  await assertVisibleDepartmentAssignable(input.db, input.project.visibleDepartmentId);
  const project = await withPublishedProjectIdentity(input.db, input.project);
  const [created] = await input.db.insert(projects).values({
    name: project.name,
    description: project.description,
    region: project.region,
    regionCode: project.regionCode,
    buildingType: project.buildingType,
    buildingTypeCode: project.buildingTypeCode,
    visibility: input.project.visibility,
    visibleDepartmentId: input.project.visibility === PROJECT_VISIBILITY.DEPARTMENT
      ? (input.project.visibleDepartmentId ?? null)
      : null,
    includeChildDepartments: input.project.visibility === PROJECT_VISIBILITY.DEPARTMENT
      ? (input.project.includeChildDepartments ?? true)
      : true,
    visibilityPolicy: VISIBILITY_POLICY.LOGGED_IN_USERS,
    createdById: input.actor.id
  }).returning();

  await writeAuditLog({
    db: input.db,
    request: input.request,
    actor: input.actor,
    projectId: created!.id,
    action: AUDIT_ACTIONS.PROJECT_CREATED,
    targetType: "project",
    targetId: created!.id,
    afterJson: created
  });

  return created!;
}

export async function deleteProjectInTransaction(input: {
  db: DbExecutor;
  request: FastifyRequest;
  actor: AuthUser;
  project: typeof projects.$inferSelect;
}) {
  await input.db.update(projects).set({ deletedAt: new Date(), status: "deleted", updatedAt: new Date() })
    .where(eq(projects.id, input.project.id));
  await writeAuditLog({
    db: input.db,
    request: input.request,
    actor: input.actor,
    projectId: input.project.id,
    action: AUDIT_ACTIONS.PROJECT_DELETED,
    targetType: "project",
    targetId: input.project.id,
    beforeJson: input.project
  });
}
