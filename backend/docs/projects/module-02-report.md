# 模块 02 交付报告｜项目管理（B 端查看/删除 + Backend 权限 + C 端可见性/AI/报告关联）

生成时间：2026-10-25 21:19（CST）
代码基线：`main` @ `1f28ebe` + 本模块未提交改动
结论：**真实 HTTP 验收 99/99 通过**（2026-10-28 复验，见 §8；§4 为 10-25 首轮 93 项证据）；三端类型检查 0 错误；相关单测全绿。
本轮未发现新的产品级权限缺口，修正的是验收用例自身的 3 项错误期望（详见 §2.1）。

---

## 1. 现状定位（真实文件 / 路由 / 实体）

| 能力 | 真实位置 |
| --- | --- |
| 项目实体 | `backend/src/db/schema.ts` → `projects`（`visibility` / `visibilityPolicy` / `visibleDepartmentId` / `includeChildDepartments` / `createdById` / `deletedAt`） |
| 可见性枚举 | `PROJECT_VISIBILITY` = `PRIVATE` / `PUBLIC` / `DEPARTMENT`（`shared/constants.ts`） |
| 权限判定（唯一出口） | `backend/src/shared/permissions.ts`：`canViewProject` / `canViewProjectContent` / `canEditProject` / `canDeleteProject` / `canManageProject` |
| 部门范围 | `backend/src/shared/department-tree.ts` + `plugins/auth.ts`（每请求从 `user_departments` 实时解析，不缓存） |
| C 端项目路由 | `backend/src/modules/projects/projects.routes.ts`：`POST /projects`、`GET /client/projects`、`GET /client/projects/counts`、`PATCH /client/projects/:id`、`PATCH /client/projects/:id/visibility`、`DELETE /client/projects/:id`、`GET /projects/public`、`GET /projects/:id` |
| B 端项目路由 | 同文件 `platformProjectRoutes`：`GET /platform/projects`、`GET /platform/projects/statistics`、`GET /platform/projects/:id`、`DELETE /platform/projects/:id`；`POST /workspace/projects` 恒拒绝 |
| 列表/计数/删除服务 | `backend/src/modules/projects/project.service.ts` |
| 06 授权上下文 | `backend/src/modules/projects/authorized-project-context.ts`，路由 `GET /api/v1/ai/projects/:id/authorized-context`（`modules/ai/ai.routes.ts:726`） |
| 报告访问 | `backend/src/modules/reports/report-access.ts`（`publishedAt` 是唯一扩权开关） |
| 文件访问 | `backend/src/modules/files/file-access.ts` + `files.routes.ts` |
| B 端页面 | `admin-web/src/views/projects/index.vue`、`detail.vue`、`composables/useProjectCenter.ts`、`utils/project.ts` |
| C 端页面 | `app/src/pages/projects/index.vue`（全部/公开/私有 Tab）、`project-create`（含编辑模式）、`project-detail`、`components/project/ProjectVisibilityFields.vue` |

现状结论：路由、实体、页面均已存在且复用现有部门/权限体系，没有新建第二套权限模型。

---

## 2. 本轮实际改动

### 2.1 `backend/scripts/verify-module-02-projects.ts`（验收脚本修正 + 扩充）

首次运行（隔离库 `vicp_mod02_uat_33765`）结果为 **70/73**，3 项失败全部集中在「老 Snapshot → PDF 权限回归」：

| 失败项 | 期望 | 实际 | 根因 |
| --- | --- | --- | --- |
| 老报告:他人读正文(已发布) | true | false | 用例把老报告建在了**刚被 B 端删除**的项目上 |
| 老报告:创建者取 PDF 下载地址 | true | false | 同上，删除后按归档策略一律 404 |
| 老报告:他人读快照 | 404 | 403 | 平台快照接口先执行 `system:report:generate` RBAC，C 端令牌必然 403 |

判断：这是**用例逻辑错误**，不是实现错误——同一段用例既要求「删除后仍可读」又要求「删除后 404」，自相矛盾。
修正方式：
- 老报告改挂到**在用的公开项目**（`A 的历史方案项目`），先验证「他人可读正文 / 他人不可取 PDF / 创建者可取 PDF」；
- 再删除该项目，单独断言「他人读正文 404」「创建者取 PDF 404」，把归档策略作为事实固化；
- 快照项改为断言 403，并注明对象级 `canViewReportSnapshot` 判定由单测覆盖（`report-access.test.ts:104`）。

