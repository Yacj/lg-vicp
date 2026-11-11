import type { AuthUser } from "../../shared/auth-user.js";
import { canManageProject, canViewProject, canViewProjectContent } from "../../shared/permissions.js";
import type { FileRecord } from "../../db/schema.js";

export function canAccessSourceFile(user: AuthUser, file: Pick<FileRecord, "ownerUserId">): boolean {
  return user.role === "SUPER_ADMIN" || file.ownerUserId === user.id;
}

/**
 * 项目文件访问：
 * - 创建者 / B 端超级管理员：可读项目内全部文件。
 * - 其他项目可见用户：只能读自己上传的项目文件。
 *
 * 项目可见性不等于项目资料可见：共享项目的其他成员不能读取创建者的私有附件。
 * 报告 PDF/HTML 等产物虽然带 projectId，但只走报告接口的「已发布」门禁，
 * 不得经文件接口绕过（见 isReportArtifactFile）。
 */
export function canReadProjectFile(
  user: AuthUser,
  file: Pick<FileRecord, "ownerUserId" | "projectId">,
  project?: { id: string; createdById: string; visibility: "PUBLIC" | "PRIVATE" | "DEPARTMENT" },
): boolean {
  if (!file.projectId || !project || project.id !== file.projectId) return false;
  if (canViewProjectContent(user, project)) return true;
  return canViewProject(user, project) && file.ownerUserId === user.id;
}

export function canDeleteProjectFile(user: AuthUser, file: Pick<FileRecord, "ownerUserId" | "projectId">, project?: { id: string; createdById: string; visibility: "PUBLIC" | "PRIVATE" | "DEPARTMENT" }): boolean {
  if (!file.projectId) return canAccessSourceFile(user, file);
  return Boolean(project && file.projectId === project.id && canManageProject(user, project));
}
