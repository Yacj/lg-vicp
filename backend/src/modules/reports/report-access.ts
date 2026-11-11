/**
 * 报告访问与项目绑定：report.projectId 可空。
 *
 * 权限矩阵（与项目可见性解耦）：
 * - 创建者 / B 端超级管理员：可查看全部状态、可管理。
 * - 其他登录用户：仅当报告属于自己有权查看的项目 **且** 报告已显式发布（publishedAt 非空）
 *   才可只读查看正文与已生成文件；草稿、排队中、未发布报告、Snapshot 一律拒绝。
 *
 * 项目公开或部门可见 ≠ 自动公开创建者的报告；只有「发布」这一显式动作才扩大可见范围。
 */
import type { AuthUser } from "../../shared/auth-user.js";
import { ReportError } from "../../shared/report-errors.js";
import { canManageProject, canViewProject, canViewProjectContent } from "../../shared/permissions.js";
import { reportTypeDisplayName } from "./report-types.js";

export type ReportAccessRow = {
  id: string;
  projectId: string | null;
  createdById: string;
  reportType: string;
  contentJson: Record<string, unknown> | null;
};

export type ProjectSummary = {
  id: string;
  name: string;
  createdById: string;
  visibility: "PUBLIC" | "PRIVATE" | "DEPARTMENT";
  visibleDepartmentId?: string | null;
  includeChildDepartments?: boolean | null;
};

/** 会话有项目则继承；无项目则为 null。不要求用户再次选择项目。 */
export function resolveReportProjectId(conversationProjectId: string | null | undefined): string | null {
  return conversationProjectId ?? null;
}

export function assertReportProjectRequirement(options: {
  requiresProject: boolean;
  projectId: string | null | undefined;
}): void {
  if (options.requiresProject && !options.projectId) {
    throw new ReportError("REPORT_PROJECT_REQUIRED");
  }
}

/** 报告是否已显式发布。所有「他人可读」判定都必须经过这里，避免各自复制 publishedAt 判断。 */
export function isReportPublished(report: { publishedAt?: Date | null }): boolean {
  return Boolean(report.publishedAt);
}

/**
 * 查看报告：创建者/超管不受项目可见性影响；
 * 其他用户必须能看项目 **且** 报告已发布。
 */
export function canViewReport(
  user: AuthUser,
  report: Pick<ReportAccessRow, "createdById"> & { publishedAt?: Date | null },
  project: ProjectSummary | null
): boolean {
  if (project) {
    if (canViewProjectContent(user, project)) return true;
    return canViewProject(user, project) && isReportPublished(report);
  }
  return user.role === "SUPER_ADMIN" && user.clientType === "B_ADMIN" || report.createdById === user.id;
}

/** 管理报告（改、删、重新生成、发布、关联项目）：创建者/超管，或项目管理者。 */
export function canManageReport(
  user: AuthUser,
  report: Pick<ReportAccessRow, "createdById">,
  project: ProjectSummary | null
): boolean {
  /**
   * 报告创建者始终能管理自己的报告。
   * 以前一旦关联到别人的项目，判定只剩「项目创建人」，客户关联完反而管不了自己那份报告。
   */
  if (report.createdById === user.id) return true;
  if (project) return canManageProject(user, project);
  return user.role === "SUPER_ADMIN" && user.clientType === "B_ADMIN";
}

/**
 * 查看报告冻结快照：快照含候选、计算、企业配置等原始资料，
 * 只对创建者/超管开放，不因项目可见或报告发布而放开。
 */
export function canViewReportSnapshot(
  user: AuthUser,
  report: Pick<ReportAccessRow, "createdById">,
  project: ProjectSummary | null
): boolean {
  if (project) return canViewProjectContent(user, project);
  return user.role === "SUPER_ADMIN" && user.clientType === "B_ADMIN" || report.createdById === user.id;
}

export function reportListTitle(report: Pick<ReportAccessRow, "reportType" | "contentJson">): string {
  const raw = report.contentJson && typeof report.contentJson.title === "string"
    ? report.contentJson.title.trim()
    : "";
  if (raw) return raw;
  return reportTypeDisplayName(report.reportType);
}

export function toMyReportItem(report: ReportAccessRow & {
  status: string;
  createdAt: Date;
}, project: { id: string; name: string } | null) {
  return {
    id: report.id,
    title: reportListTitle(report),
    reportType: report.reportType,
    status: report.status,
    createdAt: report.createdAt,
    project: project ? { id: project.id, name: project.name } : null
  };
}