同时补齐规格要求但原脚本未覆盖的检查：
- C 端分页（`pageSize=1` 两页不重复、total 与计数一致）、关键词搜索（命中/无结果/不越过授权）；
- B 端分页与关键词搜索、删除后详情 404 与列表不再包含；
- **非超管后台账号**默认既无列表权限码也不能删除他人项目（3 项）。

### 2.2 `admin-web/src/composables/useProjectCenter.test.ts`（新增，5 例）

覆盖「删除需确认与失败提示」：
- 必须经过 `danger` 二次确认，标题 `删除项目`、按钮 `删除`、内容含项目名；
- 取消确认时不发请求（`status: 'cancelled'`）；
- 确认后才调用 `deletePlatformProject`，成功提示 `项目已删除`；
- 接口返回空载荷时提示仍有兜底文案；
- 删除失败向上抛出，不误报成功。

### 2.3 文档

新增本报告；`docs/projects/README.md` 保留为实现与接口说明（§6 指向本文件）。

---

## 3. 最终权限矩阵

### 3.1 项目元数据（`canViewProject`）

| 可见性 | 创建者 | B 端超管 | 同部门（精确） | 子部门成员 | 异部门 | 无部门 | 匿名 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `PRIVATE` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `PUBLIC` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| `DEPARTMENT` + `includeChildDepartments=true` | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `DEPARTMENT` + `false` | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| 软删除 | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 3.2 私有资料（`canViewProjectContent` = 创建者或 B 端超管）

| 资料 | 创建者 | 他人（项目可见） |
| --- | --- | --- |
| AI 会话 / 消息 | ✅ | ❌（列表 0、详情 404） |
| 聊天附件 / 项目文件 | ✅ | 仅自己上传 |
| AI 长期记忆 | ✅ | ❌（404） |
| 报告草稿 / 未发布 | ✅ | ❌（404） |
| 已发布报告正文 | ✅ | ✅ 只读 |
| 报告 PDF/HTML/图片 | ✅ | ❌（`download-url` 404） |
| 报告冻结快照 | ✅ | ❌ |

### 3.3 动作

| 动作 | C 端 | B 端 |
| --- | --- | --- |
| 新增 | 仅 `C_APP`/`PC_AI` + `NORMAL_USER` | 接口恒拒绝 |
| 编辑 / 改可见性 | 仅创建者 | **无入口、无接口** |
| 删除 | 仅创建者 | `system:project:remove` + 创建者或超管；无权限统一 404 |
| 列表 / 详情 | 授权范围（SQL 过滤） | `system:project:list`；非超管仅自己创建 |

### 3.4 `authorizedProjectContext`（给 06 工作线）

`schemaVersion=1`，字段：`project`、`permissions{canViewProject,canViewContent,canManageProject,canGenerateReport}`、`contentAccess{reason,granted,message}`、`counts{conversations,reports,publishedReports}`、`summary`。
约定：不可见/已删除/未关联 → `project: null` + `NO_ACCESS`（不报错）；他人可见项目 → `VISIBLE_NOT_OWNER`，`counts` 恒为 0，不查询真实数据。

---

## 4. 可复现验收

### 4.1 环境准备（隔离库，不写共享库）

```bash
# 1) 建库（需 CREATEDB 权限；每次全新库，脚本内项目名固定）
node -e "require('postgres')('postgresql://<user>:<pwd>@<host>:5372/postgres',{max:1})
  .unsafe('create database vicp_mod02_uat_<random>').then(()=>process.exit(0))"

# 2) 迁移
export DATABASE_URL="postgresql://<user>:<pwd>@<host>:5372/vicp_mod02_uat_<random>"
npx drizzle-kit migrate

# 3) 真实 HTTP 验收（Fastify inject，走真实鉴权/部门解析/SQL）
npx tsx scripts/verify-module-02-projects.ts | tee logs/module-02/uat-run.json
# 退出码 0 = 全通过；输出 JSON 含 total/passed/failed/checks[]
```

本轮实际执行：库 `vicp_mod02_uat_94374`，`2026-10-25T13:19:28Z`，**total 93 / passed 93 / failed 0**，进程退出码 0。验收完成后已删除该隔离库；按上方命令可原样重建（脚本自建用户/部门/项目，不依赖历史数据）。

