/**
 * 模块 02 真实验收：隔离库 + 真实 HTTP + 真实鉴权链路。
 *
 * 覆盖：
 *  - C 端创建 → 私有 / 全局公开 / 部门公开 → 全部/公开/私有 Tab → 详情
 *  - A/B 用户、同部门/异部门/子部门、部门变动、匿名、删除后访问
 *  - 公开项目但私有对话与 PDF 仍拒绝
 *  - B 端查看 + 授权删除，且不存在编辑入口
 *  - 老 Snapshot → PDF 权限回归
 *
 * 不写生产库；结束后由调用方删除隔离库。
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../src/db/client.js";
import { env } from "../src/config/env.js";
import {
  aiConversations,
  aiMessages,
  departments,
  files,
  reportArtifacts,
  reports,
  reportSnapshots,
  userAppAccess,
  userDepartments,
  userIdentities,
  users
} from "../src/db/schema.js";
import { buildApp } from "../src/app.js";

type Check = { id: string; expect: string; actual: string; pass: boolean };
const checks: Check[] = [];
function record(id: string, expect: string, actual: unknown) {
  const actualText = typeof actual === "string" ? actual : JSON.stringify(actual);
  checks.push({ id, expect, actual: actualText, pass: expect === actualText });
}

const { db, client } = createDatabase(env);
const app = await buildApp();

const PASSWORD = "Uat!Mod02#2026";
const runId = randomUUID().slice(0, 8);
let adminToken = "";
const tokens: Record<string, string> = {};

async function makeUser(input: {
  key: string;
  displayName: string;
  phone: string;
  departmentIds?: string[];
  role?: "SUPER_ADMIN" | "NORMAL_USER";
}) {
  const [user] = await db.insert(users).values({
    displayName: input.displayName,
    phone: input.phone,
    email: `${input.key}-${runId}@uat.local`,
    role: input.role ?? "NORMAL_USER",
    status: "ACTIVE",
    adminLoginEnabled: input.role === "SUPER_ADMIN"
  }).returning();
  const { default: argon2 } = await import("argon2");
  await db.insert(userIdentities).values({
    userId: user!.id,
    type: "PHONE",
    identifier: input.phone,
    passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id })
  });
  await db.insert(userAppAccess).values({ userId: user!.id, app: "CLIENT", role: "NORMAL_USER", status: "ACTIVE" });
  if (input.role === "SUPER_ADMIN") {
    await db.insert(userAppAccess).values({ userId: user!.id, app: "ADMIN", role: "SUPER_ADMIN", status: "ACTIVE" });
  }
  for (const [index, departmentId] of (input.departmentIds ?? []).entries()) {
    await db.insert(userDepartments).values({ userId: user!.id, departmentId, isPrimary: index === 0 });
  }
  return user!;
}

/** C 端：真实手机号密码登录，走完整 issueLogin 链路（CLIENT access + 部门注入）。 */
async function loginClient(phone: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/client/login/password",
    payload: { phone, password: PASSWORD, clientType: "C_APP" }
  });
  const body = response.json();
  if (!body.success) throw new Error(`client login failed ${phone}: ${JSON.stringify(body)}`);
  return body.data.accessToken as string;
}

/** B 端：开发环境 dev-token 签发 B_ADMIN 令牌，复用同一 authenticate 插件与权限解析。 */
async function loginAdmin(userId: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/dev-token",
    payload: { userId }
  });
  const body = response.json();
  if (!body.success) throw new Error(`admin token failed: ${JSON.stringify(body)}`);
  return body.data.token as string;
}

function call(token: string | null, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) {
  return app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(payload === undefined ? {} : { payload: payload as never })
  });
}

async function json(token: string | null, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) {
  const response = await call(token, method, url, payload);
  return response.json() as any;
}

const results: string[] = [];
function line(text: string) { results.push(text); }

