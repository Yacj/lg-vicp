import { and, count, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { DbExecutor } from "../../db/client.js";
import { aiConversations, departments, files, projects, users } from "../../db/schema.js";
import { CLIENT_APPS, PROJECT_VISIBILITY } from "../../shared/constants.js";
import { BusinessError, NotFoundError } from "../../shared/errors.js";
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

/**
 * 用户身份（普通用户 / 设计师）**一次性绑定**：
 * - 未绑定：允许写入，单位名称选填（设计师也不再强制，见迁移 0070）；
 * - 已绑定：再次提交同一身份只允许补/改单位名称，身份本身不可变更。
 */
export async function updateClientBusinessProfile(db: DbExecutor, userId: string, input: { businessIdentity: "GENERAL" | "DESIGNER"; companyName?: string | null }) {
  const companyName = input.companyName?.trim() || null;
  const [current] = await db.select({ businessIdentity: users.businessIdentity }).from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
  if (!current) throw new BusinessError("用户不存在");
  if (current.businessIdentity && current.businessIdentity !== input.businessIdentity) {
    throw new BusinessError("身份已绑定，不能修改");
  }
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

export const CLIENT_AVATAR_MIME_TYPES = ["image/jpeg", "image/png"] as const;

/** 预签名有效期：与 company/company.service.ts 保持一致，读 process.env 避免服务层强依赖 env 校验。 */
function previewUrlExpiresSeconds() {
  return Number(process.env.STORAGE_PRESIGN_EXPIRES_SECONDS) || 900;
}

/** 头像展示地址按需签名，不落库：预签名地址有有效期，写入用户表会过期失效。 */
export async function signClientAvatarUrl(
  app: FastifyInstance,
  avatarFileId: string | null | undefined
): Promise<string | null> {
  if (!avatarFileId) return null;
  const map = await signClientAvatarUrls(app, [avatarFileId]);
  return map.get(avatarFileId) ?? null;
}

/** 批量签名：列表页按页一次查 files，避免逐行 N+1。 */
export async function signClientAvatarUrls(
  app: FastifyInstance,
  avatarFileIds: ReadonlyArray<string | null | undefined>
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!app.storage?.createPreviewUrl) return result;
  const ids = [...new Set(avatarFileIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return result;
  const rows = await app.db.select({ id: files.id, objectKey: files.objectKey, status: files.status }).from(files)
    .where(and(inArray(files.id, ids), isNull(files.deletedAt)));
  const expires = previewUrlExpiresSeconds();
  await Promise.all(rows.map(async (row) => {
    if (row.status !== "READY") return;
    result.set(row.id, await app.storage.createPreviewUrl(row.objectKey, expires));
  }));
  return result;
}

/** C 端资料：昵称 + 头像。头像只接受本人上传、已就绪的 JPG/PNG 文件。 */
export async function updateClientBasicProfile(app: FastifyInstance, userId: string, input: {
  displayName?: string;
  avatarFileId?: string | null;
}) {
  const patch: { displayName?: string; avatarFileId?: string | null; updatedAt: Date } = { updatedAt: new Date() };

  if (typeof input.displayName === "string") {
    const displayName = input.displayName.trim();
    if (!displayName) throw new BusinessError("昵称不能为空");
    if (displayName.length > 30) throw new BusinessError("昵称不能超过 30 个字符");
    patch.displayName = displayName;
  }

  if (input.avatarFileId !== undefined) {
    if (input.avatarFileId === null) {
      patch.avatarFileId = null;
    } else {
      const [file] = await app.db.select({
        ownerUserId: files.ownerUserId,
        mimeType: files.mimeType,
        status: files.status
      }).from(files).where(and(eq(files.id, input.avatarFileId), isNull(files.deletedAt))).limit(1);
      if (!file || file.ownerUserId !== userId) throw new NotFoundError("头像文件不存在，请重新上传");
      if (!(CLIENT_AVATAR_MIME_TYPES as readonly string[]).includes(file.mimeType)) {
        throw new BusinessError("头像仅支持 JPG、PNG 图片");
      }
      if (file.status !== "READY") throw new BusinessError("头像还未上传完成，请稍后重试");
      patch.avatarFileId = input.avatarFileId;
    }
  }

  const [updated] = await app.db.update(users).set(patch)
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
    .returning({
      displayName: users.displayName,
      avatarFileId: users.avatarFileId,
      businessIdentity: users.businessIdentity,
      companyName: users.companyName
    });
  if (!updated) throw new BusinessError("用户不存在");

  return {
    ...updated,
    avatarUrl: await signClientAvatarUrl(app, updated.avatarFileId)
  };
}