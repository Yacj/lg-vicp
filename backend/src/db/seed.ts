import "dotenv/config";
import * as argon2 from "argon2";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { env } from "../config/env.js";
import { createDatabase } from "./client.js";
import { COLLECTION_PERMISSION_SEEDS } from "../shared/collection-permissions.js";
import { KNOWLEDGE_PERMISSION_SEEDS } from "../shared/knowledge-permissions.js";
import { MD_PERMISSION_SEEDS } from "../shared/md-permissions.js";
import { CONSTRUCTION_PERMISSION_SEEDS } from "../shared/construction-permissions.js";
import { THERMAL_PERMISSION_SEEDS } from "../shared/thermal-permissions.js";
import { STANDARD_PERMISSION_SEEDS } from "../shared/standard-permissions.js";
import { GEO_PERMISSION_SEEDS } from "../shared/geo-permissions.js";
import { COMPARISON_PERMISSION_SEEDS } from "../shared/comparison-permissions.js";
import { NODE_PERMISSION_SEEDS } from "../shared/node-permissions.js";
import { REPORT_PERMISSIONS, REPORT_PERMISSION_SEEDS } from "../shared/report-permissions.js";
import { REVIEW_PERMISSION_SEEDS } from "../shared/review-permissions.js";
import { NOTIFICATION_PERMISSION_SEEDS } from "../shared/notification-permissions.js";
import { FILE_CENTER_PERMISSION_SEEDS } from "../shared/file-permissions.js";
import { PUBLIC_LIBRARY_PERMISSION_SEEDS } from "../shared/public-library-permissions.js";
import { AI_QUICK_PROMPT_PERMISSION_SEEDS } from "../shared/ai-permissions.js";
import { buildMenuSeedTree, DEPRECATED_MENU_ROUTE_PATHS, LEGACY_MENU_ROUTE_PATHS, type MenuSeedNode } from "./menu-seed-tree.js";
import { normalizeLoginIdentifier } from "../shared/login-identifier.js";
import { buildRankingRuleSeeds } from "../modules/knowledge/knowledge-ingest.service.js";
import { DEFAULT_REPORT_SECTIONS, MATERIAL_COMPARE_SECTIONS, PROJECT_BRIEF_SECTIONS } from "../modules/reports/report-template.service.js";
import {
  DEFAULT_QUICK_PROMPTS,
  isLegacySystemWordingQuickPrompt
} from "../modules/ai/ai-quick-prompt.defaults.js";
import { seedThermalDefaults } from "./thermal-default-data.js";
import {
  aiModels,
  aiProviders,
  aiQuickPrompts,
  aiScenes,
  comparisonDimensions,
  reportTemplates,
  reportSettings,
  knowledgeAliases,
  knowledgeCategories,
  knowledgeRankingRules,
  menus,
  permissions,
  prompts,
  promptVersions,
  rolePermissions,
  roles,
  userIdentities,
  userRoles,
  userAppAccess,
  users
} from "./schema.js";

const { db, client } = createDatabase(env);