### 4.2 用例分布（91 项）

| 场景组 | 项数 |
| --- | --- |
| 创建私有/公开/部门公开 + 越权分享部门 | 9 |
| C 端 全部·公开·私有 Tab、子部门规则、部门变动后生效 | 21 |
| 计数、分页、关键词搜索、历史语义回归 | 11 |
| 详情与猜 ID（跨部门 / 匿名） | 3 |
| 会话 / 报告 / 文件 / 附件 / AI 记忆 / PDF 拒绝 | 15 |
| `authorizedProjectContext` | 5 |
| B 端列表/详情/删除/无编辑/分页搜索/非超管默认拒绝 | 17 |
| 删除后行为（详情/列表/重复删/非超管删不掉） | 4 |
| 老 Snapshot → PDF 回归（在用 + 删除后） | 8 |
| **合计** | **93** |

### 4.3 关键负例（实测值）

| 用例 | 实测 |
| --- | --- |
| 匿名读公开项目 | `401` |
| C 猜 A 私有项目 ID / 部门项目 ID | `404` / `404` |
| C 读 A 的公开项目 | `true`（仅元数据） |
| C 读 A 的会话（公开项目） | `404` |
| C 按公开项目筛选会话列表 | `total=0` |
| C 读未发布报告 | `404` |
| C 读已发布报告 | `true`，且不返回 `solutionSnapshotId` |
| C 列公开项目文件 / 取他人 PDF | `total=0` / `404` |
| C 读公开项目 AI 记忆 | `404` |
| ctx 他人 `canViewContent` / `counts` | `false` / 全 0，`reason=VISIBLE_NOT_OWNER` |
| B 把 A 的会话移到自己项目 | `404` |
| B 把 A 的报告关联到自己项目 | `404` |
| B 端新增项目 / 编辑接口 | `success=false` / `404` |
| 非超管后台列表 / 删除他人项目 | `403` / `403`，项目仍存在 |
| C 端令牌调 B 端删除 | `403` |
| 删除后详情 / 重复删除 | `404` / `404` |
| 不传 `scope`（历史客户端） | 仅本人创建，`total=3`，未被改成全量视图 |
| 历史 `visibility=PRIVATE` 过滤 | `total=1`，兼容保留 |

### 4.4 单测与类型检查

| 命令 | 结果 |
| --- | --- |
| `backend: npx vitest run src/modules/projects src/shared/permissions` | 38 passed |
| `backend: npx vitest run src/modules/reports/report-access.test.ts src/modules/files` | 31 passed |
| `backend: npx tsc -p tsconfig.json --noEmit` | 0 错误 |
| `admin-web: npx vitest run src/utils/project.test.ts src/composables/useProjectCenter.test.ts src/api/modules/projects.test.ts src/views/projects` | 35 passed |
| `admin-web: npx vue-tsc --noEmit` | 0 错误 |
| `app: node scripts/run-tests.mjs` | 172 passed |
| `app: npx vue-tsc --noEmit` | 0 错误 |

---

## 5. 已知未决产品规则（需产品确认，本轮不自行引入）

1. **跨多部门可见**：当前模型只有单个 `visibleDepartmentId`，未引入部门数组；若要「一个项目同时公开给多个部门」，需要新表或数组字段 + 迁移审批。
2. **删除项目后创建者失去自己报告与 PDF**：现有策略是 `getReportWithProject` / `findProject` 过滤 `deletedAt`，导致项目删除后连创建者也无法读取其报告正文与 PDF（本报告 §4.3 已实测固化）。是否要为「归档可读」开口子属产品决策，本轮未改。
3. **平台快照接口对 C 端恒 403**：`/platform/reports/:id/snapshot` 先做 `system:report:generate` RBAC。若 06 工作线需要 C 端读快照，应新增 C 端专用只读端点，而不是放开平台权限。
4. **B 端统计卡只展示 3 项**：后端 `statistics` 已返回 `department`，前端只渲染 总数/公开/私有；可视需要补第 4 张卡。
5. **无租户模型**：系统不存在租户/租户隔离字段，「跨租户不得猜 ID」当前等价于「跨部门/跨用户不得猜 ID」，已由 404 统一兜底。

---

## 6. NOT_RUN（未执行及原因）

