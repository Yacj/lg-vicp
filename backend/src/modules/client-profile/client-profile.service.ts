import { and, count, eq, isNull } from "drizzle-orm";
import type { DbExecutor } from "../../db/client.js";
import { aiConversations, departments, projects, users } from "../../db/schema.js";
import { CLIENT_APPS, PROJECT_VISIBILITY } from "../../shared/constants.js";
import { BusinessError } from "../../shared/errors.js";
import { buildDepartmentAncestorMap, departmentPathName } from "../../shared/department-tree.js";
import type { AuthUser } from "../../shared/auth-user.js";

export type ClientProfileSummary = {
  projects: {
    total: number;
    public: number;
  };
  conversations: {
    total: number;
  };
};

export type ClientSelectableDepartment = {
  id: string;
  name: string;
  pathName: string;
  hasChildren: boolean;
};

export async function getClientProfileSummary(input: {
  db: DbExecutor;
  userId: string;
}): Promise<ClientProfileSummary> {
  const ownedProjects = and(
    eq(projects.createdById, input.userId),
    isNull(projects.deletedAt)
  );
  const publicProjects = and(
    ownedProjects,
    eq(projects.visibility, PROJECT_VISIBILITY.PUBLIC)
  );
  const clientConversations = and(
    eq(aiConversations.userId, input.userId),
    eq(aiConversations.clientApp, CLIENT_APPS.C_APP),
    isNull(aiConversations.deletedAt)
  );

  const [[projectTotalRow], [publicProjectTotalRow], [conversationTotalRow]] = await Promise.all([
    input.db.select({ value: count() }).from(projects).where(ownedProjects),
    input.db.select({ value: count() }).from(projects).where(publicProjects),
    input.db.select({ value: count() }).from(aiConversations).where(clientConversations)
  ]);

  return {
    projects: {
      total: projectTotalRow?.value ?? 0,
      public: publicProjectTotalRow?.value ?? 0
    },
    conversations: {
      total: conversationTotalRow?.value ?? 0
    }
  };
}

/** 仅返回当前用户所属部门，用于个人中心展示「我的部门」；不再作为项目可见范围的候选来源。 */
export async function listClientSelectableDepartments(input: {
  db: DbExecutor;
  user: Pick<AuthUser, "departmentIds">;
}): Promise<ClientSelectableDepartment[]> {
  const userDepartmentIds = [...new Set(input.user.departmentIds ?? [])];
  if (userDepartmentIds.length === 0) return [];

  const rows = await loadDepartmentRows(input.db);
  return mapDepartmentOptions(rows, userDepartmentIds);
}

/**
 * 项目「按部门公开」的候选部门：**全部**未删除部门。
 *
 * 部门只是可见范围的目标，不再要求创建者本人属于该部门，
 * 因此这里不再按 user.departmentIds 过滤；写入侧只校验部门存在且未删除。
 */
export async function listClientAssignableDepartments(input: {
  db: DbExecutor;
}): Promise<ClientSelectableDepartment[]> {
  const rows = await loadDepartmentRows(input.db);
  return mapDepartmentOptions(rows)
    .sort((left, right) => left.pathName.localeCompare(right.pathName, "zh-Hans-CN"));
}

type DepartmentRow = { id: string; parentId: string | null; name: string };

async function loadDepartmentRows(db: DbExecutor): Promise<DepartmentRow[]> {
  return db.select({
    id: departments.id,
    parentId: departments.parentId,
    name: departments.name
  }).from(departments).where(isNull(departments.deletedAt));
}

function mapDepartmentOptions(
  rows: readonly DepartmentRow[],
  limitToIds?: readonly string[]
): ClientSelectableDepartment[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ancestorMap = buildDepartmentAncestorMap(rows);
  const childIds = new Set(rows.map((row) => row.parentId).filter((id): id is string => Boolean(id)));

  return (limitToIds ?? rows.map((row) => row.id)).flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [{
      id: row.id,
      name: row.name,
      pathName: departmentPathName(row.id, byId, ancestorMap),
      hasChildren: childIds.has(row.id)
    }];
  });
}

export async function updateClientBusinessProfile(db: DbExecutor, userId: string, input: { businessIdentity: "GENERAL" | "DESIGNER"; companyName?: string | null }) {
  const companyName = input.companyName?.trim() || null;
  if (input.businessIdentity === "DESIGNER" && !companyName) throw new BusinessError("设计师必须填写单位名称");
  const [updated] = await db.update(users).set({
    businessIdentity: input.businessIdentity,
    companyName,
    updatedAt: new Date()
  }).where(and(eq(users.id, userId), isNull(users.deletedAt))).returning({
    businessIdentity: users.businessIdentity,
    companyName: users.companyName
  });
  if (!updated) throw new BusinessError("用户不存在");
  return updated;
}