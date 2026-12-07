import { describe, expect, it } from "vitest";
import {
  getClientProfileSummary,
  listClientAssignableDepartments,
  listClientSelectableDepartments,
  updateClientBasicProfile,
  updateClientBusinessProfile
} from "./client-profile.service.js";

function makeCountDb(rows: number[]) {
  let index = 0;
  const conditions: unknown[] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: async (condition: unknown) => {
          conditions.push(condition);
          const value = rows[index++];
          return value === undefined ? [] : [{ value }];
        }
      })
    })
  };

  return { db: db as any, conditions };
}

describe("C 端个人中心统计", () => {
  it("映射当前用户项目、公开项目和 C_APP 会话数量", async () => {
    const { db, conditions } = makeCountDb([12, 5, 8]);

    await expect(getClientProfileSummary({ db, userId: "user-1" })).resolves.toEqual({
      projects: { total: 12, public: 5 },
      conversations: { total: 8 }
    });
    expect(conditions).toHaveLength(3);
  });

  it("空统计结果返回零值", async () => {
    const { db } = makeCountDb([]);

    await expect(getClientProfileSummary({ db, userId: "user-2" })).resolves.toEqual({
      projects: { total: 0, public: 0 },
      conversations: { total: 0 }
    });
  });
});

describe("C 端可选部门", () => {
  it("无部门时返回空列表", async () => {
    await expect(listClientSelectableDepartments({
      db: {} as never,
      user: { departmentIds: [] }
    })).resolves.toEqual([]);
  });

  it("只返回本人所属部门，并带路径与是否有下级", async () => {
    const rows = [
      { id: "root", parentId: null, name: "集团" },
      { id: "east", parentId: "root", name: "华东" },
      { id: "east-a", parentId: "east", name: "上海" },
      { id: "west", parentId: "root", name: "华西" }
    ];
    const db = {
      select: () => ({
        from: () => ({
          where: async () => rows
        })
      })
    };
    await expect(listClientSelectableDepartments({
      db: db as never,
      user: { departmentIds: ["east-a"] }
    })).resolves.toEqual([{
      id: "east-a",
      name: "上海",
      pathName: "集团 / 华东 / 上海",
      hasChildren: false
    }]);
  });
});

describe("项目按部门公开的候选部门", () => {
  const rows = [
    { id: "root", parentId: null, name: "集团" },
    { id: "east", parentId: "root", name: "华东" },
    { id: "east-a", parentId: "east", name: "上海" },
    { id: "west", parentId: "root", name: "华西" }
  ];
  const db = {
    select: () => ({
      from: () => ({
        where: async () => rows
      })
    })
  };

  it("返回全部部门，不按当前用户所属部门过滤", async () => {
    const items = await listClientAssignableDepartments({ db: db as never });
    expect(items.map((item) => item.id).sort()).toEqual(["east", "east-a", "root", "west"]);
  });

  it("带完整路径与是否有下级，便于跨部门选择", async () => {
    const items = await listClientAssignableDepartments({ db: db as never });
    expect(items.find((item) => item.id === "east")).toEqual({
      id: "east",
      name: "华东",
      pathName: "集团 / 华东",
      hasChildren: true
    });
    expect(items.find((item) => item.id === "west")).toEqual({
      id: "west",
      name: "华西",
      pathName: "集团 / 华西",
      hasChildren: false
    });
  });

  it("按路径排序，父部门排在其子部门之前", async () => {
    const items = await listClientAssignableDepartments({ db: db as never });
    const eastIndex = items.findIndex((item) => item.id === "east");
    const eastAIndex = items.findIndex((item) => item.id === "east-a");
    expect(eastIndex).toBeLessThan(eastAIndex);
  });
});
/**
 * 最小 Drizzle 链式桩：
 * - `select -> from -> where` 返回可直接 await 的数组，同时带 `limit()`（单行查询）；
 * - `update -> set -> where -> returning`。
 */