| 项 | 原因 |
| --- | --- |
| 微信小程序真机 / 开发者工具 UI 验收（Tab 切换、部门选择、编辑回填的端到端点击） | 本机无微信开发者工具与开发者账号授权，无法产出真机证据；C 端逻辑由真实 HTTP 验收 + `utils/projectVisibility` 单测覆盖 |
| H5 端完整手工验收 | 仅具备开发调试用途，未作为验收环境 |
| App（Android/iOS）打包验收 | 未构建原生包 |
| 非超管后台账号**具备** `system:project:list` 时的列表范围 E2E | 隔离库未载入 RBAC 菜单/角色种子，无法构造「有权限码的非超管」；该规则由 `project-statistics.test.ts`（`platformProjectScopeWhere`）与 `permissions.test.ts`（`canDeleteProject`）单测覆盖，E2E 只验证了默认拒绝（403） |
| 生产环境权限策略调整、数据迁移、部署 | 按边界要求需另行审批 |
| 并发/压测 | 不在本模块验收范围 |

---

## 7. 共享文件与冲突声明

| 文件 | 性质 | 说明 |
| --- | --- | --- |
| `backend/src/shared/permissions.ts` | **共享** | 本模块新增 `canViewProjectContent` 并调整 `canDeleteProject`/`canManageProject` 的 `clientType` 条件；06 AI、报告、文件模块均消费。若其他工作线要改同名函数，需先与本模块对齐语义 |
| `backend/src/shared/department-tree.ts` | 共享 | `isDepartmentVisibleToUser` 被本模块与部门管理共用，本轮未改 |
| `backend/src/modules/ai/ai.routes.ts` | 共享 | 仅新增 `GET /ai/projects/:id/authorized-context` 一条路由；06 工作线需消费而非重写判定 |
| `backend/scripts/verify-module-02-projects.ts` | 模块私有 | 验收脚本 |
| `admin-web/src/views/projects/*`、`app/src/pages/project*` | 模块私有 | B 端 / C 端页面 |

数据库变更：本模块**无新增迁移**（`projects.visibility` / `visibleDepartmentId` / `includeChildDepartments` 已在既有 schema 中）；本轮仅在隔离库执行既有 56 个迁移。

---

## 8. 变更记录

### 2026-10-28｜可见范围改为两级 + 部门不再绑定创建者

**产品决策（已确认）**

1. 表单从「私有 / 全部登录用户可见 / 按部门公开」三选一，改为 **私有 / 公开** 两级；选「公开」后再选 **全部 / 部门**。
2. 新建时点「公开」默认落在「全部」，想收窄再选「部门」。
3. 「按部门公开」的部门是**可见范围目标**，不再要求创建者属于该部门。
4. 删除三处说明文案，并一并删除「仅创建者可见」「所选部门及其（可选）下级部门成员可查看项目信息」等描述，表单只留标签。

**实现改动**

| 文件 | 改动 |
| --- | --- |
| `backend/src/modules/client-profile/client-profile.service.ts` | 新增 `listClientAssignableDepartments`（全部未删除部门，带 `pathName`/`hasChildren`，按路径排序）；抽出 `loadDepartmentRows` / `mapDepartmentOptions` 供两个入口复用 |
| `backend/src/modules/client-profile/client-profile.routes.ts` | 新增 `GET /api/v1/client/departments/options`；`/me/departments` 语义收窄为「我的部门」 |
| `backend/src/modules/projects/project.service.ts` | `assertVisibleDepartmentAssignable` 去掉 `actor` 归属校验，只校验部门存在且未删除；`PUBLIC` 视图增加「本人创建的非私有项目」分支 |
| `app/src/components/project/ProjectVisibilityFields.vue` | 两级交互（`mode` / `scope` 两个可写计算属性）；部门选择器始终可用，单选时免选择、多选时 action sheet 显示完整路径；切走再切回会还原上次部门 |
| `app/src/utils/projectVisibility.ts` | 新增 `visibilityModeOf` / `visibilityScopeOf` / `visibilityFromSelection`；删除 `projectVisibilityDescription` 与 `NO_DEPARTMENT_HINT` |
| `app/src/composables/useSelectableDepartments.ts`、`api/modules/profile.ts` | 候选部门改走 `/client/departments/options` |
| `admin-web` | 无改动（B 端只读，不涉及可见范围编辑） |

**行为变化**

