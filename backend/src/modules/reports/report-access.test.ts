import { describe, expect, it } from "vitest";
import { ReportError } from "../../shared/report-errors.js";
import {
  assertReportProjectRequirement,
  canManageReport,
  canViewReport,
  canViewReportSnapshot,
  isReportPublished,
  reportListTitle,
  resolveReportProjectId,
  toMyReportItem
} from "./report-access.js";

const owner = { id: "u-1", role: "NORMAL_USER" } as const;
const other = { id: "u-2", role: "NORMAL_USER" } as const;
const admin = { id: "u-9", role: "SUPER_ADMIN", clientType: "B_ADMIN" } as const;
const privateProject = { id: "p-1", name: "苏州住宅", createdById: "u-1", visibility: "PRIVATE" as const };
const publicProject = { id: "p-2", name: "公开案例", createdById: "u-1", visibility: "PUBLIC" as const };

const published = { createdById: "u-1", publishedAt: new Date("2026-10-01T00:00:00Z") };
const draft = { createdById: "u-1", publishedAt: null };

describe("报告 projectId 可空", () => {
  it("会话有项目则报告继承项目，无项目则为 null", () => {
    expect(resolveReportProjectId("p-1")).toBe("p-1");
    expect(resolveReportProjectId(null)).toBeNull();
    expect(resolveReportProjectId(undefined)).toBeNull();
  });

  it("默认报告类型不要求项目；requiresProject 才拦截", () => {
    expect(() => assertReportProjectRequirement({ requiresProject: false, projectId: null })).not.toThrow();
    expect(() => assertReportProjectRequirement({ requiresProject: true, projectId: null }))
      .toThrow(ReportError);
    expect(() => assertReportProjectRequirement({ requiresProject: true, projectId: "p-1" })).not.toThrow();
  });
});

describe("无项目报告权限", () => {
  const report = { createdById: "u-1" };

  it("无项目报告仅创建者和超级管理员可看可管", () => {
    expect(canViewReport(owner as never, report, null)).toBe(true);
    expect(canManageReport(owner as never, report, null)).toBe(true);
    expect(canViewReport(other as never, report, null)).toBe(false);
    expect(canManageReport(admin as never, report, null)).toBe(true);
    expect(canManageReport({ ...admin, clientType: "C_APP" } as never, report, null)).toBe(false);
  });
});

describe("项目可见性不自动公开创建者的报告", () => {
  it("创建者始终可看可管，无论报告是否发布", () => {
    expect(canViewReport(owner as never, draft, privateProject)).toBe(true);
    expect(canViewReport(owner as never, draft, publicProject)).toBe(true);
    expect(canManageReport(owner as never, draft, publicProject)).toBe(true);
  });

  it("B 端超级管理员可看可管", () => {
    expect(canViewReport(admin as never, draft, publicProject)).toBe(true);
    expect(canManageReport(admin as never, draft, publicProject)).toBe(true);
  });

  it("公开项目 + 未发布报告：他人一律拒绝", () => {
    expect(canViewReport(other as never, draft, publicProject)).toBe(false);
    expect(canManageReport(other as never, draft, publicProject)).toBe(false);
  });

  it("公开项目 + 已发布报告：他人只读可看、不可管", () => {
    expect(canViewReport(other as never, published, publicProject)).toBe(true);
    expect(canManageReport(other as never, published, publicProject)).toBe(false);
  });

  it("私有项目 + 已发布报告：他人仍拒绝", () => {
    expect(canViewReport(other as never, published, privateProject)).toBe(false);
  });

  it("部门可见项目沿用部门范围判定，未命中则拒绝", () => {
    const departmentProject = {
      id: "p-3",
      name: "部门项目",
      createdById: "u-1",
      visibility: "DEPARTMENT" as const,
      visibleDepartmentId: "east",
      includeChildDepartments: true
    };
    const inDepartment = {
      id: "u-3",
      role: "NORMAL_USER",
      departmentIds: ["east-a"],
      departmentScopeIds: ["east-a", "east", "root"]
    } as const;
    const otherDepartment = {
      id: "u-4",
      role: "NORMAL_USER",
      departmentIds: ["west"],
      departmentScopeIds: ["west", "root"]
    } as const;

    expect(canViewReport(inDepartment as never, draft, departmentProject)).toBe(false);
    expect(canViewReport(inDepartment as never, published, departmentProject)).toBe(true);
    expect(canViewReport(otherDepartment as never, published, departmentProject)).toBe(false);
  });
});

describe("冻结快照只对内容所有者开放", () => {
  it("项目可见或报告已发布都不放开快照", () => {
    expect(canViewReportSnapshot(other as never, published, publicProject)).toBe(false);
    expect(canViewReportSnapshot(owner as never, published, publicProject)).toBe(true);
    expect(canViewReportSnapshot(admin as never, draft, publicProject)).toBe(true);
    expect(canViewReportSnapshot(other as never, published, null)).toBe(false);
  });
});

describe("发布判定", () => {
  it("只有 publishedAt 非空才算已发布", () => {
    expect(isReportPublished({ publishedAt: new Date() })).toBe(true);
    expect(isReportPublished({ publishedAt: null })).toBe(false);
    expect(isReportPublished({})).toBe(false);
  });
});

describe("我的报告列表项", () => {
  it("无项目时 project 为 null，不返回“无”", () => {
    const item = toMyReportItem({
      id: "r-1",
      projectId: null,
      createdById: "u-1",
      reportType: "energy_design",
      contentJson: { title: "节能说明" },
      status: "DRAFT",
      createdAt: new Date("2026-09-12T00:00:00.000Z")
    }, null);
    expect(item.project).toBeNull();
    expect(item.title).toBe("节能说明");
    expect(JSON.stringify(item)).not.toContain("无");
  });

  it("按项目筛选时返回项目摘要", () => {
    const item = toMyReportItem({
      id: "r-2",
      projectId: "p-1",
      createdById: "u-1",
      reportType: "design_note",
      contentJson: {},
      status: "READY",
      createdAt: new Date()
    }, { id: "p-1", name: "苏州住宅" });
    expect(item.project).toEqual({ id: "p-1", name: "苏州住宅" });
    expect(item.title).toBe("VICP 设计说明");
  });

  it("标题回退到报告类型中文名", () => {
    expect(reportListTitle({ reportType: "marketing_copy", contentJson: null })).toBe("VICP 项目说明");
    expect(reportListTitle({ reportType: "technical_scheme", contentJson: null })).toBe("综合技术方案报告");
    expect(reportListTitle({ reportType: "ai_conversation", contentJson: null })).toBe("AI对话整理报告");
  });
});