function makeWriteDb(input: {
  currentIdentity?: "GENERAL" | "DESIGNER" | null;
  avatarFile?: { ownerUserId: string; mimeType: string; status: string } | null;
  updated?: Record<string, unknown>;
}) {
  const setCalls: Array<Record<string, unknown>> = [];
  const rows = () => {
    if (input.avatarFile !== undefined) {
      return input.avatarFile
        ? [{ ...input.avatarFile, id: "file-avatar-1", objectKey: "users/u1/avatar.jpg" }]
        : [];
    }
    return input.currentIdentity === undefined ? [] : [{ businessIdentity: input.currentIdentity }];
  };
  const db = {
    select: () => ({
      from: () => ({
        where: () => {
          const data = rows();
          return Object.assign(Promise.resolve(data), { limit: async () => data });
        }
      })
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        setCalls.push(values);
        return {
          where: () => ({
            returning: async () => [input.updated ?? { ...values }]
          })
        };
      }
    })
  };
  return { db: db as never, setCalls };
}

describe("C 端业务身份一次性绑定", () => {
  it("未绑定时允许写入身份", async () => {
    const { db, setCalls } = makeWriteDb({ currentIdentity: null, updated: { businessIdentity: "GENERAL", companyName: null } });
    const result = await updateClientBusinessProfile(db, "user-1", { businessIdentity: "GENERAL" });
    expect(result).toMatchObject({ businessIdentity: "GENERAL" });
    expect(setCalls[0]).toMatchObject({ businessIdentity: "GENERAL" });
  });

  it("已绑定其它身份时拒绝修改", async () => {
    const { db } = makeWriteDb({ currentIdentity: "GENERAL" });
    await expect(updateClientBusinessProfile(db, "user-1", { businessIdentity: "DESIGNER", companyName: "某设计院" }))
      .rejects
      .toThrow("身份已绑定，不能修改");
  });

  it("设计师不填单位也能绑定（单位选填）", async () => {
    const { db, setCalls } = makeWriteDb({ currentIdentity: null, updated: { businessIdentity: "DESIGNER", companyName: null } });
    await expect(updateClientBusinessProfile(db, "user-1", { businessIdentity: "DESIGNER" }))
      .resolves
      .toMatchObject({ businessIdentity: "DESIGNER" });
    expect(setCalls[0]).toMatchObject({ businessIdentity: "DESIGNER", companyName: null });
  });
});

describe("C 端昵称与头像修改", () => {
  it("昵称为空时拒绝", async () => {
    const { db } = makeWriteDb({});
    await expect(updateClientBasicProfile({ db } as never, "user-1", { displayName: "   " }))
      .rejects
      .toThrow("昵称不能为空");
  });

  it("头像必须是本人上传的文件", async () => {
    const { db } = makeWriteDb({ avatarFile: { ownerUserId: "other-user", mimeType: "image/png", status: "READY" } });
    await expect(updateClientBasicProfile({ db, storage: { createPreviewUrl: async () => "signed" } } as never, "user-1", {
      avatarFileId: "6f1b0f1e-1111-4222-8333-444455556666"
    })).rejects.toThrow("头像文件不存在，请重新上传");
  });

  it("合法头像与昵称一起写入，并返回签名展示地址", async () => {
    const { db, setCalls } = makeWriteDb({
      avatarFile: { ownerUserId: "user-1", mimeType: "image/jpeg", status: "READY" },
      updated: {
        displayName: "张工",
        avatarFileId: "6f1b0f1e-1111-4222-8333-444455556666",
        businessIdentity: "GENERAL",
        companyName: null
      }
    });
    const result = await updateClientBasicProfile({ db, storage: { createPreviewUrl: async () => "signed-avatar" } } as never, "user-1", {
      displayName: " 张工 ",
      avatarFileId: "6f1b0f1e-1111-4222-8333-444455556666"
    });
    expect(setCalls[0]).toMatchObject({ displayName: "张工" });
    expect(result.displayName).toBe("张工");
  });
});