- 任意登录用户可把项目公开给任意未删除部门（含自己不隶属的部门）。跨部门项目仍只对目标部门可见：实测华东用户看不到、华西用户能看到。
- 创建者的「公开」Tab 现在包含「自己公开给其他部门的项目」。不修这一条时，这类项目会从创建者的公开视图里消失（他不在目标部门内），只留在「全部」里，定义不自洽。

**验证**

| 项 | 结果 |
| --- | --- |
| 隔离库真实 HTTP | `vicp_mod02_uat_19070`，`2026-10-28T01:42:25Z`，**99/99 通过**（跨部门公开与候选部门新增 7 项、替换原「应拒绝」1 项，净增 6 项） |
| 后端相关单测 | 45 passed（含候选部门 3 例、PUBLIC 视图谓词） |
| C 端可见性单测 | 48 passed（含两级映射 7 例） |
| 三端 typecheck | backend / admin-web / app 均 0 错误 |

**UAT 口径变更**：原用例「A 分享到非本人部门 → 应失败」已随产品决策改为「→ 成功，且只对目标部门可见」。

**仍未验证**：两级 UI 的实际视觉效果与点击手感受本机无微信开发者工具限制，未做真机验收；两级映射逻辑、提交体构造由纯函数单测覆盖。

---

## 9. 变更记录（续）

### 2026-10-29｜修复 C 端项目列表页不请求列表接口

**现象**：`app/src/pages/projects/index.vue` 打开后不发 `/api/v1/client/projects` 请求，列表空白。

**根因**：页面用 `<z-paging>` 做分页，但 z-paging 从未被注册。
- `pages.config.ts` 里有一段 `easycom.custom` 规则想把 `z-paging` 映射到 `z-paging/components/z-paging$1/z-paging$1.vue`；
- 本项目的 H5/小程序构建走 `@uni-helper/plugin-uni` + `@uni-helper/vite-plugin-uni-components`，**两者都不读取 pages.json 的 easycom**，该规则从未生效；
- 编译产物里 `<z-paging>` 退化为 `_resolveComponent("z-paging")` 运行时解析 → 未注册组件被当成普通未知元素渲染 → `@query` 永不触发 → 没有列表请求。
- 佐证：修复前 H5 编译产物为 `const _component_z_paging = _resolveComponent("z-paging")`，且无任何 z-paging import；`wd-*` 组件因走了 resolver 而正常解析，所以只有 z-paging 受影响。

**修复**
| 文件 | 改动 |
| --- | --- |
| `app/src/resolver/index.ts` | 新增 `ZPagingResolver()`：把 `ZPaging` / `z-paging` / `ZPagingCell` 等映射到 `z-paging/components/<name>/<name>.vue`；不注册没有独立 `.vue` 的 `z-paging-refresh` / `z-paging-load-more` |
| `app/vite.config.ts` | `UniHelperComponents.resolvers` 增加 `ZPagingResolver()` |
| `app/pages.config.ts` | 删除从未生效的 `easycom.custom` 规则，留注释说明改由 resolver 注册 |
| `app/src/resolver/index.test.ts` | 新增 8 条断言，锁住解析结果（PascalCase/kebab 命中、子组件、排除项、不影响 wot） |

**验证**
| 项 | 结果 |
| --- | --- |
| H5 编译产物 | `_resolveComponent("z-paging")` 归零，改为静态 import `/node_modules/z-paging/components/z-paging/z-paging.vue` |
| 微信小程序构建 | `dist/build/mp-weixin/pages/projects/index.json` 的 `usingComponents` 含 `"z-paging": "../../node-modules/z-paging/components/z-paging/z-paging"`，且 `z-paging.js/.wxml/.json/wxs` 均已产出 |
| z-paging 首次查询链路 | 读源码确认 `mounted()` → `_preReload()` → 派发 `@query`（`auto` 默认开启） |
| 后端三个接口 | 隔离库 + 真实登录令牌实测 `/client/projects`、`/client/projects/counts`、`/client/departments/options` 全部 200 |
| C 端单测 / 类型检查 | 183 passed；`vue-tsc` 0 错误 |

**仍未验证**：沙箱内 Chrome 无法启动（`DevToolsActivePort` 失败，`--no-sandbox` 亦无效），没做成「打开页面看 Network 面板」的浏览器级复现；改用「编译产物 + 小程序 usingComponents + 源码链路 + 接口实测」四重证据替代。
