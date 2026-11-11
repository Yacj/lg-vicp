import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { AuthUser } from "../../shared/auth-user.js";
import { clientProjectScopeWhere, clientVisibleProjectWhere } from "./project.service.js";

/**
 * 授权范围是纯 SQL 谓词，无法在内存库执行；
 * 这里用 Drizzle 方言把谓词渲染成 SQL 文本与参数，断言「范围收口」的关键片段。
 * 真实分页/计数/搜索行为由路由层测试覆盖。
 */
const dialect = new PgDialect();
const dialectUser: Pick<AuthUser, "id" | "departmentIds" | "departmentScopeIds"> = {
  id: "user-1",
  departmentIds: ["dept-a"],
  departmentScopeIds: ["dept-a", "dept-root"]
};

function render(where: ReturnType<typeof clientVisibleProjectWhere>) {
  const { sql, params } = dialect.sqlToQuery(where);
  return { sql: sql.toLowerCase(), params: params.map(String) };
}

describe("C 端项目授权范围", () => {
  it("ALL 视图等于可访问合集：本人 + 全局公开 + 部门分支", () => {
    const { sql, params } = render(clientProjectScopeWhere(dialectUser, "ALL"));
    expect(sql).toContain("created_by_id");
    expect(sql).toContain("deleted_at");
    expect(params).toContain("user-1");
    expect(params).toContain("PUBLIC");
    expect(params).toContain("DEPARTMENT");
    expect(params).toContain("dept-a");
  });

  it("PUBLIC 视图不含他人私有，本人部分也排除 PRIVATE", () => {
    const publicQuery = render(clientProjectScopeWhere(dialectUser, "PUBLIC"));
    const allQuery = render(clientProjectScopeWhere(dialectUser, "ALL"));
    expect(publicQuery.sql).not.toBe(allQuery.sql);
    expect(publicQuery.params).toContain("PUBLIC");
    expect(publicQuery.params).toContain("DEPARTMENT");
    // 本人创建的非私有项目要能被找到（公开给其他部门时本人不在该部门），
    // 但必须带 visibility <> PRIVATE，不能退化成 ALL。
    expect(publicQuery.sql).toContain("created_by_id");
    expect(publicQuery.sql).toContain("<>");
    expect(publicQuery.params).toContain("PRIVATE");
  });

  it("PRIVATE 视图限定为本人创建的私有项目", () => {
    const { sql, params } = render(clientProjectScopeWhere(dialectUser, "PRIVATE"));
    expect(sql).toContain("created_by_id");
    expect(params).toContain("user-1");
    expect(params).toContain("PRIVATE");
    expect(params).not.toContain("DEPARTMENT");
  });

  it("无部门账号不展开部门分支，避免空 inArray 放行", () => {
    const noDepartment = { id: "user-2", departmentIds: [], departmentScopeIds: [] };
    const { sql, params } = render(clientProjectScopeWhere(noDepartment, "ALL"));
    expect(sql).toContain("created_by_id");
    expect(params).toContain("PUBLIC");
    expect(params).not.toContain("DEPARTMENT");
    // 没有部门参数，说明部门分支被整体省略而不是渲染成空集合
    expect(params).not.toContain("dept-a");
  });
});
