/**
 * 授权项目上下文（authorizedProjectContext）。
 *
 * 供 06 AI 对话工作线消费的安全只读 DTO：项目权限、部门范围、内容所有权判定全部在
 * Backend 完成，调用方不得重新实现项目/部门权限判定。
 *
 * 关键边界：
 * - 元数据（名称/地区/建筑类型/说明）按项目可见性授予（canViewProject）。
 * - 私有资料（AI 会话数、报告数、AI 记忆、附件、Snapshot）只对内容所有者统计与下发；
 *   他人可见项目返回 0 与空数组，并用 contentAccess 明确标注原因，避免前端猜测。
 */
import { and, count, eq, isNotNull, isNull } from "drizzle-orm";
import type { DbExecutor } from "../../db/client.js";
import { aiConversations, projects, reports } from "../../db/schema.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { PROJECT_VISIBILITY } from "../../shared/constants.js";
import { canManageProject, canViewProject, canViewProjectContent } from "../../shared/permissions.js";

export const AUTHORIZED_PROJECT_CONTEXT_VERSION = 1;

export type ProjectContentAccessReason =
  /** 创建者或 B 端超级管理员：可见全部私有资料。 */
  | "OWNER"
  /** 项目对当前用户可见，但私有资料不属于当前用户。 */
  | "VISIBLE_NOT_OWNER"
  /** 项目不可见或已删除。 */
  | "NO_ACCESS";

export type AuthorizedProjectContext = {
  schemaVersion: typeof AUTHORIZED_PROJECT_CONTEXT_VERSION;
  project: {
    id: string;
    name: string;
    description: string | null;
    region: string | null;
    buildingType: string | null;
    visibility: typeof PROJECT_VISIBILITY[keyof typeof PROJECT_VISIBILITY];
    visibleDepartmentId: string | null;
    includeChildDepartments: boolean;
    createdById: string;
    status: string;
    updatedAt: Date;
  } | null;
  /** 当前用户对该项目的权限判定结果（只读事实，不是可提升的授权）。 */
  permissions: {
    canViewProject: boolean;
    canViewContent: boolean;
    canManageProject: boolean;
    canGenerateReport: boolean;
  };
  contentAccess: {
    reason: ProjectContentAccessReason;
    /** 私有资料是否可读；false 时下列统计一律为 0 / 空数组。 */
    granted: boolean;
    /** 不可读时的中文原因，可直接展示。 */
    message: string | null;
  };
  /** 仅内容所有者可见；其他情况为 0。 */
  counts: {
    conversations: number;
    reports: number;
    publishedReports: number;
  };
  /** 仅供模型/前端引用的简短中文描述；无项目或不可见时为 null。 */
  summary: string | null;
};

export function emptyAuthorizedProjectContext(): AuthorizedProjectContext {
  return {
    schemaVersion: AUTHORIZED_PROJECT_CONTEXT_VERSION,
    project: null,
    permissions: {
      canViewProject: false,
      canViewContent: false,
      canManageProject: false,
      canGenerateReport: false
    },
    contentAccess: { reason: "NO_ACCESS", granted: false, message: "项目不存在或无权查看" },
    counts: { conversations: 0, reports: 0, publishedReports: 0 },
    summary: null
  };
}

function projectSummaryLine(project: {
  name: string;
  description: string | null;
  region: string | null;
  buildingType: string | null;
}): string {
  return [
    `项目名称：${project.name}`,
    project.description ? `项目描述：${project.description}` : null,
    project.region ? `所在地区：${project.region}` : null,
    project.buildingType ? `建筑类型：${project.buildingType}` : null
  ].filter(Boolean).join("\n");
}

/**
 * 读取当前用户对某个项目的授权上下文。
 *
 * @param projectId 目标项目；null/undefined 表示会话未关联项目，返回空上下文而不是报错。
 */
export async function loadAuthorizedProjectContext(input: {
  db: DbExecutor;
  user: Pick<AuthUser, "id" | "role" | "clientType" | "departmentIds" | "departmentScopeIds">;
  projectId: string | null | undefined;
}): Promise<AuthorizedProjectContext> {
  if (!input.projectId) return emptyAuthorizedProjectContext();

  const [project] = await input.db.select().from(projects).where(and(
    eq(projects.id, input.projectId),
    isNull(projects.deletedAt)
  )).limit(1);
  if (!project) return emptyAuthorizedProjectContext();

  const user = input.user as AuthUser;
  if (!canViewProject(user, project)) return emptyAuthorizedProjectContext();

  const contentGranted = canViewProjectContent(user, project);
  const canManage = canManageProject(user, project);
  const counts = contentGranted
    ? await loadContentCounts(input.db, project.id)
    : { conversations: 0, reports: 0, publishedReports: 0 };

  return {
    schemaVersion: AUTHORIZED_PROJECT_CONTEXT_VERSION,
    project: {
      id: project.id,
      name: project.name,
      description: project.description,
      region: project.region,
      buildingType: project.buildingType,
      visibility: project.visibility,
      visibleDepartmentId: project.visibleDepartmentId,
      includeChildDepartments: project.includeChildDepartments,
      createdById: project.createdById,
      status: project.status,
      updatedAt: project.updatedAt
    },
    permissions: {
      canViewProject: true,
      canViewContent: contentGranted,
      canManageProject: canManage,
      canGenerateReport: canManage
    },
    contentAccess: contentGranted
      ? { reason: "OWNER", granted: true, message: null }
      : {
          reason: "VISIBLE_NOT_OWNER",
          granted: false,
          message: "该项目对当前账号可见，但创建者的 AI 会话、附件、记忆与报告草稿属于其私有资料，不随项目公开。"
        },
    counts,
    summary: projectSummaryLine(project)
  };
}

async function loadContentCounts(db: DbExecutor, projectId: string) {
  const activeConversations = and(
    eq(aiConversations.projectId, projectId),
    isNull(aiConversations.deletedAt)
  );
  const activeReports = and(
    eq(reports.projectId, projectId),
    isNull(reports.deletedAt)
  );
  const [conversationRow, reportRow, publishedRow] = await Promise.all([
    db.select({ value: count() }).from(aiConversations).where(activeConversations),
    db.select({ value: count() }).from(reports).where(activeReports),
    db.select({ value: count() }).from(reports).where(and(activeReports, isNotNull(reports.publishedAt)))
  ]);
  return {
    conversations: conversationRow[0]?.value ?? 0,
    reports: reportRow[0]?.value ?? 0,
    publishedReports: publishedRow[0]?.value ?? 0
  };
}