const permissionSeeds = [
  { code: "platform.manage", name: "平台管理", resource: "platform", action: "manage" },
  { code: "project.create", name: "创建项目", resource: "project", action: "create" },
  { code: "project.read_public", name: "查看公开项目", resource: "project", action: "read" },
  { code: "system:project:list", name: "查看全部项目", resource: "project", action: "list" },
  { code: "system:project:remove", name: "删除平台项目", resource: "project", action: "remove" },
  { code: "ai.chat", name: "使用 AI 对话", resource: "ai", action: "chat" },
  { code: "system:user:list", name: "查看用户", resource: "user", action: "list" },
  { code: "system:user:export", name: "导出用户", resource: "user", action: "export" },
  { code: "system:user:import", name: "导入用户", resource: "user", action: "import" },
  { code: "system:user:add", name: "新增用户", resource: "user", action: "add" },
  { code: "system:user:edit", name: "修改用户", resource: "user", action: "edit" },
  { code: "system:user:remove", name: "删除用户", resource: "user", action: "remove" },
  { code: "system:user:reset-password", name: "重置用户密码", resource: "user", action: "reset-password" },
  { code: "system:user:post", name: "分配用户岗位", resource: "user", action: "post" },
  { code: "system:user:dept", name: "分配用户部门", resource: "user", action: "department" },
  { code: "system:user:role", name: "分配用户角色", resource: "user", action: "role" },
  { code: "system:role:list", name: "查看角色", resource: "role", action: "list" },
  { code: "system:role:add", name: "新增角色", resource: "role", action: "add" },
  { code: "system:role:edit", name: "修改角色", resource: "role", action: "edit" },
  { code: "system:role:remove", name: "删除角色", resource: "role", action: "remove" },
  { code: "system:role:export", name: "导出角色", resource: "role", action: "export" },
  { code: "system:role:permission", name: "分配角色权限", resource: "role", action: "permission" },
  { code: "system:role:data-scope", name: "配置角色数据范围", resource: "role", action: "data-scope" },
  { code: "system:menu:list", name: "查看菜单", resource: "menu", action: "list" },
  { code: "system:menu:add", name: "新增菜单", resource: "menu", action: "add" },
  { code: "system:menu:edit", name: "修改菜单", resource: "menu", action: "edit" },
  { code: "system:menu:remove", name: "删除菜单", resource: "menu", action: "remove" },
  { code: "system:permission:list", name: "查看权限", resource: "permission", action: "list" },
  { code: "system:permission:add", name: "新增权限", resource: "permission", action: "add" },
  { code: "system:dept:list", name: "查看部门", resource: "department", action: "list" },
  { code: "system:dept:add", name: "新增部门", resource: "department", action: "add" },
  { code: "system:dept:edit", name: "修改部门", resource: "department", action: "edit" },
  { code: "system:dept:remove", name: "删除部门", resource: "department", action: "remove" },
  { code: "system:post:list", name: "查看岗位", resource: "post", action: "list" },
  { code: "system:post:add", name: "新增岗位", resource: "post", action: "add" },
  { code: "system:post:edit", name: "修改岗位", resource: "post", action: "edit" },
  { code: "system:post:remove", name: "删除岗位", resource: "post", action: "remove" },
  { code: "system:dict:list", name: "查看字典", resource: "dictionary", action: "list" },
  { code: "system:dict:add", name: "新增字典", resource: "dictionary", action: "add" },
  { code: "system:dict:edit", name: "修改字典", resource: "dictionary", action: "edit" },
  { code: "system:dict:remove", name: "删除字典", resource: "dictionary", action: "remove" },
  { code: "system:dict:item:add", name: "新增字典项", resource: "dictionary_item", action: "add" },
  { code: "monitor:audit:list", name: "查看审计日志", resource: "audit", action: "list" },
  { code: "monitor:audit:export", name: "导出审计日志", resource: "audit", action: "export" },
  { code: "monitor:login-log:list", name: "查看登录日志", resource: "login_log", action: "list" },
  { code: "monitor:online:list", name: "查看在线用户", resource: "online_user", action: "list" },
  { code: "monitor:online:kick", name: "强制用户下线", resource: "online_user", action: "kick" },
  { code: "monitor:cache:list", name: "查看缓存", resource: "cache", action: "list" },
  { code: "monitor:cache:remove", name: "删除缓存", resource: "cache", action: "remove" },
  { code: "monitor:job:list", name: "查看定时任务", resource: "job", action: "list" },
  { code: "monitor:job:add", name: "新增定时任务", resource: "job", action: "add" },
  { code: "monitor:job:edit", name: "修改定时任务", resource: "job", action: "edit" },
  { code: "monitor:job:run", name: "执行定时任务", resource: "job", action: "run" },
  { code: "system:ai:provider:list", name: "查看 AI 服务商", resource: "ai_provider", action: "list" },
  { code: "system:ai:provider:add", name: "新增 AI 服务商", resource: "ai_provider", action: "add" },
  { code: "system:ai:provider:edit", name: "修改 AI 服务商", resource: "ai_provider", action: "edit" },
  { code: "system:ai:provider:remove", name: "删除 AI 服务商", resource: "ai_provider", action: "remove" },
  { code: "system:ai:provider:test", name: "测试 AI 服务商连接", resource: "ai_provider", action: "test" },
  { code: "system:ai:model:list", name: "查看 AI 模型", resource: "ai_model", action: "list" },
  { code: "system:ai:model:add", name: "新增 AI 模型", resource: "ai_model", action: "add" },
  { code: "system:ai:model:edit", name: "修改 AI 模型", resource: "ai_model", action: "edit" },
  { code: "system:ai:model:remove", name: "删除 AI 模型", resource: "ai_model", action: "remove" },
  { code: "system:ai:model:test", name: "测试 AI 模型", resource: "ai_model", action: "test" },
  { code: "system:ai:scene:list", name: "查看 AI 场景", resource: "ai_scene", action: "list" },
  { code: "system:ai:scene:edit", name: "配置 AI 场景", resource: "ai_scene", action: "edit" },
  { code: "system:ai:prompt:list", name: "查看 AI 提示词", resource: "ai_prompt", action: "list" },
  { code: "system:ai:prompt:add", name: "新增 AI 提示词", resource: "ai_prompt", action: "add" },
  { code: "system:ai:prompt:edit", name: "编辑 AI 提示词草稿", resource: "ai_prompt", action: "edit" },
  { code: "system:ai:prompt:publish", name: "发布 AI 提示词", resource: "ai_prompt", action: "publish" },
  { code: "system:ai:prompt:remove", name: "删除 AI 提示词", resource: "ai_prompt", action: "remove" },
  { code: "system:ai:conversation:list", name: "查看 AI 会话列表", resource: "ai_conversation", action: "list" },
  { code: "system:ai:conversation:detail", name: "查看 AI 会话详情", resource: "ai_conversation", action: "detail" },
  { code: "system:ai:debug:use", name: "使用 AI 调试", resource: "ai_debug", action: "use" },
  { code: "system:ai:feedback:list", name: "查看 AI 反馈", resource: "ai_feedback", action: "list" },
  { code: "system:ai:feedback:handle", name: "处理 AI 反馈", resource: "ai_feedback", action: "handle" },
  { code: "system:ai:filter:list", name: "查看对话围栏词条", resource: "ai_filter", action: "list" },
  { code: "system:ai:filter:add", name: "新增对话围栏词条", resource: "ai_filter", action: "add" },
  { code: "system:ai:filter:edit", name: "修改对话围栏词条", resource: "ai_filter", action: "edit" },
  { code: "system:ai:filter:remove", name: "删除对话围栏词条", resource: "ai_filter", action: "remove" },
  ...KNOWLEDGE_PERMISSION_SEEDS,
  ...COLLECTION_PERMISSION_SEEDS,
  ...MD_PERMISSION_SEEDS,
  ...CONSTRUCTION_PERMISSION_SEEDS,
  ...THERMAL_PERMISSION_SEEDS,
  ...STANDARD_PERMISSION_SEEDS,
  ...GEO_PERMISSION_SEEDS,
  ...COMPARISON_PERMISSION_SEEDS,
  ...NODE_PERMISSION_SEEDS,
  ...REPORT_PERMISSION_SEEDS,
  ...REVIEW_PERMISSION_SEEDS,
  ...NOTIFICATION_PERMISSION_SEEDS,
  ...FILE_CENTER_PERMISSION_SEEDS,
  ...PUBLIC_LIBRARY_PERMISSION_SEEDS,
  ...AI_QUICK_PROMPT_PERMISSION_SEEDS
] as const;

