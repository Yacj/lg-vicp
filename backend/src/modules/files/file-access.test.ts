import { describe, expect, it } from "vitest";
import type { AuthUser } from "../../shared/auth-user.js";
import { canAccessSourceFile, canDeleteProjectFile, canReadProjectFile } from "./file-access.js";

const owner: AuthUser = { id: "owner", role: "CHANNEL_USER", channelType: "DEALER", adminLoginEnabled: true, clientType: "B_ADMIN" };
const other: AuthUser = { id: "other", role: "NORMAL_USER", channelType: null, adminLoginEnabled: false, clientType: "C_APP" };
const admin: AuthUser = { id: "admin", role: "SUPER_ADMIN", channelType: null, adminLoginEnabled: true, clientType: "B_ADMIN" };

describe("源文件权限", () => {
  it("只允许文件所有者和超级管理员访问", () => {
    const file = { ownerUserId: owner.id };
    expect(canAccessSourceFile(owner, file)).toBe(true);
    expect(canAccessSourceFile(admin, file)).toBe(true);
    expect(canAccessSourceFile(other, file)).toBe(false);
  });

  it("项目资料删除仅允许项目创建者和超级管理员", () => {
    const file = { ownerUserId: owner.id, projectId: "project-1" };
    const project = { id: "project-1", createdById: owner.id, visibility: "PRIVATE" as const };
    const formerMember: AuthUser = { ...other, clientType: "B_ADMIN" };

    expect(canReadProjectFile(formerMember, file, project)).toBe(false);
    expect(canDeleteProjectFile(owner, file, project)).toBe(true);
    expect(canDeleteProjectFile(admin, file, project)).toBe(true);
    expect(canDeleteProjectFile(formerMember, file, project)).toBe(false);
  });
});

describe("项目可见性不自动公开创建者附件", () => {
  const file = { ownerUserId: "owner", projectId: "project-1" };
  const publicProject = { id: "project-1", createdById: "owner", visibility: "PUBLIC" as const };
  const departmentProject = {
    id: "project-1",
    createdById: "owner",
    visibility: "DEPARTMENT" as const,
    visibleDepartmentId: "east",
    includeChildDepartments: true
  };
  const departmentMember: AuthUser = {
    ...other,
    departmentIds: ["east-a"],
    departmentScopeIds: ["east-a", "east", "root"]
  };
  const ownUpload = { ownerUserId: other.id, projectId: "project-1" };

  it("公开项目：他人不能读取创建者上传的项目文件", () => {
    expect(canReadProjectFile(other, file, publicProject)).toBe(false);
  });

  it("部门项目：同部门成员也不能读取创建者上传的项目文件", () => {
    expect(canReadProjectFile(departmentMember, file, departmentProject)).toBe(false);
  });

  it("他人可见项目里，成员仍能读取自己上传的文件", () => {
    expect(canReadProjectFile(other, ownUpload, publicProject)).toBe(true);
    expect(canReadProjectFile(departmentMember, ownUpload, departmentProject)).toBe(true);
  });

  it("创建者与 B 端超管可读取项目内全部文件", () => {
    const creator: AuthUser = { ...other, id: "owner" };
    expect(canReadProjectFile(creator, file, publicProject)).toBe(true);
    expect(canReadProjectFile(admin, file, publicProject)).toBe(true);
  });

  it("文件 projectId 与项目不一致时拒绝（防猜 ID）", () => {
    expect(canReadProjectFile(other, { ownerUserId: other.id, projectId: "other-project" }, publicProject)).toBe(false);
    expect(canReadProjectFile(other, { ownerUserId: other.id, projectId: null }, publicProject)).toBe(false);
  });
});
