import { describe, expect, it } from "vitest";
import type { AuthUser } from "../../shared/auth-user.js";
import {
  AUTHORIZED_PROJECT_CONTEXT_VERSION,
  emptyAuthorizedProjectContext,
  loadAuthorizedProjectContext
} from "./authorized-project-context.js";

const OWNER = "00000000-0000-4000-8000-0000000000a1";
const VIEWER = "00000000-0000-4000-8000-0000000000a2";
const OUTSIDER = "00000000-0000-4000-8000-0000000000a3";
const ADMIN = "00000000-0000-4000-8000-0000000000a4";
const EAST = "00000000-0000-4000-8000-0000000000d1";

const PROJECT_ID = "00000000-0000-4000-8000-0000000000b1";

type Row = Record<string, unknown>;

/**
 * 最小 DbExecutor 桩：只实现 loadAuthorizedProjectContext 实际使用的两种查询
 * （按 id + deleted_at 读项目、四个 count 查询），避免用内存库伪造 SQL 语义。
 */
function stubDb(options: { project?: Row | null; counts?: number[] }) {
  const counts = [...(options.counts ?? [])];
  return {
    select(projection?: Row) {
      const isCount = Boolean(projection && "value" in projection);
      const builder: any = {
        from() { return builder; },
        where() { return builder; },
        limit() {
          return Promise.resolve(options.project ? [options.project] : []);
        },
        then(resolve: (value: unknown) => void) {
          const value = counts.shift() ?? 0;
          return Promise.resolve(isCount ? [{ value }] : []).then(resolve);
        }
      };
      return builder;
    }
  } as never;
}

const projectRow: Row = {
  id: PROJECT_ID,
  name: "苏州住宅",
  description: "外墙保温改造",
  region: "江苏 · 苏州",
  buildingType: "居住建筑",
  visibility: "PUBLIC",
  visibleDepartmentId: null,
  includeChildDepartments: true,
  createdById: OWNER,
  status: "active",
  deletedAt: null,
  updatedAt: new Date("2026-10-01T00:00:00Z")
};

function user(id: string, extra: Partial<AuthUser> = {}): AuthUser {
  return {
    id,
    role: "NORMAL_USER",
    channelType: null,
    adminLoginEnabled: false,
    clientType: "C_APP",
    departmentIds: [],
    departmentScopeIds: [],
    ...extra
  };
}

const admin: AuthUser = {
  id: ADMIN,
  role: "SUPER_ADMIN",
  channelType: null,
  adminLoginEnabled: true,
  clientType: "B_ADMIN"
};

describe("authorizedProjectContext DTO", () => {
  it("空上下文结构稳定，便于 06 工作线直接消费", () => {
    const empty = emptyAuthorizedProjectContext();
    expect(empty.schemaVersion).toBe(AUTHORIZED_PROJECT_CONTEXT_VERSION);
    expect(empty.project).toBeNull();
    expect(empty.permissions).toEqual({
      canViewProject: false,
      canViewContent: false,
      canManageProject: false,
      canGenerateReport: false
    });
    expect(empty.contentAccess).toMatchObject({ reason: "NO_ACCESS", granted: false });
    expect(empty.counts).toEqual({ conversations: 0, reports: 0, publishedReports: 0 });
  });

  it("创建者获得完整内容与统计", async () => {
    const result = await loadAuthorizedProjectContext({
      db: stubDb({ project: projectRow, counts: [3, 2, 1] }),
      user: user(OWNER),
      projectId: PROJECT_ID
    });
    expect(result.project).toMatchObject({ id: PROJECT_ID, name: "苏州住宅", visibility: "PUBLIC" });
    expect(result.permissions).toEqual({
      canViewProject: true,
      canViewContent: true,
      canManageProject: true,
      canGenerateReport: true
    });
    expect(result.contentAccess).toEqual({ reason: "OWNER", granted: true, message: null });
    expect(result.counts).toEqual({ conversations: 3, reports: 2, publishedReports: 1 });
    expect(result.summary).toContain("苏州住宅");
    expect(result.summary).toContain("居住建筑");
  });

  it("B 端超级管理员同样获得内容访问", async () => {
    const result = await loadAuthorizedProjectContext({
      db: stubDb({ project: projectRow, counts: [5, 0, 0] }),
      user: admin,
      projectId: PROJECT_ID
    });
    expect(result.permissions.canViewContent).toBe(true);
    expect(result.counts.conversations).toBe(5);
  });

  it("他人可见项目：元数据可见，但私有资料一律不下发", async () => {
    const result = await loadAuthorizedProjectContext({
      db: stubDb({ project: projectRow, counts: [9, 9, 9] }),
      user: user(VIEWER, { departmentIds: [EAST], departmentScopeIds: [EAST] }),
      projectId: PROJECT_ID
    });
    expect(result.project?.name).toBe("苏州住宅");
    expect(result.permissions.canViewProject).toBe(true);
    expect(result.permissions.canViewContent).toBe(false);
    expect(result.permissions.canManageProject).toBe(false);
    expect(result.permissions.canGenerateReport).toBe(false);
    expect(result.contentAccess.reason).toBe("VISIBLE_NOT_OWNER");
    expect(result.contentAccess.granted).toBe(false);
    expect(result.contentAccess.message).toContain("不随项目公开");
    // 关键：即使真实存在 9 条会话/报告，他人也拿到 0
    expect(result.counts).toEqual({ conversations: 0, reports: 0, publishedReports: 0 });
  });

  it("私有项目对他人返回空上下文（不可猜 ID 探测）", async () => {
    const privateProject = { ...projectRow, visibility: "PRIVATE" };
    const result = await loadAuthorizedProjectContext({
      db: stubDb({ project: privateProject }),
      user: user(OUTSIDER),
      projectId: PROJECT_ID
    });
    expect(result.project).toBeNull();
    expect(result.permissions.canViewProject).toBe(false);
  });

  it("部门项目：异部门用户返回空上下文", async () => {
    const departmentProject = {
      ...projectRow,
      visibility: "DEPARTMENT",
      visibleDepartmentId: EAST,
      includeChildDepartments: true
    };
    const outsider = await loadAuthorizedProjectContext({
      db: stubDb({ project: departmentProject }),
      user: user(OUTSIDER, { departmentIds: ["west"], departmentScopeIds: ["west"] }),
      projectId: PROJECT_ID
    });
    expect(outsider.project).toBeNull();

    const member = await loadAuthorizedProjectContext({
      db: stubDb({ project: departmentProject, counts: [1, 1, 1] }),
      user: user(VIEWER, { departmentIds: [EAST], departmentScopeIds: [EAST] }),
      projectId: PROJECT_ID
    });
    expect(member.project?.id).toBe(PROJECT_ID);
    expect(member.permissions.canViewContent).toBe(false);
    expect(member.counts).toEqual({ conversations: 0, reports: 0, publishedReports: 0 });
  });

  it("项目不存在或未关联项目时返回空上下文而不是报错", async () => {
    const missing = await loadAuthorizedProjectContext({
      db: stubDb({ project: null }),
      user: user(OWNER),
      projectId: PROJECT_ID
    });
    expect(missing.project).toBeNull();

    const none = await loadAuthorizedProjectContext({
      db: stubDb({ project: projectRow }),
      user: user(OWNER),
      projectId: null
    });
    expect(none.project).toBeNull();
  });
});