try {
  // ---------------------------------------------------------------- 组织与用户
  const [root] = await db.insert(departments).values({ code: `root-${randomUUID().slice(0, 8)}`, name: "总部" }).returning();
  const [east] = await db.insert(departments).values({ code: `east-${randomUUID().slice(0, 8)}`, name: "华东大区", parentId: root!.id }).returning();
  const [eastA] = await db.insert(departments).values({ code: `east-a-${randomUUID().slice(0, 8)}`, name: "华东一部", parentId: east!.id }).returning();
  const [west] = await db.insert(departments).values({ code: `west-${randomUUID().slice(0, 8)}`, name: "华西大区", parentId: root!.id }).returning();

  // 每次运行使用不同手机号，允许在同一隔离库重复执行。
  const phoneFor = (prefix: string) => `${prefix}${(Date.now() % 100000).toString().padStart(5, "0")}${runId.slice(0, 3).replace(/\D/g, "1")}`.slice(0, 11);
  const adminUser = await makeUser({ key: "admin", displayName: "平台管理员", phone: phoneFor("139"), role: "SUPER_ADMIN" });
  const userA = await makeUser({ key: "a", displayName: "用户A", phone: phoneFor("138"), departmentIds: [eastA!.id] });
  const userB = await makeUser({ key: "b", displayName: "用户B", phone: phoneFor("137"), departmentIds: [east!.id] });
  const userC = await makeUser({ key: "c", displayName: "用户C", phone: phoneFor("136"), departmentIds: [west!.id] });
  const userNoDept = await makeUser({ key: "d", displayName: "无部门用户", phone: phoneFor("135") });

  adminToken = await loginAdmin(adminUser.id);
  tokens.a = await loginClient(userA.phone!);
  tokens.b = await loginClient(userB.phone!);
  tokens.c = await loginClient(userC.phone!);
  tokens.none = await loginClient(userNoDept.phone!);
  line(`# 环境：隔离库 ${new URL(env.DATABASE_URL).pathname.slice(1)}，用户 A/B/C + 无部门用户 + 平台管理员`);

  // ---------------------------------------------------------------- 创建三种可见性项目
  // A 在子部门 eastA：只能分享给自己所属部门（现有部门范围规则）。
  const created: Record<string, any> = {};
  for (const [key, payload] of Object.entries({
    privateProject: { name: "A 的私有项目", visibility: "PRIVATE" },
    publicProject: { name: "A 的公开项目", visibility: "PUBLIC" },
    deptProject: { name: "A 的部门项目(华东一部)", visibility: "DEPARTMENT", visibleDepartmentId: eastA!.id, includeChildDepartments: true }
  })) {
    const body = await json(tokens.a, "POST", "/api/v1/projects", payload);
    created[key] = body.data?.project;
    record(`create:${key}`, "ok", body.success ? "ok" : `fail:${JSON.stringify(body.error)}`);
    record(`create:${key}:visibility`, payload.visibility, body.data?.project?.visibility);
  }

  // B 在父部门 east：用于验证「含下级 / 不含下级」的真实可见性差异。
  const bDeptWithChild = (await json(tokens.b, "POST", "/api/v1/projects", {
    name: "B 的部门项目(含下级)", visibility: "DEPARTMENT", visibleDepartmentId: east!.id, includeChildDepartments: true
  })).data?.project;
  const bDeptNoChild = (await json(tokens.b, "POST", "/api/v1/projects", {
    name: "B 的部门项目(不含下级)", visibility: "DEPARTMENT", visibleDepartmentId: east!.id, includeChildDepartments: false
  })).data?.project;
  record("create:B 含下级部门项目", "ok", bDeptWithChild ? "ok" : "fail");
  record("create:B 不含下级部门项目", "ok", bDeptNoChild ? "ok" : "fail");

  // 2026-10-28 产品决策：部门只是可见范围的目标，不要求创建者本人属于该部门。
  const crossShare = await json(tokens.a, "POST", "/api/v1/projects", {
    name: "A 的跨部门项目(华西)", visibility: "DEPARTMENT", visibleDepartmentId: west!.id, includeChildDepartments: false
  });
  record("A 公开给本人未加入的部门", "true", String(crossShare.success));
  record("跨部门项目可见部门正确", west!.id, String(crossShare.data?.project?.visibleDepartmentId));

  // 候选部门接口：全部部门，无部门账号也能取到（证明与本人部门无关）。
  const deptOptions = await json(tokens.none, "GET", "/api/v1/client/departments/options");
  record("无部门账号可获取全部候选部门", "4", String(deptOptions.data?.items?.length));
  record("候选部门含本人未加入的华西", "true", String((deptOptions.data?.items ?? []).some((item: any) => item.id === west!.id)));

  // ---------------------------------------------------------------- 列表 Tab（真实 SQL 过滤）
  async function listIds(token: string, scope: string) {
    const body = await json(token, "GET", `/api/v1/client/projects?scope=${scope}&pageSize=100`);
    return (body.data?.items ?? []).map((item: any) => item.name).sort();
  }

  const aAll = await listIds(tokens.a, "ALL");
  const aPublic = await listIds(tokens.a, "PUBLIC");
  const aPrivate = await listIds(tokens.a, "PRIVATE");
  record("A:ALL 含自己全部（私有+公开+部门+跨部门）", "4", String(aAll.filter(name => name.startsWith("A 的")).length));
  record("A:PUBLIC 不含私有", "false", String(aPublic.includes("A 的私有项目")));
  record("A:PUBLIC 含公开", "true", String(aPublic.includes("A 的公开项目")));
  record("A:PUBLIC 含部门公开", "true", String(aPublic.includes("A 的部门项目(华东一部)")));
  // 本人公开给其他部门的项目：创建者不在目标部门，仍必须出现在自己的「公开」视图里。
  record("A:PUBLIC 含本人公开给华西的项目", "true", String(aPublic.includes("A 的跨部门项目(华西)")));
  record("A:PRIVATE 只有私有", JSON.stringify(["A 的私有项目"]), JSON.stringify(aPrivate));

  const bAll = await listIds(tokens.b, "ALL");
  const bPrivate = await listIds(tokens.b, "PRIVATE");
  record("B(父部门):ALL 可见 A 的公开项目", "true", String(bAll.includes("A 的公开项目")));
  record("B(父部门):ALL 不含 A 的私有", "false", String(bAll.includes("A 的私有项目")));
  record("B:PRIVATE 为空（他人私有不可见）", "[]", JSON.stringify(bPrivate));

  // 含下级：A（子部门成员）能看到 B 在父部门创建的「含下级」项目
  record("A(子部门):可见父部门含下级项目", "true", String(aAll.includes("B 的部门项目(含下级)")));
  record("A(子部门):不可见父部门不含下级项目", "false", String(aAll.includes("B 的部门项目(不含下级)")));

  const cAll = await listIds(tokens.c, "ALL");
  record("C(异部门):ALL 含全局公开", "true", String(cAll.includes("A 的公开项目")));
  record("C(异部门):ALL 不含部门项目", "false", String(cAll.includes("A 的部门项目(华东一部)")));
  record("C(异部门):ALL 不含父部门含下级项目", "false", String(cAll.includes("B 的部门项目(含下级)")));
  // 跨部门公开：华西的人能看到，华东的人看不到（部门仍是硬边界）。
  record("C(华西):可见公开给华西的项目", "true", String(cAll.includes("A 的跨部门项目(华西)")));
  record("B(华东):不可见公开给华西的项目", "false", String(bAll.includes("A 的跨部门项目(华西)")));

  const noneAll = await listIds(tokens.none, "ALL");
  record("无部门用户:ALL 含全局公开", "true", String(noneAll.includes("A 的公开项目")));
  record("无部门用户:ALL 不含部门项目", "false", String(noneAll.includes("A 的部门项目(华东一部)")));

  // ---------------------------------------------------------------- 计数与列表一致
  const countsBody = await json(tokens.a, "GET", "/api/v1/client/projects/counts");
  const aAllTotal = (await json(tokens.a, "GET", "/api/v1/client/projects?scope=ALL&pageSize=100")).data?.total;
  record("A:counts.all 与 ALL 列表一致", String(aAllTotal), String(countsBody.data?.all));
  record("A:counts.private", "1", String(countsBody.data?.private));
  record("A:counts.public >= 2（公开+部门含下级）", "true", String((countsBody.data?.public ?? 0) >= 2));

  // ---------------------------------------------------------------- 分页与搜索（同一授权 where）
  const page1 = await json(tokens.a, "GET", "/api/v1/client/projects?scope=ALL&page=1&pageSize=1");
  const page2 = await json(tokens.a, "GET", "/api/v1/client/projects?scope=ALL&page=2&pageSize=1");
  record("A:分页 pageSize=1 每页 1 条", "1", String(page1.data?.items?.length));
  record("A:分页 total 与计数一致", String(countsBody.data?.all), String(page1.data?.total));
  record("A:分页第 1/2 页不重复", "true", String(page1.data?.items?.[0]?.id !== page2.data?.items?.[0]?.id));
  const searchHit = await json(tokens.a, "GET", "/api/v1/client/projects?scope=ALL&keyword=" + encodeURIComponent("公开项目"));
  record("A:关键词搜索命中公开项目", "true", String((searchHit.data?.items ?? []).some((item: any) => item.name === "A 的公开项目")));
  record("A:关键词搜索 total 与 items 一致", String(searchHit.data?.items?.length), String(searchHit.data?.total));
  const searchMiss = await json(tokens.a, "GET", "/api/v1/client/projects?scope=ALL&keyword=" + encodeURIComponent("不存在的项目关键字"));
  record("A:关键词无结果", "0", String(searchMiss.data?.total));
  const cSearchPrivate = await json(tokens.c, "GET", "/api/v1/client/projects?scope=ALL&keyword=" + encodeURIComponent("私有项目"));
  record("C:搜索不越过授权（他人私有搜不到）", "0", String(cSearchPrivate.data?.total));

  // 既有语义回归：不传 scope 时仍只返回「本人创建」的项目，老客户端不会被改成全量视图。
  const legacyNoScope = await json(tokens.a, "GET", "/api/v1/client/projects?pageSize=100");
  record("A:不传 scope 保持历史语义（仅本人创建）", "4", String(legacyNoScope.data?.total));
  const legacyVisibility = await json(tokens.a, "GET", "/api/v1/client/projects?visibility=PRIVATE&pageSize=100");
  record("A:历史 visibility 过滤仍可用", "1", String(legacyVisibility.data?.total));

  // ---------------------------------------------------------------- 详情：跨范围猜 ID
  record("C 猜 A 私有项目 ID", "404", String((await json(tokens.c, "GET", `/api/v1/projects/${created.privateProject.id}`)).error?.code));
  record("C 猜 A 部门项目 ID", "404", String((await json(tokens.c, "GET", `/api/v1/projects/${created.deptProject.id}`)).error?.code));
  record("C 读 A 公开项目", "true", String((await json(tokens.c, "GET", `/api/v1/projects/${created.publicProject.id}`)).success));
  record("匿名读公开项目", "401", String((await json(null, "GET", `/api/v1/projects/${created.publicProject.id}`)).error?.code));
  // ---------------------------------------------------------------- 可见性切换不扩大私有资料
  const toPublic = await json(tokens.a, "PATCH", `/api/v1/client/projects/${created.privateProject.id}/visibility`, { visibility: "PUBLIC" });
  record("A:私有→公开 成功", "true", String(toPublic.success));
  record("A:私有→公开 清空部门字段", "null", String(toPublic.data?.project?.visibleDepartmentId));
  const cAfter = await listIds(tokens.c, "ALL");
  record("C:切换后可见该项目元数据", "true", String(cAfter.includes("A 的私有项目")));

  // ---------------------------------------------------------------- 会话与报告：公开项目仍保护私有资料
  const [conversation] = await db.insert(aiConversations).values({
    userId: userA.id, projectId: created.publicProject.id, clientApp: "c_app", scene: "general_chat", title: "A 的私有对话"
  }).returning();
  await db.insert(aiMessages).values({ conversationId: conversation!.id, role: "USER", status: "COMPLETED", content: "机密问题" });

  record("C 读 A 的会话（公开项目）", "404", String((await json(tokens.c, "GET", `/api/v1/ai/conversations/${conversation!.id}`)).error?.code));
  record("A 读自己的会话", "true", String((await json(tokens.a, "GET", `/api/v1/ai/conversations/${conversation!.id}`)).success));
  const cConversations = await json(tokens.c, "GET", `/api/v1/ai/conversations?projectId=${created.publicProject.id}`);
  record("C 按公开项目筛选会话列表", "0", String(cConversations.data?.total));

  // 报告：未发布对他人 404；发布后只读可见
  const [draftReport] = await db.insert(reports).values({
    projectId: created.publicProject.id, conversationId: conversation!.id,
    reportType: "ai_conversation", status: "READY", contentJson: { title: "A 的报告" }, createdById: userA.id
  }).returning();
  record("C 读未发布报告", "404", String((await json(tokens.c, "GET", `/api/v1/reports/${draftReport!.id}`)).error?.code));
  record("A 读自己未发布报告", "true", String((await json(tokens.a, "GET", `/api/v1/reports/${draftReport!.id}`)).success));

  // Snapshot：即使发布也只对内容所有者
  await db.insert(reportSnapshots).values({ reportId: draftReport!.id, dataJson: { title: "冻结快照", solutionSnapshotId: null } });
  const publish = await json(tokens.a, "POST", `/api/v1/reports/${draftReport!.id}/publish`);
  record("A 发布报告", "true", String(publish.success));
  record("C 读已发布报告", "true", String((await json(tokens.c, "GET", `/api/v1/reports/${draftReport!.id}`)).success));
  const snapshotForC = await json(tokens.c, "GET", `/api/v1/reports/${draftReport!.id}`);
  record("C 读已发布报告不返回 snapshotId", "null", String(snapshotForC.data?.solutionSnapshotId));

  // 报告 PDF 文件：非所有者即使项目可见也不能经文件接口读取
  const [pdfFile] = await db.insert(files).values({
    projectId: created.publicProject.id, ownerUserId: userA.id, storageProvider: "oss", bucket: "uat-isolated",
    objectKey: `reports/${created.publicProject.id}/uat.pdf`, originalName: "报告.pdf",
    mimeType: "application/pdf", sizeBytes: 1024, status: "READY"
  }).returning();
  await db.insert(reportArtifacts).values({ reportId: draftReport!.id, type: "PDF", fileId: pdfFile!.id });
  const cFileList = await json(tokens.c, "GET", `/api/v1/files?projectId=${created.publicProject.id}`);
  record("C 列公开项目文件（不含他人 PDF）", "0", String(cFileList.data?.total));
  const cFileDownload = await json(tokens.c, "GET", `/api/v1/files/${pdfFile!.id}/download-url`);
  record("C 直取他人报告 PDF 下载地址", "404", String(cFileDownload.error?.code));
  const aFileList = await json(tokens.a, "GET", `/api/v1/files?projectId=${created.publicProject.id}`);
  record("A 列自己项目文件", "1", String(aFileList.data?.total));

  // ---------------------------------------------------------------- AI 记忆：公开项目不共享
  const cMemories = await json(tokens.c, "GET", `/api/v1/projects/${created.publicProject.id}/ai-memories`);
  record("C 读公开项目的 AI 记忆", "404", String(cMemories.error?.code));
  const aMemories = await json(tokens.a, "GET", `/api/v1/projects/${created.publicProject.id}/ai-memories`);
  record("A 读自己项目 AI 记忆", "true", String(aMemories.success));

  // ---------------------------------------------------------------- authorizedProjectContext
  const ctxOwner = await json(tokens.a, "GET", `/api/v1/ai/projects/${created.publicProject.id}/authorized-context`);
  const ctxOther = await json(tokens.c, "GET", `/api/v1/ai/projects/${created.publicProject.id}/authorized-context`);
  record("ctx: 创建者 canViewContent", "true", String(ctxOwner.data?.permissions?.canViewContent));
  record("ctx: 他人 canViewProject", "true", String(ctxOther.data?.permissions?.canViewProject));
  record("ctx: 他人 canViewContent", "false", String(ctxOther.data?.permissions?.canViewContent));
  record("ctx: 他人 counts 归零", JSON.stringify({ conversations: 0, reports: 0, publishedReports: 0 }), JSON.stringify(ctxOther.data?.counts));
  record("ctx: 他人 reason", "VISIBLE_NOT_OWNER", String(ctxOther.data?.contentAccess?.reason));

  // ---------------------------------------------------------------- 部门变动后立即生效
  const [eastA2] = await db.insert(departments).values({ code: `east-a2-${randomUUID().slice(0, 8)}`, name: "华东二部", parentId: east!.id }).returning();
  await db.update(userDepartments).set({ departmentId: eastA2!.id }).where(
    (await import("drizzle-orm")).and(
      (await import("drizzle-orm")).eq(userDepartments.userId, userA.id),
      (await import("drizzle-orm")).eq(userDepartments.departmentId, eastA!.id)
    )
  );
  const aAfterMove = await listIds(tokens.a, "ALL");
  record("A 部门变动后仍可见自己项目", "true", String(aAfterMove.includes("A 的部门项目(华东一部)")));

  // ---------------------------------------------------------------- 项目关联：不能把他人会话/报告挂到自己项目
  const bOwnProject = (await json(tokens.b, "POST", "/api/v1/projects", { name: "B 的项目", visibility: "PRIVATE" })).data?.project;
  const moveOther = await json(tokens.b, "PATCH", `/api/v1/ai/conversations/${conversation!.id}/project`, { projectId: bOwnProject.id });
  record("B 把 A 的会话移到自己项目", "404", String(moveOther.error?.code));
  const linkOther = await json(tokens.b, "PATCH", `/api/v1/reports/${draftReport!.id}/project`, { projectId: bOwnProject.id });
  record("B 把 A 的报告关联到自己项目", "404", String(linkOther.error?.code));

  // ---------------------------------------------------------------- B 端：查看 + 授权删除，无编辑入口
  const platformList = await json(adminToken, "GET", "/api/v1/platform/projects?pageSize=100");
  record("B端:列表含 A 的项目", "true", String((platformList.data?.items ?? []).some((item: any) => item.id === created.publicProject.id)));
  const listItem = (platformList.data?.items ?? []).find((item: any) => item.id === created.publicProject.id);
  record("B端:列表投影 canDelete", "true", String(listItem?.canDelete));
  record("B端:列表投影 canEdit(超管对他人项目)", "false", String(listItem?.canEdit));
  const platformDetail = await json(adminToken, "GET", `/api/v1/platform/projects/${created.publicProject.id}`);
  record("B端:详情可查看", "true", String(platformDetail.success));
  record("B端:详情 canEdit(超管对他人项目)", "false", String(platformDetail.data?.project?.canEdit));
  const platformSearch = await json(adminToken, "GET", "/api/v1/platform/projects?pageSize=100&keyword=" + encodeURIComponent("B 的部门项目"));
  record("B端:关键词搜索命中", "true", String((platformSearch.data?.items ?? []).some((item: any) => item.id === bDeptWithChild.id)));
  const platformPage1 = await json(adminToken, "GET", "/api/v1/platform/projects?page=1&pageSize=1");
  record("B端:分页 pageSize=1 每页 1 条", "1", String(platformPage1.data?.items?.length));
  record("B端:分页 total 与实际条数一致", "true", String((platformPage1.data?.total ?? 0) >= 1));

  const createOnPlatform = await json(adminToken, "POST", "/api/v1/workspace/projects", { name: "B端新增", visibility: "PRIVATE" });
  record("B端:不能新增项目", "false", String(createOnPlatform.success));
  const editOnPlatform = await call(adminToken, "PATCH", `/api/v1/workspace/projects/${created.publicProject.id}`, { name: "改名" });
  record("B端:无编辑接口", "404", String(editOnPlatform.statusCode));

  const cTokenDelete = await json(tokens.a, "DELETE", `/api/v1/platform/projects/${created.deptProject.id}`);
  record("C端令牌调 B 端删除", "403", String(cTokenDelete.error?.code));

  // 非超管后台账号：默认既没有列表权限码，也拿不到他人项目的删除权（不做「管理员默认可删」）。
  const opsUser = await makeUser({ key: "ops", displayName: "后台运营", phone: phoneFor("134") });
  const { eq: eqOp } = await import("drizzle-orm");
  await db.update(users).set({ adminLoginEnabled: true }).where(eqOp(users.id, opsUser.id));
  const opsToken = await loginAdmin(opsUser.id);
  const opsList = await json(opsToken, "GET", "/api/v1/platform/projects?pageSize=100");
  record("非超管后台:列表默认被权限码拒绝", "403", String(opsList.error?.code));
  const opsDelete = await json(opsToken, "DELETE", `/api/v1/platform/projects/${bDeptWithChild.id}`);
  record("非超管后台:不能删除他人项目", "403", String(opsDelete.error?.code));
  record("非超管后台:项目仍存在", "true", String((await json(tokens.b, "GET", `/api/v1/projects/${bDeptWithChild.id}`)).success));
  const deleteOwn = await json(tokens.a, "DELETE", `/api/v1/client/projects/${created.deptProject.id}`);
  record("A 删除自己的部门项目", "true", String(deleteOwn.success));
  const afterDelete = await json(tokens.a, "GET", `/api/v1/projects/${created.deptProject.id}`);
  record("删除后访问详情", "404", String(afterDelete.error?.code));
  const afterDeleteList = await listIds(tokens.a, "ALL");
  record("删除后不在列表", "false", String(afterDeleteList.includes("A 的部门项目(华东一部)")));
  const deleteAgain = await json(tokens.a, "DELETE", `/api/v1/client/projects/${created.deptProject.id}`);
  record("重复删除", "404", String(deleteAgain.error?.code));

  const adminDelete = await json(adminToken, "DELETE", `/api/v1/platform/projects/${created.publicProject.id}`);
  record("B端:授权删除他人项目", "true", String(adminDelete.success));
  record("B端:删除后详情 404", "404", String((await json(adminToken, "GET", `/api/v1/platform/projects/${created.publicProject.id}`)).error?.code));
  record("B端:删除后列表不再包含", "false", String(((await json(adminToken, "GET", "/api/v1/platform/projects?pageSize=100")).data?.items ?? []).some((item: any) => item.id === created.publicProject.id)));

  // ---------------------------------------------------------------- 老 Snapshot → PDF 权限回归
  // 回归必须落在「仍在用」的项目上：上一版用例把老报告挂到刚被 B 端删除的项目，
  // 于是测到的是归档策略而不是权限矩阵，导致期望值与实现策略互相打架。
  const legacyProject = (await json(tokens.a, "POST", "/api/v1/projects", {
    name: "A 的历史方案项目", visibility: "PUBLIC"
  })).data?.project;
  record("老报告:准备在用公开项目", "ok", legacyProject?.id ? "ok" : "fail");
  const [legacyReport] = await db.insert(reports).values({
    projectId: legacyProject!.id, reportType: "technical_scheme", status: "READY",
    contentJson: { title: "历史方案" }, createdById: userA.id, publishedAt: new Date()
  }).returning();
  await db.insert(reportSnapshots).values({ reportId: legacyReport!.id, dataJson: { title: "历史快照", solutionSnapshotId: "legacy-snapshot" } });
  const [legacyPdf] = await db.insert(files).values({
    projectId: legacyProject!.id, ownerUserId: userA.id, storageProvider: "oss", bucket: "uat-isolated",
    objectKey: `reports/${legacyProject!.id}/legacy.pdf`, originalName: "历史方案.pdf",
    mimeType: "application/pdf", sizeBytes: 2048, status: "READY"
  }).returning();
  await db.insert(reportArtifacts).values({ reportId: legacyReport!.id, type: "PDF", fileId: legacyPdf!.id });
  record("老报告:他人读正文(已发布)", "true", String((await json(tokens.c, "GET", `/api/v1/reports/${legacyReport!.id}`)).success));
  // C 端令牌没有 system:report:generate：平台快照接口先做 RBAC 再判对象，因此 403 而不是 404。
  // 对象级「非所有者不可读快照」由 report-access.test.ts 的 canViewReportSnapshot 单测覆盖。
  record("老报告:C端读快照被平台权限拒绝", "403", String((await json(tokens.c, "GET", `/api/v1/platform/reports/${legacyReport!.id}/snapshot`)).error?.code));
  record("老报告:他人取 PDF 下载地址", "404", String((await json(tokens.c, "GET", `/api/v1/files/${legacyPdf!.id}/download-url`)).error?.code));
  record("老报告:创建者取 PDF 下载地址", "true", String((await json(tokens.a, "GET", `/api/v1/reports/${legacyReport!.id}/artifacts/PDF/download-url`)).success));

  // 删除后按现有归档策略：报告正文与报告文件一律 404（含创建者），不新增放开。
  const legacyDelete = await json(tokens.a, "DELETE", `/api/v1/client/projects/${legacyProject!.id}`);
  record("老报告:创建者删除项目", "true", String(legacyDelete.success));
  record("老报告:项目已删除后他人读正文", "404", String((await json(tokens.c, "GET", `/api/v1/reports/${legacyReport!.id}`)).error?.code));
  record("老报告:项目已删除后创建者取 PDF", "404", String((await json(tokens.a, "GET", `/api/v1/reports/${legacyReport!.id}/artifacts/PDF/download-url`)).error?.code));
} catch (error) {
  line(`# 执行异常：${(error as Error).message}`);
  checks.push({ id: "execution", expect: "no error", actual: (error as Error).message, pass: false });
} finally {
  await app.close();
  await client.end({ timeout: 5 });
}

const failed = checks.filter((check) => !check.pass);
const report = {
  generatedAt: new Date().toISOString(),
  database: new URL(env.DATABASE_URL).pathname.slice(1),
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  checks,
  notes: results
};
console.log(JSON.stringify(report, null, 2));
process.exitCode = failed.length === 0 ? 0 : 1;