try {
  const passwordHash = await argon2.hash(env.BOOTSTRAP_ADMIN_PASSWORD, { type: argon2.argon2id });

  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(userIdentities)
      .innerJoin(users, eq(users.id, userIdentities.userId))
      .where(eq(userIdentities.identifier, normalizeLoginIdentifier(env.BOOTSTRAP_ADMIN_USERNAME))).limit(1);

    let adminUserId = existing?.id;
    if (!existing) {
      const [admin] = await tx.insert(users).values({
        displayName: "超级管理员",
        role: "SUPER_ADMIN",
        adminLoginEnabled: true,
        status: "ACTIVE"
      }).returning({ id: users.id });
      await tx.insert(userIdentities).values({
        userId: admin!.id,
        type: "USERNAME",
        identifier: normalizeLoginIdentifier(env.BOOTSTRAP_ADMIN_USERNAME),
        passwordHash,
        verifiedAt: new Date()
      });
      adminUserId = admin!.id;
    }
    if (adminUserId) {
      await tx.insert(userAppAccess).values({
        userId: adminUserId,
        app: "ADMIN",
        role: "SUPER_ADMIN",
        status: "ACTIVE"
      }).onConflictDoNothing();
    }

    await tx.insert(roles).values([
      { code: "platform_admin", name: "平台管理员", description: "管理平台级配置和数据" },
      { code: "channel_operator", name: "渠道业务人员", description: "管理本人创建的项目" },
      { code: "normal_user", name: "普通用户", description: "查看公开项目并使用普通 AI 对话" }
    ]).onConflictDoNothing();

    await tx.insert(permissions).values([...permissionSeeds]).onConflictDoNothing();

    // 知识库基础数据种子（仅元数据，不含产品参数；分类体系与别名词表待甲方确认）
    await tx.insert(knowledgeCategories).values([
      { code: "specification", name: "应用技术规程", description: "产品应用技术规程类文档", sortOrder: 10 },
      { code: "detail-atlas", name: "建筑构造图集", description: "外墙保温系统建筑构造图集类文档", sortOrder: 20 },
      { code: "standard", name: "标准规范", description: "国家标准与行业标准类文档", sortOrder: 30 },
      { code: "application-guide", name: "应用技术资料", description: "应用技术类资料文档", sortOrder: 40 },
      { code: "material-comparison", name: "材料对比", description: "材料对比类文档", sortOrder: 50 },
      { code: "company-profile", name: "企业资料", description: "企业简介等公司资料", sortOrder: 60 },
      { code: "thermal-formula", name: "热工计算表格", description: "热工计算表格与公式类文档", sortOrder: 70 }
    ]).onConflictDoNothing();
    await tx.insert(knowledgeAliases).values([
      { term: "真空绝热复合保温板", alias: "VICP", termType: "ENTITY", scope: "GLOBAL" },
      { term: "真空绝热复合保温板", alias: "VICP板", termType: "ENTITY", scope: "GLOBAL" },
      { term: "真空绝热复合保温板", alias: "真空绝热板", termType: "ENTITY", scope: "GLOBAL" },
      { term: "真空绝热复合保温板", alias: "复合保温板", termType: "ENTITY", scope: "GLOBAL" }
    ]).onConflictDoNothing();
    await tx.insert(knowledgeRankingRules).values(
      buildRankingRuleSeeds().map((rule) => ({ ...rule, enabled: true }))
    ).onConflictDoNothing();

    const seededRoles = await tx.select({ id: roles.id, code: roles.code }).from(roles);
    await tx.update(roles).set({ dataScope: "ALL" }).where(eq(roles.code, "platform_admin"));
    await tx.update(roles).set({ dataScope: "PROJECT_OWNER" }).where(eq(roles.code, "channel_operator"));
    await tx.update(roles).set({ dataScope: "SELF" }).where(eq(roles.code, "normal_user"));
    const seededPermissions = await tx.select({ id: permissions.id, code: permissions.code }).from(permissions);
    const platformAdminRole = seededRoles.find((item) => item.code === "platform_admin");
    const channelRole = seededRoles.find((item) => item.code === "channel_operator");
    const normalRole = seededRoles.find((item) => item.code === "normal_user");
    if (adminUserId && platformAdminRole) {
      await tx.insert(userRoles).values({ userId: adminUserId, roleId: platformAdminRole.id }).onConflictDoNothing();
      await tx.insert(rolePermissions).values(seededPermissions.map((permission) => ({
        roleId: platformAdminRole.id,
        permissionId: permission.id
      }))).onConflictDoNothing();
    }
    const projectCreate = seededPermissions.find((permission) => permission.code === "project.create");
    const publicProjectRead = seededPermissions.find((permission) => permission.code === "project.read_public");
    const aiChat = seededPermissions.find((permission) => permission.code === "ai.chat");
    const reportGenerate = seededPermissions.find((permission) => permission.code === REPORT_PERMISSIONS.GENERATE);
    const reportReview = seededPermissions.find((permission) => permission.code === REPORT_PERMISSIONS.REVIEW);
    if (channelRole && projectCreate && aiChat && reportGenerate && reportReview) {
      await tx.insert(rolePermissions).values([
        { roleId: channelRole.id, permissionId: projectCreate.id },
        { roleId: channelRole.id, permissionId: aiChat.id },
        { roleId: channelRole.id, permissionId: reportGenerate.id },
        { roleId: channelRole.id, permissionId: reportReview.id }
      ]).onConflictDoNothing();
    }
    if (normalRole && publicProjectRead && aiChat) {
      await tx.insert(rolePermissions).values([
        { roleId: normalRole.id, permissionId: publicProjectRead.id },
        { roleId: normalRole.id, permissionId: aiChat.id }
      ]).onConflictDoNothing();
    }
    const ensureMenu = async (values: typeof menus.$inferInsert) => {
      const [menu] = await tx.insert(menus).values(values).onConflictDoUpdate({
        target: menus.routePath,
        set: { ...values, updatedAt: new Date() }
      }).returning({ id: menus.id });
      return menu!.id;
    };
    const systemMenuId = await ensureMenu({
      menuType: "DIRECTORY", name: "系统管理", routePath: "/system", icon: "settings", sortOrder: 200, permissionCode: "platform.manage"
    });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "用户管理", routePath: "/system/user", component: "system/user/index", sortOrder: 10, permissionCode: "system:user:list" });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "角色管理", routePath: "/system/role", component: "system/role/index", sortOrder: 20, permissionCode: "system:role:list" });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "菜单管理", routePath: "/system/menu", component: "system/menu/index", sortOrder: 30, permissionCode: "system:menu:list" });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "部门管理", routePath: "/system/dept", component: "system/dept/index", sortOrder: 40, permissionCode: "system:dept:list" });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "岗位管理", routePath: "/system/post", component: "system/post/index", sortOrder: 50, permissionCode: "system:post:list" });
    await ensureMenu({ parentId: systemMenuId, menuType: "MENU", name: "字典管理", routePath: "/system/dict", component: "system/dict/index", sortOrder: 60, permissionCode: "system:dict:list" });
    await ensureMenu({
      menuType: "MENU", name: "项目管理", routePath: "/project", component: "projects/index", sortOrder: 220, permissionCode: "project.create"
    });
    await ensureMenu({ menuType: "MENU", name: "AI 对话", routePath: "/ai", component: "ai/index", sortOrder: 230, permissionCode: "ai.chat" });

    // ===== B 端菜单（信息架构 2026-09：8 个一级 = 工作台[Admin-Web 静态首页] + 项目/产品/知识/报告/AI 配置/AI 运营/系统）=====
    // 叶子 routePath 全部保留（menuId 不变），只调整挂父级/名称/排序/可见性；权限码不变，角色权限经 permissionCode 关联零损失。
    // 先删除废弃的旧一级目录（子项随后重新挂到新父目录；menus.parentId 无外键约束，同事务内悬空安全）。
    await tx.delete(menus).where(inArray(menus.routePath, [...DEPRECATED_MENU_ROUTE_PATHS]));
    // 旧业务按钮与旧报告菜单路径清理（延续 2026-08 迁移，避免幽灵菜单与重复按钮）。
    await tx.delete(menus).where(inArray(menus.routePath, [
      "/construction/add", "/construction/approve", "/construction/publish",
      "/thermal/import", "/thermal/approve", "/thermal/publish",
      "/comparison/add", "/comparison/approve", "/comparison/publish",
      "/nodes/add", "/nodes/approve", "/nodes/publish",
      "/report-template/add", "/report-template/approve", "/report-template/publish",
      "/report-center/review", "/review-center/approve",
      "/report-template", "/report-center"
    ]));
    // 已被替代 / 早期残留的菜单（清单见 LEGACY_MENU_ROUTE_PATHS 注释）：/report/index、/projects 为早期幽灵菜单，
    // /system/ai、/monitor/ai 为旧 AI 合并入口（AI 配置 /ai-config、AI 运营 /ai-ops 恢复为独立一级菜单）。
    // 这里只删顶级节点，其子菜单因 parentId 失去落点悬空，由 ensureMenuTree 之后的兜底清理统一移除。
    await tx.delete(menus).where(inArray(menus.routePath, [...LEGACY_MENU_ROUTE_PATHS]));

    const ensureMenuTree = async (nodes: readonly MenuSeedNode[], parentId: string | null = null): Promise<void> => {
      for (const node of nodes) {
        const menuId = await ensureMenu({
          parentId,
          menuType: node.menuType,
          name: node.name,
          routePath: node.routePath,
          component: node.component ?? null,
          icon: node.icon ?? null,
          sortOrder: node.sortOrder,
          isExternal: false,
          visible: node.visible ?? true,
          permissionCode: node.permissionCode ?? null
        });
        if (node.children && node.children.length > 0) {
          await ensureMenuTree(node.children, menuId);
        }
      }
    };
    await ensureMenuTree(buildMenuSeedTree());

    // 悬空节点兜底清理：parentId 指向不存在菜单的节点循环删除（含删除遗留顶级目录后级联悬空的子节点）。
    // menus.parentId 无外键约束，历史操作可能留下孤儿子节点，这里循环清理直到没有悬空（最深层的最后删）。
    let danglingMenuCount = 0;
    for (;;) {
      const allMenuRows = await tx.select({ id: menus.id, parentId: menus.parentId }).from(menus);
      const menuIdSet = new Set(allMenuRows.map((row) => row.id));
      const danglingIds = allMenuRows
        .filter((row) => row.parentId !== null && !menuIdSet.has(row.parentId))
        .map((row) => row.id);
      if (danglingIds.length === 0) break;
      await tx.delete(menus).where(inArray(menus.id, danglingIds));
      danglingMenuCount += danglingIds.length;
    }
    if (danglingMenuCount > 0) {
      console.info(`已清理悬空菜单节点 ${danglingMenuCount} 个（parentId 指向不存在的菜单）`);
    }

    // 材料对比五维（固定，服务层禁止删除/禁用）与可扩展子指标目录
    await tx.insert(comparisonDimensions).values([
      { code: "thermal", name: "保温", sortOrder: 10, remark: "五维固定维度" },
      { code: "fire", name: "防火", sortOrder: 20, remark: "五维固定维度" },
      { code: "durability", name: "耐久", sortOrder: 30, remark: "五维固定维度" },
      { code: "construction", name: "施工", sortOrder: 40, remark: "五维固定维度" },
      { code: "approval", name: "报审", sortOrder: 50, remark: "五维固定维度" }
    ]).onConflictDoNothing();

    // 系统预置报告模板（内部渲染配置；普通业务按 reportType 自动选用，不在日常菜单维护）
    await tx.insert(reportTemplates).values({
      code: "standard_report",
      version: 1,
      name: "综合技术方案报告",
      description: "内部预置：企业/项目条件/标准限值/候选方案/用户选择/热工计算/节点/构造/对比/验收/来源/免责声明",
      sectionsJson: DEFAULT_REPORT_SECTIONS,
      changeNote: "初始默认模板",
      requiresProject: false,
      status: "PUBLISHED",
      publishedAt: new Date()
    }).onConflictDoNothing();
    await tx.insert(reportTemplates).values({
      code: "project_brief",
      version: 1,
      name: "项目方案简报",
      description: "内部预置：封面/项目概况/方案/选用结论/引用依据/免责声明",
      sectionsJson: PROJECT_BRIEF_SECTIONS,
      changeNote: "初始预置简报模板",
      requiresProject: false,
      status: "PUBLISHED",
      publishedAt: new Date()
    }).onConflictDoNothing();
    await tx.insert(reportTemplates).values({
      code: "material_compare",
      version: 1,
      name: "材料对比报告",
      description: "内部预置：封面/对比/引用依据/免责声明",
      sectionsJson: MATERIAL_COMPARE_SECTIONS,
      changeNote: "初始预置对比模板",
      requiresProject: false,
      status: "PUBLISHED",
      publishedAt: new Date()
    }).onConflictDoNothing();
    await tx.insert(reportSettings).values({
      key: "default",
      defaultReportType: "technical_scheme",
      showCalculationProcess: true,
      showSourceReferences: true,
      showDisclaimer: true,
      defaultExportFormat: "PDF"
    }).onConflictDoNothing();

    await tx.insert(aiProviders).values({
      code: "deepseek",
      name: "DeepSeek",
      description: "DeepSeek 官方 OpenAI 兼容接口",
      type: "OPENAI_COMPATIBLE",
      baseUrl: "https://api.deepseek.com/v1",
      enabled: true
    }).onConflictDoNothing();

    const [deepSeekProvider] = await tx.select({ id: aiProviders.id }).from(aiProviders)
      .where(eq(aiProviders.name, "DeepSeek")).limit(1);
    if (deepSeekProvider) {
      await tx.insert(aiModels).values({
        providerId: deepSeekProvider.id,
        code: "deepseek-chat",
        displayName: "DeepSeek Chat",
        modelId: "deepseek-chat",
        description: "DeepSeek 通用对话模型",
        capabilities: {},
        supportsVision: false,
        reasoningLevel: "HIGH",
        isDefault: false,
        lastTestStatus: "UNTESTED",
        enabled: false
      }).onConflictDoUpdate({
        target: [aiModels.providerId, aiModels.modelId],
        set: {
          displayName: "DeepSeek Chat",
          updatedAt: new Date()
        }
      });
    }

    const sceneSeeds = [
      { code: "general_chat", name: "通用对话", description: "默认对话入口：用户不选择场景，由后端按问题自动检索知识/项目/热工能力", allowReasoning: true, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: true, allowTools: true, enabled: true, visibility: "USER" as const, sort: 1 },
      { code: "project_design", name: "项目设计", description: "项目设计咨询（内部能力，由能力路由按需启用）", allowReasoning: false, requireProject: true, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: false, visibility: "INTERNAL" as const, sort: 2 },
      { code: "material_compare", name: "材料对比", description: "材料对比分析（内部能力，消费后台已审核对比规则）", allowReasoning: false, requireProject: true, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 3 },
      { code: "product_consultation", name: "产品咨询", description: "单产品咨询解释（内部能力，不是独立 Agent）", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: true, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 12 },
      { code: "standard_qa", name: "标准问答", description: "建筑标准条文问答（内部能力，由知识检索承接）", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: false, visibility: "INTERNAL" as const, sort: 4 },
      { code: "report_generate", name: "报告生成", description: "工程报告生成（内部能力）", allowReasoning: false, requireProject: true, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: false, visibility: "INTERNAL" as const, sort: 5 },
      { code: "information_extract", name: "信息抽取", description: "建筑资料信息抽取（内部能力）", allowReasoning: false, requireProject: true, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: false, visibility: "INTERNAL" as const, sort: 6 },
      { code: "conversation_title", name: "会话标题生成", description: "根据会话首条消息自动生成简短标题（内部场景）", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 7 },
      { code: "knowledge_qa", name: "知识问答", description: "知识库检索测试问答：仅依据已发布资料回答（B 端检索测试页，INTERNAL）", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 8 },
      { code: "thermal_calculation", name: "热工计算解释", description: "解释确定性热工计算结果，禁止自行估算", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 9 },
      { code: "vision_understanding", name: "图像理解", description: "聊天图片观察上下文，不替代业务编排", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: false, enabled: true, visibility: "INTERNAL" as const, sort: 10 },
      { code: "collection_agent", name: "采集 Agent", description: "自动采集 Agent Loop 内部场景", allowReasoning: false, requireProject: false, allowFileUpload: false, allowKnowledgeSearch: false, allowTools: true, enabled: true, visibility: "INTERNAL" as const, sort: 11 }
    ] as const;

    const scenePrompts = [
      { code: "general_chat", name: "通用对话提示词", systemPrompt: "关注用户当前问题。寒暄直接回应；涉及产品、标准、项目或报告时按对应业务处理。不要解释系统如何工作。" },
      { code: "project_design", name: "项目设计提示词", systemPrompt: "关注当前项目条件对方案或产品选择的影响。缺失条件时询问，不要补造项目参数。" },
      { code: "material_compare", name: "材料对比提示词", systemPrompt: "关注结构化对比结果中的差异。只解释差异，不要复述整份对比上下文。热工缺失时说明暂不参与比较。不要打分、排名或替用户做唯一选择。" },
      { code: "product_consultation", name: "产品咨询提示词", systemPrompt: "关注单产品的性能、适用场景和优势。用户只给出产品名时，自然追问想了解哪一方面。资料足够则直接给结论、必要条件和来源。" },
      { code: "standard_qa", name: "标准问答提示词", systemPrompt: "关注与用户问题直接相关的标准、条文和技术要求。有可靠资料时给出关键结论及对应出处；资料不足时直接说明目前不能确定的部分。" },
      { code: "report_generate", name: "报告生成提示词", systemPrompt: "关注已确认选择或已固化材料。聊天里只需简短确认已按所选内容生成，不要复述项目资料和全部历史结论。" },
      { code: "information_extract", name: "信息抽取提示词", systemPrompt: "你是建筑资料信息抽取助手。只提取原文存在的信息，缺失字段返回空值，不得猜测。" },
      { code: "conversation_title", name: "会话标题生成提示词", systemPrompt: "你是会话标题生成助手。根据用户的第一条消息生成一个 8-20 个字符的中文会话标题，概括对话主题；只输出标题本身，不要引号、标点、序号或任何解释。" },
      { code: "knowledge_qa", name: "知识问答提示词", systemPrompt: "关注与用户问题直接相关的图集、标准、规范和构造做法。有可靠资料时给出关键结论及对应出处；资料不足时直接说明目前不能确定的部分。" },
      { code: "thermal_calculation", name: "热工计算解释提示词", systemPrompt: "关注确定性热工计算结果。先给结果，再给简短解释；计算过程仅在用户询问时展开。没有结果时说明这部分暂时不参与比较。" },
      { code: "vision_understanding", name: "图像理解提示词", systemPrompt: "你是建筑资料看图助手。只描述图片中可见的内容，不确定处明确说明，不把观察结果当作已发布标准或计算结果。" },
      { code: "collection_agent", name: "采集 Agent 提示词", systemPrompt: "你是资料采集助手。使用 browse_page 选择下一步 URL，使用 save_record 保存相关页面，完成后可调用 finish_collection。只访问起始站点同域链接，不要编造标题或摘要。同域、已访问、页数、步数、超时、fingerprint 去重由系统强制执行。" }
    ] as const;

    await tx.insert(aiScenes).values(sceneSeeds.map((scene) => ({
      ...scene,
      temperature: null,
      maxOutputTokens: null
    }))).onConflictDoNothing();

    await tx.update(aiScenes).set({ allowTools: true, updatedAt: new Date() })
      .where(eq(aiScenes.code, "general_chat"));

    const [deepSeekModel] = await tx.select({ id: aiModels.id }).from(aiModels)
      .where(and(eq(aiModels.providerId, deepSeekProvider?.id ?? ""), eq(aiModels.modelId, "deepseek-chat"))).limit(1);

    const ensureScenePrompt = async (sceneCode: string) => {
      const [scene] = await tx.select({ id: aiScenes.id }).from(aiScenes).where(eq(aiScenes.code, sceneCode)).limit(1);
      if (!scene) return;
      const promptSeed = scenePrompts.find((prompt) => prompt.code === sceneCode);
      const [existingPrompt] = await tx.select({ id: prompts.id }).from(prompts).where(eq(prompts.code, sceneCode)).limit(1);
      const promptId = existingPrompt?.id ?? (await tx.insert(prompts).values({
        sceneId: scene.id,
        name: promptSeed?.name ?? sceneCode,
        code: sceneCode,
        description: promptSeed?.systemPrompt.slice(0, 60)
      }).onConflictDoNothing().returning({ id: prompts.id }))[0]?.id;
      if (!promptId) return;
      const [published] = await tx.select({ id: promptVersions.id }).from(promptVersions)
        .where(and(eq(promptVersions.promptId, promptId), eq(promptVersions.status, "PUBLISHED"))).limit(1);
      if (published) {
        await tx.update(prompts).set({ activeVersionId: published.id, updatedAt: new Date() })
          .where(and(eq(prompts.id, promptId), isNull(prompts.activeVersionId)));
        await tx.update(aiScenes).set({ promptId, updatedAt: new Date() })
          .where(and(eq(aiScenes.id, scene.id), isNull(aiScenes.promptId)));
        return;
      }

      await tx.update(aiScenes).set({ promptId, updatedAt: new Date() })
        .where(and(eq(aiScenes.id, scene.id), isNull(aiScenes.promptId)));
      if (!promptSeed) return;

      const existingVersions = await tx.select({
        version: promptVersions.version,
        status: promptVersions.status
      }).from(promptVersions).where(eq(promptVersions.promptId, promptId));
      // 已有 DISABLED/历史发布时不再强插，避免覆盖管理员停用，也避免 (prompt_id, version) 唯一冲突
      if (existingVersions.some((row) => row.status !== "DRAFT")) return;

      const nextVersion = existingVersions.reduce((max, row) => Math.max(max, row.version), 0) + 1;
      const [created] = await tx.insert(promptVersions).values({
        promptId,
        version: nextVersion,
        content: promptSeed.systemPrompt,
        status: "PUBLISHED",
        changeNote: nextVersion === 1 ? "初始版本" : "seed 补齐已发布版本",
        publishedAt: new Date()
      }).onConflictDoNothing().returning({ id: promptVersions.id });
      if (!created) return;
      await tx.update(prompts).set({ activeVersionId: created.id, updatedAt: new Date() }).where(eq(prompts.id, promptId));
      await tx.update(aiScenes).set({ promptId, updatedAt: new Date() }).where(eq(aiScenes.id, scene.id));
    };
    for (const scene of sceneSeeds) await ensureScenePrompt(scene.code);

    if (deepSeekModel) {
      await tx.update(aiScenes).set({ defaultModelId: deepSeekModel.id, updatedAt: new Date() })
        .where(and(inArray(aiScenes.code, ["general_chat", "material_compare", "conversation_title"]), isNull(aiScenes.defaultModelId)));
    }

    // 存量场景补齐可见性：C 端默认 general_chat（USER），其余内部场景不要求用户选择
    await tx.update(aiScenes).set({
      visibility: "USER",
      allowKnowledgeSearch: true,
      description: "默认对话入口：用户不选择场景，由后端按问题自动检索知识/项目/热工能力",
      updatedAt: new Date()
    }).where(eq(aiScenes.code, "general_chat"));
    await tx.update(aiScenes).set({ visibility: "INTERNAL", updatedAt: new Date() })
      .where(inArray(aiScenes.code, [
        "project_design", "material_compare", "product_consultation", "standard_qa", "report_generate",
        "information_extract", "conversation_title", "knowledge_qa"
      ]));

    await tx.insert(aiQuickPrompts).values(DEFAULT_QUICK_PROMPTS).onConflictDoNothing();
    const existingQuickPrompts = await tx.select().from(aiQuickPrompts);
    for (const row of existingQuickPrompts) {
      const seed = DEFAULT_QUICK_PROMPTS.find((item) => item.title === row.title && item.position === row.position);
      if (!seed) continue;
      if (row.content === seed.content && row.description === seed.description) continue;
      if (!isLegacySystemWordingQuickPrompt(row.content) && row.content !== seed.content) continue;
      await tx.update(aiQuickPrompts).set({
        description: seed.description,
        content: seed.content,
        icon: seed.icon,
        sortOrder: seed.sortOrder,
        actionType: seed.actionType,
        updatedAt: new Date()
      }).where(eq(aiQuickPrompts.id, row.id));
    }
  });

  await seedThermalDefaults(db);
  console.info("基础数据初始化完成");
} finally {
  await client.end({ timeout: 5 });
}
