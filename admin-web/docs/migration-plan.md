# 蓝格 VICP 管理端迁移计划

## 1. 目标与文档使用

将现有 D:\work\lg-vicp\admin-web 逐模块迁移 这个 React 管理端，保留现有业务规则和接口，建立统一、可自定义的主题及页面主体布局。

将配套 `AGENTS.md` 放在新项目根目录，本文件放在 `docs/migration-plan.md`。强制工程规范以根目录 AGENTS.md 为准；本文件描述实施顺序、交付物和验收标准。旧 Vue 项目保持原有规范并作为功能对照。

本计划不授权修改后端、切换生产流量或删除旧项目。实际业务边界以当前源码及正式接口为准。

## 2. 技术路线

| 现有实现 | 目标实现 | 迁移方式 |
| --- | --- | --- |
| Vue 3 + TypeScript + Vite | React + TypeScript + Vite | 重写组件，复用框架无关逻辑 |
| TDesign Vue Next | shadcn/ui | 重建表格、表单、弹窗、抽屉 |
| UnoCSS + 项目样式 | Tailwind CSS | 按语义 Token 和原子类重建 |
| Vue Router + 动态菜单 | TanStack Router | 保留菜单协议与权限，适配路由 |
| Pinia | Zustand | 迁移全局客户端状态 |
| composables 内服务端状态 | TanStack Query | 按业务重新组织缓存和请求 |
| Axios + 会话桥接 | Axios + 新状态适配 | 优先保留请求核心机制 |

迁移前核对目标仓库实际版本，保留适用的 React Hook Form、Zod、CVA 等基础设施。不盲目升级版本，不将模板认证替代现有登录协议。

## 3. 强制实施原则

1. 所有业务界面使用 Tailwind CSS 原子类；禁止业务 CSS/SCSS/Less、CSS Modules、CSS-in-JS、@apply、style 标签和静态内联样式。
2. 唯一全局样式入口仅承担依赖引入、主题变量、Tailwind Token 映射和必要基础规则；完整边界见 AGENTS.md。
3. 保留业务功能、接口契约、认证、权限和数据范围。
4. 不使用演示列表、空页面或不可操作按钮充当迁移完成。
5. 不修改后端、不编造字段和接口。
6. 新旧项目并行保留，逐模块验证；用户确认切换前不替换正式入口。
7. AI 按模块持续实施，每轮更新进度及证据，不等所有页面重写后才测试。
8. **页面标题下方不加描述文字**：`PageHeader` 只承载标题与主操作，不提供 `description` 属性（已从组件移除），任何页面都不得在标题下补一行说明文案。原描述里的口径若确有必要保留，写进本文档或代码注释，不要落到界面上；表格空态、卡片、表单字段的 `description` 不受此约束。细则与工作台日期例外见 `AGENTS.md` 第 4 节。
9. **返回统一走标题左侧箭头**：原实现并存两种写法——「标题左侧 ghost 图标箭头」（报告详情、资料工作区）与「右侧 outline 文字按钮」（项目、会话运营、运行记录、字典项、部门成员、公开资料阅读），后者与「删除」并排抢视觉权重。2026-11-02 起统一为前者：`PageHeader` 新增 `back={{ label, onClick }}` 在 `h1` 前平级渲染箭头 + tooltip，`actions` 只留业务操作；返回动作统一用 `src/hooks/use-go-back.ts` 的 `useGoBack`，有历史走 `history.back()`，直达链接才回落固定列表。视觉与禁用写法见 `AGENTS.md` 第 4 节。

## 4. 阶段 0：功能盘点

读取原项目 AGENTS.md、相关 SKILL.md 和工程配置。盘点实际可达页面、隐藏入口、历史路由及嵌套业务组件，不仅统计侧栏。

范围：
- 路由、后端动态菜单、本地 componentMap 白名单。
- 页面、详情、弹窗、抽屉、复杂业务组件。
- API、类型、上传下载、导入导出。
- 登录、Token 刷新、会话失效、退出及请求重试。
- 页面权限、按钮权限、账号范围和数据范围。
- Pinia、composables、纯函数及现有测试。
- AI SSE、引用跳转、异步任务和轮询。
- 旧路径重定向、通知链接、详情直达。

在本文件第 13 节建立逐页面映射。记录可复用代码、需重写代码、业务歧义和依赖顺序。先形成真实清单，再细化工作量。

验收：每个现有业务入口都有去向或明确的待确认处置，不能无记录地删减。

## 5. 阶段 1：基础工程、认证和布局

建议目录：

```text
src/
  app/                 初始化和 Provider
  routes/              路由与访问控制
  features/            按业务组织页面、组件和 Hooks
  components/
    ui/                shadcn 基础组件
    layout/            侧栏、顶部栏、标签页、内容容器
    shared/            通用业务组件
  api/                 请求层及接口
  stores/              认证、设置、标签页
  hooks/               通用 Hooks
  lib/                 纯工具函数
  types/               公共类型
  styles/              唯一全局主题入口
```

实施：
- 初始化目标项目，清理无关演示、静态业务数据和认证入口。
- 接入现有 Axios、错误结构、Token 刷新、会话桥接和 SSE 认证。
- 核对并保留并发刷新、刷新失败、403 同步与重试边界。
- 接入后端菜单，建立 React 本地组件白名单映射及未知菜单降级。
- 实现页面及按钮权限、数据范围传参。
- 建立侧栏、顶部栏、面包屑、多标签页和统一内容容器。
- 保留历史链接、刷新、前进后退及详情直达。
- 设置中文、日期和错误反馈规范。
- 环境变量只保留 `VITE_APP_API_BASEURL` 与 `VITE_APP_TITLE`；接口地址只写在 `.env` / `.env.production`，源码不硬编码。当前开发与生产均指向线上 `https://lgapi.zblack.cn`（已实测 CORS 放行 `localhost:5173`）。
- 界面不放解释性说明文案（如「仅超级管理员可进入」这类句子），只保留操作本身与必要错误提示。

验收：登录、刷新、退出、过期和无权限行为正确；未知组件不能任意加载；动态菜单与链接可达。生产构建与基础类型检查通过。

## 6. 阶段 2：主题及页面主体自定义

### 6.1 配置范围（已按 2026-10-30 裁决定稿）

| 配置项 | 结论 | 来源 |
| --- | --- | --- |
| 模式 | 亮色、暗色、跟随系统 | 旧版与 shadcn 一致 |
| 品牌主色 | 默认 `#0052d9`；预设 VICP 深蓝 `#0052d9`、科技蓝 `#0b6cc4`、靛青 `#5b50c8`、青色 `#0b8fa8`、生态绿 `#07885d`、紫色 `#7a3fc5`；支持自定义并校验 | 旧版 `config/appearance.ts` |
| 页面背景 | 语义 Token 分层：页面 `--background`（#f5f5f5 级灰）、内容块 `--card`（白）、浮层 `--popover`（白）、控件描边 `--input`、分隔线 `--split`；不提供背景预设或自定义 | 本项目 `theme.css`（AntD 观感 + shadcn 底子） |
| 内容宽度 | 流体撑满，**不提供最大宽度配置** | shadcn 原版 |
| 内容留白 / 密度 | 统一密度 Token（AntD 默认档：表头 52px、行高 55px、单元格 padding 16px、控件 32px），**全局固定、不提供用户档位** | 本项目 `theme.css` `--table-*` / `--control-*` |
| 圆角 | 单一 `--radius: 0.5rem`（派生 4/6/8/12px），**不提供档位** | 本项目 `theme.css` |
| 侧栏 | `variant: inset / floating / sidebar` × `collapsible: offcanvas / icon / none`，独立于主题色 | shadcn `layout-provider.tsx` |
| 顶部栏 | shadcn 原版 sticky，不做固定/滚动切换 | shadcn 原版 |
| 页面标签栏 | 可显示/隐藏；标签列表为**会话内内存态**，刷新后按当前路由重建 | 旧版 `stores/tabs.ts` |

标签交互沿用旧版语义：`affix` 固定页不可关闭、`pinned` 可钉住、右键关闭其他/左侧/右侧、`closeAll` 保留受保护项、`keepAlive` 对应缓存名单、`prune` 在菜单刷新后按有效路由名与路径清理。

### 6.2 Token 和颜色派生

统一定义 primary/foreground、background/foreground、card、popover、muted、accent、border、input、ring、sidebar、success、warning、destructive、info、图表色及尺寸 Token。

主色派生按旧版 `utils/color.ts` 的 `generateBrandColorScale`：由单个 hex 生成 11 级色阶（对应 `--td-brand-color-1..11`），亮暗模式各一套，再映射到 `--primary`、`--primary-foreground`、悬停、选中、弱背景、边框与焦点环。品牌色与成功/警告/错误等业务语义色分离。

禁止业务页面写死品牌颜色。Tailwind 类静态可扫描，连续动态值仅通过白名单 CSS 变量配合固定原子类实现。

### 6.3 状态和持久化

- Zustand 统一管理；持久化键沿用旧版 `vicp-admin-appearance-v1`，带版本号与迁移，无效值回退默认。
- 持久化字段：模式、主色、侧栏 variant/collapsible、标签栏显隐。**不持久化标签列表**。
- 首屏前应用主题（内联脚本或服务端注入，避免闪烁）；跟随系统实时更新。
- 提供实时预览、取消还原、保存、恢复默认。
- 当前无正式接口时只做本地持久化，不编造账号同步接口。

### 6.4 页面主体

统一标题、主操作、筛选、主体及分页/底部操作。页面标题区只有标题与主操作，标题下方不加描述文字（见第 3 节强制原则 8）。内容区流体撑满，详情支持多栏，复杂表格横向滚动不压列宽。不引入密度切换，行高与间距统一取自 Tailwind 间距 Token。

验收：刷新后设置保持；取消还原正确；无效配置可恢复；表格、图表、弹窗、抽屉和通知同步主题；常用桌面尺寸与窄屏可操作。

## 7. 阶段 3：用户管理样板和公共组件

先完整迁移用户管理，用真实业务建立：
- 搜索、重置、服务端分页、排序和筛选。
- 列显隐、行操作、单选/多选、跨页选择。
- 新增、编辑、详情抽屉和表单校验。
- 删除、恢复、状态切换及危险操作确认。
- 文件上传下载、导入导出及模板下载（以旧版实际能力为准）。
- 加载、空数据、错误、重试和权限禁用反馈。

先复用实际重复需求，避免为未来假设构建复杂通用组件。正确处理缓存失效、翻页、查询条件和 mutation 后数据更新。

验收：字段、操作、校验、权限、异常行为与旧版逐项核对；主题、密度、宽度变化正常。通过后固定公共组件规范。

## 8. 阶段 4：常规业务迁移

根据盘点后的实际依赖推进：
1. 系统管理与组织权限。
2. 企业及客户资料。
3. 项目管理与详情。
4. 产品管理和产品对比。
5. 报告管理及预览下载。
6. 采集、审核与其他常规入口。

每个模块先读取旧页面及依赖，再迁移 API/类型、业务状态、UI、权限、错误和边界，最后真实接口联调。旧页面只是功能对照，允许改进组织和视觉，不能丢失功能。

验收：迁移清单中的每个操作都有验证记录，明确哪些使用真实后端、哪些仅用夹具。页面渲染成功不等于完成。

## 9. 阶段 5：复杂业务迁移

重点：知识库文档与版本、原文及页码定位、识别审核、来源引用、热工计算、候选方案、构造层表格、AI 调试及流式输出、异步任务。

必须保留：
- 原始来源、表头、证据字段、构造标签和 layerIndex。
- 过滤不重排原始层号，空编号不补码，旧来源不猜测。
- 层热阻、产品热阻、整体热阻分清，不擅自改名来源表组。
- 简图说明与热工行分离，无编号引用使用服务端稳定 ID。
- 审核、版本启用、报告生成及访问权限。

SSE 验证正常完成、取消、重试、重复发送、连接中断、页面卸载和会话过期；异步任务验证轮询清理、失败恢复和避免重复操作。

验收：对照真实业务案例核查字段、引用定位、操作与结果。夹具不能替代真实 Backend/OSS 验收。

## 10. 阶段 6：全面回归与切换准备

- 完成页面、接口、操作、角色与数据范围覆盖核对。
- 检查历史入口、深链接、通知链接和浏览器导航。
- 检查导入导出、上传下载、报告和原文预览。
- 检查主题、主色、密度、布局及背景组合。
- 检查重复请求、竞态、监听泄漏、连接和定时器清理。
- 执行类型检查、Lint、必要测试和生产构建。
- 记录依赖风险、未覆盖项和已知限制。
- 准备部署配置、路由回退、环境变量与旧版回退步骤。

只有验收完成后才进入正式切换；不在迁移代码阶段自动切换生产。

## 11. AI 每轮工作流程

1. 选择一个可独立验收的范围，读取该模块旧代码及规则。
2. 列出旧功能、接口、权限和关键边界。
3. 实施迁移，不通过删除功能来消除报错。
4. 运行相关检查和必要业务测试。
5. 检查 Tailwind 强制规则，无业务 CSS 或静态内联样式。
6. 更新映射和验收记录。
7. 报告已完成、证据、待验证、阻碍和下一步。

有明确证据支持的常规实现自主推进；存在业务歧义时记录影响范围，不自行编造规则。无需为每个普通代码修改重复请求确认。

## 12. 首轮交付与完成定义

首轮交付：功能盘点、React 基础工程、登录会话、动态菜单和权限、可自定义外观、用户管理完整样板。

模块完成条件：
- 旧功能映射完整，操作可用，接口真实接通。
- 权限及关键边界验证通过。
- Tailwind 强制规则通过。
- 类型检查、相关测试和构建通过。
- 真实后端尚未验证的内容明确标为待验证，不标记完成。

本文件是实施计划，不代表已经迁移或验收。

## 13. 迁移清单（阶段 0 盘点结果，2026-10-30）

状态使用：未开始 / 盘点中 / 开发中 / 待联调 / 待验收 / 完成 / 阻塞。

### 13.0 盘点结论

盘点对象：`D:\work\lg-vicp\admin-web`（Vue 3 + TDesign + UnoCSS + Pinia）。

| 维度 | 实际规模 | 说明 |
| --- | ---: | --- |
| 视图文件 | 81 个 `views/**/*.vue`，约 20,565 行 | 其中 11 个是 7 行 tab 包装页，实际是共享工作区的分页签 |
| 业务组件 | 146 个 `components/**/*.vue` | `components/business` 109 个，含 6 个大工作区容器 |
| API 模块 | 52 个文件（含测试） | `src/api/modules/*` 按域划分，统一经 `src/api/http/client.ts` |
| composables | 71 个 | 页面逻辑主要载体，框架无关部分可复用 |
| 纯函数工具 | 80 个 `utils/*.ts` | 版本状态、工作流、热工标签、差异比对等业务规则集中在此 |
| Pinia store | 5 个（auth/route/settings/tabs/user） | route store 承载动态菜单投影 |
| 单元测试 | 116 个 `*.test.ts` | 覆盖 rbac、路由投影、组件白名单、工具函数 |
| 静态路由 | 45 条 | `router/routes.ts`，含 9 条隐藏/重定向 |
| 权限码 | `system:*` 八大域 | 按 `list/add/edit/remove/approve/publish` 模式 |

三条关键机制（必须原样保留语义，不能简化）：

1. **三级路由来源**：静态路由 + 后端 `getRouters` 动态投影 + 构建期 `import.meta.glob` 组件白名单。菜单 `component` 只是白名单 key，不可拼路径执行；未命中白名单的菜单被丢弃并记录 `MenuProjectionIssue`。
2. **权限双层**：路由 `meta.permissions` + 按钮级 `hasAnyPermission`；`SUPER_ADMIN` 直通。前端隐藏不替代后端校验。
3. **外观 Token**：`stores/settings.ts` 单点管理 `AppearanceSettings`，驱动 TDesign 色阶与系统品牌色。

**路由唯一依据（已确认）**：新项目路由以 `D:\work\lg-vicp\backend\src\db\menu-seed-tree.ts` 的后端菜单种子为准，**不沿用旧 B 端前端的 `router/routes.ts`**。下文「新路径」列全部按后端 `routePath` 填写。

已确认的四项配置裁决：

| 项 | 裁决 | 依据 |
| --- | --- | --- |
| 品牌主色 | 按旧版：默认 `#0052d9`，6 个预设 | `admin-web/src/config/appearance.ts` + `utils/color.ts` 11 级色阶派生 |
| 标签页持久化 | 按旧版：**标签列表为会话内内存态，不持久化** | `admin-web/src/stores/tabs.ts` 无 `useStorage`/persist，刷新后按当前路由重建 |
| 布局模式、圆角、内容宽度 | 布局按 shadcn：`variant: inset/floating/sidebar` × `collapsible: offcanvas/icon/none`；单一 `--radius: 0.5rem`；内容流体撑满 | `shadcn-admin/src/context/layout-provider.tsx` + `src/styles/theme.css` |
| 路由 | 按后端种子 | 本文档 13.0.1 |

外观配置的持久化仍保留（旧版 `vicp-admin-appearance-v1` 带版本迁移）；**持久化的是「标签栏是否显示」这个开关，不是标签列表本身**。

### 13.0.1 权威路由表（来源：`backend/src/db/menu-seed-tree.ts`）

种子规则：按 `routePath` upsert，`menuId` 不变；`component` 缺省为 `${routePath 去掉首斜杠}/index`；`visible` 缺省 `true`；`sortOrder` 决定同级顺序；`/system` 目录自带权限码 `platform.manage`。

菜单树（`[目录]` 无页面，`[隐藏]` 为 `visible=false`，路由保留、不进侧栏）：

```text
/                                    工作台（前端静态首页，不入库）
/project                             项目管理（MENU，component=projects/index，权限 project.create）
└─ /thermal/calc-records  [隐藏]      计算记录
/products                            产品中心 [目录]
├─ /products/manage                  产品管理
├─ /thermal/calc                     热工计算
├─ /products/compare                 产品对比
├─ /products/catalog [隐藏目录]       产品参数（兼容）
│  ├─ /products/series  /products/specs  /products/parameters  /products/attachments
├─ /products/materials [隐藏目录]     材料与参数
│  ├─ /masterdata/materials  /masterdata/parameter-versions
├─ /products/construction [隐藏目录]  构造体系
│  ├─ /construction/systems  /construction/schemes
├─ /products/thermal [隐藏目录]       热工数据
│  ├─ /thermal/sets  /thermal/calc-rules
├─ /products/nodes [隐藏目录]
│  └─ /nodes/drawings
└─ /products/comparison [隐藏目录]
   └─ /comparison/versions
/knowledge                           知识中心 [目录]
├─ /knowledge/documents              知识资料
├─ /knowledge/standards [目录]        标准规范
│  ├─ /standard/documents  /standard/indicators  /standard/replacements
│  ├─ /standard/sources
│  └─ /thermal/standard-limits       标准限值（挂知识点下，路径前缀保留）
├─ /knowledge/public-library         公开知识（兼容）
├─ /knowledge/categories             资料分类
├─ /knowledge/crawlers  [隐藏]
└─ /knowledge/quality [目录]          质量与调试
   ├─ /knowledge/search-test  /knowledge/parsing-jobs
   ├─ /knowledge/search-test/evaluations
   └─ /knowledge/debug
/collection                          采集管理 [目录]
└─ /collection/site                  网站采集
/library                             公开文库 [目录]
├─ /library/documents  /library/categories
/reports                             报告管理 [目录]
├─ /reports/center                   报告列表
├─ /reports/settings                 报告设置
├─ /reports/templates  [隐藏]
└─ /review-center/queue [隐藏]        审核队列
/ai-config                           AI 配置 [目录]
├─ /ai-config/providers  /ai-config/models  /ai-config/quick-prompts
├─ /ai-config/advanced  /ai-config/runs  /ai-config/business-prompts
├─ /ai-config/filters
├─ /ai-config/scenes  [隐藏]
└─ /ai-config/prompts [隐藏]
/ai-ops                              AI 运营 [目录]
├─ /ai-ops/conversations  /ai-ops/feedbacks  /ai-ops/debug
/system                              系统管理 [目录，platform.manage]
├─ /system/user  /system/role  /system/menu  /system/dept  /system/post  /system/dict
├─ /system/enterprise [目录]          企业信息
│  ├─ /content/profile               企业简介
│  └─ /content/certificates          企业资质
├─ /monitor/audit  [隐藏]
└─ /system/advanced [目录]            高级设置
   └─ /monitor/online  /monitor/job  /monitor/cache  [均隐藏]
/ai                                  AI 对话 [隐藏，component=ai/index]
```

逐页对照（62 条菜单叶子：39 条可见、23 条隐藏）：

| 路由（新） | 菜单名（后端） | component | 权限码 | 侧栏 |
| --- | --- | --- | --- | --- |
| `/project` | 项目管理 | `projects/index` | `project.create` | 可见 |
| `/thermal/calc-records` | 计算记录 | 默认 | `system:thermal:list` | 隐藏 |
| `/products/manage` | 产品管理 | 默认 | `system:md:product:list` | 可见 |
| `/thermal/calc` | 热工计算 | 默认 | `system:thermal:list` | 可见 |
| `/products/compare` | 产品对比 | 默认 | `system:md:product:list` | 可见 |
| `/products/series` | 产品系列 | 默认 | `system:md:product:list` | 隐藏 |
| `/products/specs` | 产品规格 | 默认 | `system:md:product:list` | 隐藏 |
| `/products/parameters` | 产品参数 | 默认 | `system:md:product:list` | 隐藏 |
| `/products/attachments` | 产品附件 | 默认 | `system:md:product:list` | 隐藏 |
| `/masterdata/materials` | 保温材料库 | 默认 | `system:md:material:list` | 隐藏 |
| `/masterdata/parameter-versions` | 材料性能参数 | 默认 | `system:md:material:list` | 隐藏 |
| `/construction/systems` | 保温系统 | 默认 | `system:construction:list` | 隐藏 |
| `/construction/schemes` | 构造方案 | 默认 | `system:construction:list` | 隐藏 |
| `/thermal/sets` | 图集热工参考表 | 默认 | `system:thermal:list` | 隐藏 |
| `/thermal/calc-rules` | 计算规则 | 默认 | `system:thermal:list` | 隐藏 |
| `/nodes/drawings` | 节点大样图 | 默认 | `system:node:list` | 隐藏 |
| `/comparison/versions` | 对比规则 | 默认 | `system:comparison:list` | 隐藏 |
| `/knowledge/documents` | 知识资料 | 默认 | `system:knowledge:doc:list` | 可见 |
| `/standard/documents` | 标准文件 | 默认 | `system:standard:list` | 可见 |
| `/standard/indicators` | 节能指标 | 默认 | `system:standard:list` | 可见 |
| `/standard/replacements` | 新旧标准替代 | 默认 | `system:standard:list` | 可见 |
| `/standard/sources` | 标准采集源 | 默认 | `system:standard:list` | 可见 |
| `/thermal/standard-limits` | 标准限值 | 默认 | `system:thermal:list` | 可见 |
| `/knowledge/public-library` | 公开知识（兼容） | 默认 | `system:knowledge:doc:list` | 可见 |
| `/knowledge/categories` | 资料分类 | 默认 | `system:knowledge:category:list` | 可见 |
| `/knowledge/crawlers` | 资料采集源 | 默认 | `system:knowledge:crawler:list` | 隐藏 |
| `/knowledge/search-test` | AI 问答测试 | 默认 | `system:knowledge:search:answer` | 可见 |
| `/knowledge/parsing-jobs` | 解析异常 | 默认 | `system:knowledge:doc:parse` | 可见 |
| `/knowledge/search-test/evaluations` | 检索效果 | `knowledge/search-test/evaluations` | `system:knowledge:eval:list` | 可见 |
| `/knowledge/debug` | 高级调试 | 默认 | `system:knowledge:debug` | 可见 |
| `/collection/site` | 网站采集 | 默认 | `system:collection:list` | 可见 |
| `/library/documents` | 文库资料 | 默认 | `system:library:list` | 可见 |
| `/library/categories` | 文库分类 | 默认 | `system:library:list` | 可见 |
| `/reports/center` | 报告列表 | `reports/center/index` | `system:report:generate` | 可见 |
| `/reports/settings` | 报告设置 | 默认 | `system:report:settings` | 可见 |
| `/reports/templates` | 报告模板 | 默认 | `system:report:template:list` | 隐藏 |
| `/review-center/queue` | 审核队列 | 默认 | `system:review:list` | 隐藏 |
| `/ai-config/providers` | 服务商管理 | 默认 | `system:ai:provider:list` | 可见 |
| `/ai-config/models` | 模型管理 | 默认 | `system:ai:model:list` | 可见 |
| `/ai-config/quick-prompts` | 快捷提问 | 默认 | `system:ai:quick-prompt:list` | 可见 |
| `/ai-config/advanced` | Agent设置 | 默认 | `system:ai:model:edit` | 可见 |
| `/ai-config/runs` | AI运行记录 | 默认 | `system:ai:conversation:list` | 可见 |
| `/ai-config/business-prompts` | 业务提示词 | 默认 | `system:ai:prompt:list` | 可见 |
| `/ai-config/scenes` | 场景配置 | 默认 | `system:ai:scene:list` | 隐藏 |
| `/ai-config/prompts` | 提示词管理 | 默认 | `system:ai:prompt:list` | 隐藏 |
| `/ai-config/filters` | 关键词过滤 | 默认 | `system:ai:filter:list` | 可见 |
| `/ai-ops/conversations` | 会话运营 | 默认 | `system:ai:conversation:list` | 可见 |
| `/ai-ops/usage` | 用量统计 | 默认 | `system:ai:conversation:list` | 可见 |
| `/ai-ops/feedbacks` | 反馈分析 | 默认 | `system:ai:feedback:list` | 可见 |
| `/ai-ops/debug` | 运营调试 | 默认 | `system:ai:debug:use` | 可见 |
| `/system/user` | 用户管理 | 默认 | `system:user:list` | 可见 |
| `/system/role` | 角色管理 | 默认 | `system:role:list` | 可见 |
| `/system/menu` | 菜单管理 | 默认 | `system:menu:list` | 可见 |
| `/system/dept` | 部门管理 | 默认 | `system:dept:list` | 可见 |
| `/system/post` | 岗位管理 | 默认 | `system:post:list` | 可见 |
| `/system/dict` | 字典管理 | 默认 | `system:dict:list` | 可见 |
| `/content/profile` | 企业简介 | 默认 | `system:md:enterprise:list` | 可见 |
| `/content/certificates` | 企业资质 | 默认 | `system:md:enterprise:list` | 可见 |
| `/monitor/audit` | 操作日志 | 默认 | `monitor:audit:list` | 隐藏 |
| `/monitor/online` | 在线用户 | 默认 | `monitor:online:list` | 隐藏 |
| `/monitor/job` | 定时任务 | 默认 | `monitor:job:list` | 隐藏 |
| `/monitor/cache` | 缓存监控 | 默认 | `monitor:cache:list` | 隐藏 |
| `/ai` | AI 对话 | `ai/index`（别名→`ai-ops/debug/index`） | `ai.chat` | 隐藏 |

前端自有的路由（**不在种子里**，靠静态路由或隐藏路由承载，不进侧栏）：

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/` | 工作台 | 种子注释明确「静态首页，不入库」；侧栏入口由 `src/lib/local-menus.ts` 在本地补一条，排在所有后端分组之前 |
| `/sign-in` | 登录 | 无菜单；`/login` 重定向至此 |
| `/403`、404 兜底 | 错误页 | 无菜单 |
| `/project/:id` | 项目详情 | 父菜单 `/project` 派生 |
| `/products/detail` | 产品详情 | 列表跳转，旧版 `noTab` |
| `/knowledge/documents/:id` | 知识文档详情 | 版本/分块/审核核心页 |
| `/ai-config/runs/:id` | 运行详情 | — |
| `/ai-ops/conversations/:id` | 会话运营详情 | — |
| `/reports/:id` | 报告详情 | 静态段优先于动态段，不冲突 `/reports/center` |
| `/reports/list` | 报告列表的历史深链接（与 `/reports/center` 同一页） | 种子无此菜单，见 13.11 遗留 1 |
| `/reports/template-reports` | 模板报告（按项目） | 菜单「报告列表」已改为平铺全部报告，此页降为隐藏路由 |
| `/system/dept/:id/members` | 部门成员 | — |
| `/system/dict/:id/items` | 字典项 | — |
| `/knowledge/aliases` | 别名词典 | 种子无此菜单，见 13.11 遗留 2 |
| `/knowledge/search-logs` | 检索日志 | 种子无此菜单，见 13.11 遗留 2 |
| `/thermal/candidates` | 候选方案试算 | 种子无此菜单，见 13.11 遗留 3 |

### 13.1 基础设施与跨框架复用资产

| 资产 | 旧位置 | 新位置 | 迁移方式 | 阶段 | 状态 | 待办/风险 |
| --- | --- | --- | --- | --- | --- | --- |
| 请求客户端 | `api/http/client.ts` | `src/api/http/client.ts` | 直接移植 | 1 | 开发中 | 已完成四段行为移植（B_ADMIN 头 / 401 单飞刷新 / 403 权限同步 / 结构校验）；尚未与真实后端联调 |
| 预签名上传 | `api/http/presigned.ts` | 同路径 | 直接移植 | 1 | 未开始 | OSS 直传三段式不可改成后端中转 |
| SSE 封装 | `api/ai-sse.ts` | 同路径 | 直接移植 | 5 | 未开始 | `fetch + AbortController`，禁止换 Axios |
| 会话桥接 | `utils/cookies.ts` + `sessionBridge` | `src/lib/auth-session.ts` | 重写适配 | 1 | 开发中 | 存储层完成（键 `vicp_admin_auth_session`、结构校验、过期清空、可注入存储）；Zustand auth store 与 `configureHttpSession` 绑定未做 |
| RBAC | `permissions/rbac.ts` | `src/lib/rbac.ts` | 直接移植 | 1 | 完成 | 6 个用例覆盖精确匹配、超管直通、空要求、any/all |
| 菜单投影 | `router/dynamic-routes.ts` | `src/lib/menu-projection.ts` | 重写为纯函数 | 1 | 开发中 | 已按后端种子实现：可见性由后端 `visible` 决定、空目录剪枝、旧链接重定向、组件 key 规范化与别名；21 个用例通过。路由适配层（TanStack）未接 |
| 菜单图标 | `components/ui/menu-icons.ts` + `assets/menu-icons` | `src/components/layout/menu-icons.ts` | 重写 | 1 | 完成 | 统一用 lucide-react（已内置依赖，与 shadcn 同一线条风格），不另引图标库、不自绘 SVG；解析顺序 `lucide:Name` → 存量 `tdesign:stem`/裸名别名 → 路由路径映射 → 兜底 Folder/Circle；16 个用例覆盖 |
| 组件白名单 | `router/component-map.ts` | `src/lib/component-map.ts` | 重写 | 1 | 开发中 | key 规范化与 `ai/index` 别名已在投影层实现；显式 registry（key → 组件）待页面创建后建立 |
| 工作流动作 | `composables/useWorkflowActions.ts` | `src/features/shared/use-workflow-actions.ts` | 重写 | 4 | 未开始 | 六端点 submit/approve/reject/publish/disable/new-version |
| 版本状态映射 | `utils/professional-status.ts` | `src/lib/professional-status.ts` | 直接移植 | 4 | 未开始 | DRAFT/APPROVED/PUBLISHED/DISABLED 与 `md_review_status` 不同 |
| 颜色派生 | `utils/color.ts` | `src/lib/color.ts` | 直接移植 | 2 | 未开始 | 主色派生 hover/active/弱背景/边框/焦点 |
| 表单/CRUD 基座 | `useCrudList/useCrudDrawer/useCrudActions/useCrudExport` | `src/features/shared/*` | 重写为 Query + RHF | 3 | 未开始 | 缓存失效、跨页选择、mutation 后刷新 |
| 通用反馈 | `useAppFeedback/useAppConfirm` | `src/components/shared/*` | 用 sonner + AlertDialog 替代 | 1 | 未开始 | 中文文案与错误归一化规则保留 |
| 主题设置 | `stores/settings.ts` | `src/stores/appearance-store.ts` | 重写 | 2 | 未开始 | 见 13.11 已裁决：主色 `#0052d9`、圆角 `--radius: 0.5rem`、内容流体撑满 |

### 13.2 认证、布局与工作台

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 登录 | `/login` | `/sign-in` | `auth.ts`；`getInfo`、`captchaImage`、`login`、`logout` | 1 | 待验收 | 已接线上环境 `https://lgapi.zblack.cn`：验证码拉取、登录提交、业务错误提示（如「验证码错误或已过期」）、失败后自动刷新验证码均实测通过；尚未用真实账号完成登录成功态 |
| 403 | `/403` | `/403` | 无 | 1 | 未开始 | 带 `from` 查询回显来源；动态页权限不足已跳此页 |
| 404 | `/:pathMatch(.*)*` | 路由未匹配 + 动态页未登记兜底 | 无 | 1 | 开发中 | 动态菜单路径未命中或组件未登记时返回 404 |
| 主框架 | `layouts/AdminLayout.vue` + `AdminContent.vue` | `src/components/layout/*` | 无 | 1 | 开发中 | 侧栏已改为后端菜单驱动（含三级嵌套、未迁移项置灰）；面包屑、多标签页、顶部栏联动未做 |
| 工作台 | `/` | `/` | `workbench.ts`；`/platform/workbench/overview`、`/platform/workbench/insights` | 4 | 待联调 | 已迁移：问候语 + 日期 + 刷新；四指标（AI 对话/Token/项目/报告，null 分区不渲染）；AI 使用趋势（双线）、知识检索热度（Top 8 + 零结果占比）、热工计算分布（环形 + 合规率）；最近动态时间轴（相对时间、可点项才可跳）；侧栏入口走本地菜单 |

### 13.3 系统管理与组织权限（阶段 3 样板区）

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 用户管理 | `/system/user` | `/system/user` | `users.ts`；`system:user:list/add/edit/remove/export/reset-password/role/dept` | 3 | 待联调 | 已迁移：部门树 + 关键词/状态/访问端筛选、服务端分页、详情抽屉、编辑、启停、恢复、重置密码、角色分配、导入、导出；行内操作 3 个 + 更多。页顶统计卡：新增用户、累计用户（不含已删除）、登录人数（成功登录去重）、登录次数，以及按日趋势。没有页面埋点，不做访问深度、停留时长和地区分布 |
| 角色管理 | `/system/role` | `/system/role` | `roles.ts`；`system:role:add/edit/remove/data-scope` | 3 | 待联调 | 已迁移：列表 + 客户端分页、新建/编辑、数据范围、权限树分配、启停、删除；角色用户抽屉尚未做 |
| 菜单管理 | `/system/menu` | `/system/menu` | `system-org.ts`（平台菜单表）+ `menus.ts`（运行时）；`system:menu:add/edit/remove` | 3 | 待联调 | 已迁移：树表 + 关键词过滤 + 全部展开/收起、新增菜单/子级/同级、编辑、启停、删除；类型切换按目录/菜单/按钮裁剪字段；组件只能选已登记白名单；外链只允许 HTTP(S)；图标用统一 lucide 目录选择；保存后重新拉取运行时菜单刷新侧栏 |
| 部门管理 | `/system/dept` | `/system/dept` | `system-org.ts`；`system:dept:list/add/edit/remove` | 3 | 待联调 | 已迁移：树表 + 关键词过滤 + 全部展开/收起 + 新增（仅基础字段）/编辑（含负责人、电话、邮箱）/启停/删除；行内「子级」快捷新增（预置上级并自动展开该行）；删除冲突由后端拒绝，父级选项排除自身子树 |
| 部门成员 | `/system/dept/:id/members` | 同路径 | `system-org.ts` + `users.ts`；`system:user:list`、`system:user:dept` | 3 | 待联调 | 已迁移：静态隐藏路由（`_authenticated/system/dept/$id/members`），部门名走 `?name=`；成员全量拉取后前端筛选分页；添加只搜 `NORMAL_USER`，已在部门中的账号按钮置灰 |
| 岗位管理 | `/system/post` | `/system/post` | `system-org.ts`；`system:post:add/edit/remove` | 3 | 待联调 | 已迁移：后端只支持 page/pageSize，无关键词与状态参数，故不设筛选区；新增/编辑/启停/删除与部门页同规范 |
| 字典管理 | `/system/dict` | `/system/dict` | `system-org.ts`；`system:dict:add/edit/remove` | 3 | 待联调 | 已迁移：全量请求 + 前端筛选分页；新增/编辑（编码创建后不可改）/启停/删除 |
| 字典项 | `/system/dict/:id/items` | 同路径 | `system-org.ts`；`system:dict:item:add`、`system:dict:edit/remove` | 3 | 待联调 | 已迁移：静态隐藏路由（`_authenticated/system/dict/$id/items`），字典名走 `?name=`；全量拉取后前端筛选分页；元数据仅接受 JSON 对象，清空时提交空对象 |
| 企业信息 | `/system/enterprise`（目录）→ 页面在 `/content/profile`、`/content/certificates` | 同左 | `company.ts`；`system:md:enterprise:list/edit/add/remove` | 4 | 待联调 | 已迁移（夹具验证）：`/system/enterprise` 只作目录；企业简介（名称/简称/Logo 直传/官网/简介 + 展示预览）与企业资质（列表 + 新增编辑弹窗 + 预览 + 删除 + 有效期状态）拆成两个叶子页。旧前端「`/content/*` → `/system/enterprise`」的重定向必须反转 |

### 13.4 AI 配置与 AI 运营（阶段 5）

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 服务商 | `/ai-config/providers` | 同路径 | `ai.ts`；`system:ai:provider:list/add/edit/remove/test` | 5 | 待联调 | 已迁移（夹具验证）：关键词/状态筛选、新增编辑（API Key 留空保留原值，列表恒为 `apiKeyMasked`）、启停、删除、连通性测试（展示耗时/返回内容）。**无**批量操作 |
| 模型配置 | `/ai-config/models` | 同路径 | `ai.ts`；`system:ai:model:list/add/edit/remove/test` | 5 | 待联调 | 已迁移（夹具验证）：服务商/推理强度/视觉/默认/状态列，新增编辑、启停、删除、准入检测（5 项 checks 逐条展示） |
| 场景绑定 | `/ai-config/scenes` | 同路径 | `ai.ts`；`system:ai:scene:list/edit` | 5 | 待联调 | 已迁移（夹具验证）：固定场景无增删，编辑弹窗维护主/推理/兜底模型、提示词模板、能力开关、temperature 与 maxOutputTokens |
| 业务提示词 | `/ai-config/business-prompts` | 同路径 | `ai.ts`；`system:ai:prompt:list/add/edit/publish/remove` | 5 | 待联调 | 已迁移（夹具验证）：左侧业务提示词清单 + 右侧正文编辑，保存与「恢复默认」（二次确认） |
| 快捷提问 | `/ai-config/quick-prompts` | 同路径 | `ai.ts`；`system:ai:quick-prompt:create/update/delete` | 5 | 待联调 | 已迁移（夹具验证）：关键词/位置/状态筛选、服务端分页、新增编辑（含 C 端预览）、启停、删除 |
| 高级设置 | `/ai-config/advanced` | 同路径 | `ai.ts`；`system:ai:model:edit` + `system:ai:debug:use` | 5 | 待联调 | 已迁移（夹具验证）：模型高级项、Agent 能力开关与「去调试台」入口；旧侧栏名 `Agent设置` 已覆盖为「高级设置」 |
| 内容安全 | `/ai-config/filters` | 同路径 | `ai.ts`；`system:ai:filter:add/edit/remove` | 5 | 待联调 | 已迁移（夹具验证）：关键词/匹配方式/生效场景/命中提示 CRUD + 启停；旧版侧栏隐藏前缀，入口保留但不在侧栏 |
| AI 运行记录 | `/ai-config/runs` | 同路径 | `ai.ts`；`system:ai:conversation:list` | 5 | 待联调 | 已迁移（夹具验证）：服务端分页 + 场景/客户端筛选，行内跳运行详情 |
| 运行详情 | `/ai-config/runs/:id` | 同路径 | `ai.ts`；`system:ai:conversation:detail` | 5 | 待联调 | 已迁移：静态隐藏路由 `_authenticated/ai-config/runs/$id`；消息、检索命中、工具调用与 Agent Run 摘要 |
| AI 基础指令 | `/ai-config/prompts` | 同路径 | `ai.ts`；`system:ai:prompt:list` | 5 | 待联调 | 已迁移核心能力（夹具验证）：模板清单 + 工作区、新建草稿、编辑草稿、发布指定版本、停用、回滚、版本列表与逐行 diff；侧栏隐藏。旧页 1334 行中的非核心面板未迁移 |
| 会话运营 | `/ai-ops/conversations` | 同路径 | `ai.ts`；`system:ai:conversation:list` | 5 | 待联调 | 已迁移（夹具验证）：关键词/场景/客户端/状态筛选 + 服务端分页；缺 `modelId/timeRange/hasNegativeFeedback` 筛选（GAP-026） |
| 用量统计 | `/ai-ops/usage` | 同路径 | `ai-usage.ts`；`system:ai:conversation:list` | 5 | 待联调 | 平台 Token 用量：回答次数、输入/输出 Token、按日柱状图、场景占比、按模型、近期明细（可进会话详情）。口径仅主回答链路，`reasoning_tokens` 不重复计入。无费用、缓存命中和余额字段，页面不展示 |
| 会话运营详情 | `/ai-ops/conversations/:id` | 同路径 | `ai.ts`；`system:ai:conversation:detail` | 5 | 待联调 | 已迁移：静态隐藏路由；消息时间线（USER/ASSISTANT/TOOL，含 token/耗时/错误码）、检索命中、工具调用、反馈、关联报告与审计摘要 |
| 反馈分析 | `/ai-ops/feedbacks` | 同路径 | `ai.ts`；`system:ai:feedback:list/handle` | 5 | 待联调 | 已迁移（夹具验证）：LIKE/DISLIKE 与场景筛选、服务端分页、详情弹窗、处理备注（≤1000 字）；无「处理中」中间态 |
| AI 调试台 | `/ai-ops/debug` | 同路径 | `ai.ts` + `ai-sse.ts`；`system:ai:debug:use` | 5 | 待联调 | 已迁移（夹具验证）：场景/模型/提示词版本/推理模式配置，1–30 条上下文消息，SSE 流式输出（done/stopped/error 三终止），停止时先本地 abort 再通知后端，离开页面 abort；请求详情面板含 requestId/首字延迟/usage/事件日志 |

### 13.5 项目中心与报告中心

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 项目管理 | `/projects` | `/project` | `projects.ts`；`project.create` | 4 | 未开始 | 后端种子为 `/project`（MENU，非目录）；`/projects` 与 `/projects/:id` 全部重定向到新路径 |
| 项目详情 | `/projects/:id` | `/project/:id` | `projects.ts`；`project.create` | 4 | 未开始 | 隐藏路由；与列表同权限码，防「列表进不去详情能进」 |
| 报告列表 | `/reports`（旧 Vue） | `/reports/center` | `reports.ts`；`system:report:generate` | 4 | 待联调 | 已迁移（夹具验证）：**默认平铺平台内全部报告**（不再要求先选项目），关键词 / 项目下拉（默认「全部项目」，来自 `/platform/projects` 前 200 条 + 预选项目回填）/ 状态筛选 + 服务端分页；报告标题链详情、来源项目或 AI 对话可跳转、删除（确认）；从项目详情带 `?projectId=` 进入时预选该项目。**静态路由占位**：`/reports/$id` 会把 `/reports/center` 当报告编号，故 center/settings/templates 三页显式承载并复用 `assertMenuRouteAccess`；实体错配已于 13.11 遗留 1 结案（菜单「报告列表」按平台报告列表实现） |
| 模板报告（按项目） | `/reports/center`（旧 Vue） | `/reports/template-reports` | `report-center.ts`；`system:report:generate/review` | 4 | 待联调 | 已迁移（夹具验证）：项目检索 + 项目下拉（未选项目不请求）、状态筛选、服务端分页、「生成报告」（项目 + 报告类型 + 数据基准日 → 生成队列）、提交审核、通过、驳回（必填原因）。已降为前端隐藏路由（菜单「报告列表」改为平铺全部报告），入口为报告列表右上「模板报告」；`/reports/list` 保留为同一列表页的历史深链接 |
| 报告详情 | `/reports/:id` | 同路径 | `reports.ts`；`system:report:generate` + `system:report:review` | 4 | 待联调 | 已迁移（夹具验证）：报告信息、结构化内容（简单键值 + 嵌套折叠）、来源快照、文件版本（HTML 走 iframe 弹窗预览、可下载、可按格式直接发起分享）、分享记录（整份报告 / 指定文件两种范围，新建 / 复制 / 禁用）、生成日志；动作含提交审核、审核通过、驳回、发布、重试、删除；`QUEUED/GENERATING` 每 10s 轮询 |
| 报告设置 | `/reports/settings` | 同路径 | `reports.ts`；`system:report:settings` | 4 | 待联调 | 已迁移（夹具验证）：默认报告类型、封面标题、企业 Logo（只读，跳企业信息）、三项内容开关、页眉页脚、免责声明、默认导出格式；右侧实时「版式示意」。无该权限码时只读 |
| 报告模板 | `/reports/templates` | `/reports/templates` | `report-center.ts`；`system:report:template:list/add/edit/remove/publish/approve` | 4 | 待联调 | 已迁移（夹具验证）：模板清单（章节启用统计）、新增/编辑草稿（章节键锁定、DATA/TEXT、文案正文、证据来源/等级）、结构校验结果、提交审核、通过（含审核意见）、驳回（必填原因）、发布、停用、创建新版本、删除；隐藏菜单，入口从报告设置进入 |

### 13.6 知识中心与公开文库（阶段 5）

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 文档资料 | `/knowledge/documents` | 同路径 | `knowledge.ts`；`system:knowledge:doc:list/add/edit/remove` | 5 | 未开始 | 证据等级/用途/状态筛选 |
| 文档详情 | `/knowledge/documents/:id` | 同路径 | `knowledge.ts`；`system:knowledge:doc:list` | 5 | 待联调 | 已迁移（夹具验证，未过真实 Backend/OSS）：概览（进度环 + 五步流程 + 识别质量 + 发布问答）、原文页图墙 + 页面详情工作台（页图缩放/识别文本/页码标题编辑/重新识别/去核对/删除/上下页）、核对识别工作台（页码栏可折叠、原图、可拖拽加宽的信息面板、一键识别、批量确认两档 + 失败/跳过明细、确认并下一页、识别诊断、信息面板末尾的「关联正式数据」——按构造编号 / 厚度 / 规格类型把识别结果人工映射到已发布构造方案与产品规格，不选即退回自动匹配）。**未迁移**：页面上传与 ZIP 导入、页面排序、分块干预（编辑/标无效/拆分/合并）、热工参考集同步（本地未移植 thermal-set 接口）、审核时间线 |
| 分类管理 | `/knowledge/categories` | 同路径 | `knowledge.ts`；`system:knowledge:category:add/edit/remove` | 5 | 未开始 | 扁平树 parentId + 启停 |
| 别名词典 | `/knowledge/aliases` | `/knowledge/aliases`（前端隐藏路由） | `knowledge.ts`；`system:knowledge:alias:add/edit/remove` | 5 | 未开始 | 术语/别名/类型/作用域；**种子未收录此菜单**，见 13.11 遗留 2 |
| 资料采集源 | `/knowledge/crawlers` | `/knowledge/crawlers` | `knowledge.ts`；`system:knowledge:crawler:add/edit/remove/run` | 5 | 未开始 | 后端 `visible=false`，路由保留、不进侧栏 |
| 检索日志 | `/knowledge/search-logs` | `/knowledge/search-logs`（前端隐藏路由） | `knowledge.ts`；`system:knowledge:search-log:list` | 5 | 未开始 | 只读：归一化词/匹配模式/最高命中；**种子未收录，且「质量与调试」下无此叶**，见 13.11 遗留 2 |
| 检索测试 | `/knowledge/search-test` | `/knowledge/search-test` | `knowledge.ts` + `ai-sse.ts`；`system:knowledge:search:answer` | 5 | 未开始 | 可解释排序（命中原因/权重/高亮/页码）+ SSE 回答 + 引用跳转分块；注意种子把「检索效果」拆成独立路由 `/knowledge/search-test/evaluations`，旧版是内嵌视图，需改为可独立进入 |
| 解析任务 | `/knowledge/parsing-jobs` | `/knowledge/parsing-jobs` | `knowledge.ts`；`system:knowledge:doc:parse` | 5 | 未开始 | 种子菜单名为「解析异常」 |
| 知识库检查 | `/knowledge/debug` | `/knowledge/debug` | `knowledge.ts`；`system:knowledge:debug` | 5 | 未开始 | 种子菜单名为「高级调试」；29 行壳页，日常校正已迁至文档详情 |
| 公开知识（兼容） | `/knowledge/public-library` | 同路径 | `knowledge.ts`；`system:knowledge:doc:list` | 5 | 未开始 | **只读，非独立文库**；`knowledge_documents` 中 visibility=PUBLIC + PUBLISHED |
| 公开文库 | `/library/documents` | 同路径 | `public-library.ts`；`system:library:list/add/edit/remove/publish` | 4 | 待联调 | 已迁移（夹具验证）：关键词 + 状态 + 分类页签筛选、服务端分页、上架/下架/删除/预览（Word 转下载）、新增编辑弹窗（PDF/DOCX 直传 + 封面 + 简介/地区/年份/排序 + 保存并上架）。独立实体 `public_library_documents`；**不得与「公开知识」合并**；上传走后端 `/library/upload-intents` 语义的 `PUBLIC_LIBRARY` purpose |
| 文库分类 | `/library/categories` | 同路径 | `public-library.ts`；`system:library:add/edit/remove` | 4 | 待联调 | 已迁移（夹具验证）：列表 + 新增/编辑 + 启停（确认后执行）+ 删除（有资料时后端拒绝并回显文案） |

### 13.7 专业知识主数据（阶段 4/5）

多页共用工作区容器，新项目按 tab 拆分还是保留单容器需在实现时定，但**页面入口与权限码必须逐一对齐**。

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 产品管理 | `/products/manage` | 同路径 | `catalog-products.ts`；`system:md:product:list/add/edit/remove/publish/approve` | 4 | 待联调 | 已迁移：关键词 + 状态筛选、服务端分页、9 列（名称/类型/规格/λ/α/可选厚度/关联资料/状态/更新时间）、新增/编辑（厚度标签增删、关联知识资料多选、启停）、删除；发布与审批按钮本页未提供（旧版也没有） |
| 产品对比 | `/products/compare` | 同路径 | `catalog-products.ts`；`system:md:product:list` | 4 | 待联调 | 已迁移：甲方产品单选 + 对比产品多选（上限 9）、AI 说明开关、对比矩阵（过滤 score/rank/weight 等评分维度）、资料说明、来源依据、热工数据表 + 技术数据 JSON；缺失值统一「暂无可靠资料」 |
| 产品详情 | `/products/detail` | 同路径 | `catalog-products.ts` | 4 | 未开始 | 隐藏路由，`noTab`；27 行包装 `ProductDetailWorkspace` |
| 产品系列 | `/products/series` | 同路径 | `catalog-products.ts`；`system:md:product:*` | 4 | 未开始 | `ProductCatalogWorkspace` tab |
| 产品规格 | `/products/specs` | 同路径 | 同上 | 4 | 未开始 | 同上 |
| 产品参数 | `/products/parameters` | 同路径 | 同上 | 4 | 未开始 | 同上 |
| 产品附件 | `/products/attachments` | 同路径 | 同上 | 4 | 未开始 | 非版本化实体 |
| 材料库 | `/masterdata/materials` | 同路径 | `masterdata.ts`；`system:md:material:*` | 4 | 未开始 | `MaterialParameterWorkspace` tab |
| 材料参数版本 | `/masterdata/parameter-versions` | 同路径 | 同上 | 4 | 未开始 | 数值参数 + 工作流 |
| 保温系统 | `/construction/systems` | 同路径 | `construction.ts`；`system:construction:*` | 4 | 未开始 | `ConstructionWorkspace` tab；系统发布后方案才能挂载 |
| 构造方案 | `/construction/schemes` | 同路径 | 同上 | 4 | 未开始 | 层/产品子表编辑未交付，保持边界 |
| 热工计算 | `/thermal/calc` | 同路径 | `thermal.ts` + `construction.ts` + `masterdata.ts`（只读已发布数据）；`system:thermal:list` | 5 | 待联调 | 已迁移：三种口径（查表取值 / 整体计算 / 逐层计算）、构造方案 + 兼容规格 + 厚度（按口径切换芯材/产品厚度并校验区间）、构造层预览、结果卡（双 R / K / 限值 / ΣR / 厚度口径）、冻结快照层表（R 按步骤 key 取序）、图集命中行、计算过程、依据来源、参考值对账；前端不重算 R/K |
| 图集参考表 | `/thermal/sets` | 同路径 | `thermal.ts`；`system:thermal:list/add/edit/remove/publish/approve` | 5 | 未开始 | `ThermalWorkspace` tab；`layerIndex` 不得重排 |
| 计算规则 | `/thermal/calc-rules` | 同路径 | 同上 | 5 | 未开始 | 公式版本 + 参数码 |
| 标准限值 | `/thermal/standard-limits` | 同路径 | 同上 | 5 | 未开始 | 地区标准限值 |
| 计算记录 | `/thermal/calc-records` | 同路径 | 同上 | 5 | 未开始 | 只读 + 数据快照 |
| 候选方案试算 | `/thermal/candidates` | 同路径 | 同上 | 5 | 未开始 | 静态路由存在但侧栏隐藏 |
| 对比版本 | `/comparison/versions` | 同路径 | `comparison.ts`；`system:comparison:*` | 5 | 未开始 | 结构校验 + 工作流；材料/维度/规则子表未交付 |
| 采集来源 | `/standard/sources` | 同路径 | `standard.ts`；`system:standard:run` | 4 | 未开始 | `StandardWorkspace` tab |
| 标准文档 | `/standard/documents` | 同路径 | `standard.ts`；`system:standard:*` | 4 | 未开始 | 列表返回纯数组，前端本地分页 |
| 指标管理 | `/standard/indicators` | 同路径 | 同上 | 4 | 未开始 | 只读列表 |
| 替代关系 | `/standard/replacements` | 同路径 | 同上 | 4 | 未开始 | 确认/驳回 |
| 节点图纸 | `/nodes/drawings` | 同路径 | `nodes.ts`；`system:node:*` | 4 | 未开始 | 442 行；节点链接编辑未交付 |

### 13.8 采集管理与审核中心（阶段 4）

| 页面 | 旧路径 | 新路径 | API 模块 / 权限 | 阶段 | 状态 | 待办/依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| 采集管理 | `/collection`（页面） | `/collection`（目录）→ `/collection/site` | `collection.ts`；`system:collection:list/*` | 4 | 未开始 | 后端把 `/collection` 定为目录、页面只有 `/collection/site`；旧 `/collection` 与其 `?tab=manual|auto|dashboard` 深链接重定向到 `/collection/site` 并保留 query |
| 网站采集 | `/collection/site` | `/collection/site` | `collection.ts`；`system:collection:list`、`auto:create/update`、`manual:create`、`record:list` | 4 | 进行中（仅前端） | 改为**单页采集结果流**：筛选（采集时间区间/数据源/关键词）→ 运行状态区 → 采集记录卡片 → 详情抽屉；「数据源与技能配置」弹窗承载 name/sourceUrl/skills/备注/频率/启用。原 5 tab（网站采集/手动下载/自动源/看板/技能）本次不做，旧 `?tab=` 深链接重定向到本页后忽略参数。**接口缺口**见下 |
| 审核中心 | `/review-center/queue` | `/review-center/queue` | `review-center.ts`；`system:review:list/approve` | 4 | 未开始 | 16 类实体统一队列；隐藏菜单，从工作台待办进入 |

**网站采集接口（2026-11-02 后端已补齐，迁移 `0057_purple_nicolaos.sql`）**：

| 能力 | 接口 | 说明 |
| --- | --- | --- |
| 采集频率 | `collection_sources.frequency` + `POST/PUT /site/tasks` 字段 | `MANUAL/DAILY/WEEKLY`，默认仅手动；`nextRunAt` 由 `lastRunAt + 间隔` 推导返回 |
| 定时调度 | worker `scan_site_tasks`（每 10 分钟） | 到点且无进行中任务才入队 `site_run`；与旧文档采集 24h 扫描互不影响 |
| 一键采集 | `POST /site/tasks/run-enabled` | 返回 `{ queued[], skipped[{taskId,name,reason}] }`，停用/进行中/非创建人逐条跳过 |
| 记录审核 | `POST /site/records/:id/review`、`POST /site/records/batch-review` | `{ status: REVIEWED\|REJECTED }`，最多 200 条；权限 `system:collection:record:review` |
| 记录删除 | `DELETE /site/records/:id`、`POST /site/records/batch-delete` | 只删记录，不动数据源与运行历史；权限 `system:collection:record:remove` |
| 记录字段 | `GET /site/records` | DTO 补 `keywords`（过滤词 + 标注词）与 `taskName` |

**仍缺**：`DELETE /site/tasks/:id`（删除数据源），目前只能用启用开关停采。

**权限种子已更新**：`system:collection:record:review`、`system:collection:record:remove`（`collection-permissions.ts` + `menu-seed-tree.ts`），部署后需重新 seed 并给角色授权。

本次明确不做（后端无字段，不伪造）：地区（省/市）与数据源「所属地区」、类别、信息类型、报名截止、`visibility` 与 `aiQueryEnabled` 的设置界面。

**接口字段坑（已实测线上 `lgapi.zblack.cn`）**：`POST /site/tasks` 的 `remark` 是 `optional` 而非 `nullable`，传 `null` 直接 400「请求参数格式不正确」；`PUT /site/tasks/:id` 允许 `null`（用于清空备注）。前端新建时空备注**省略该字段**，更新时传 `null`。

**采集器能力（2026-11-02 已实现，配合安徽公共资源交易网）**：

| 能力 | 说明 |
| --- | --- |
| 列表分页 | skill 声明 `分页：<地址含 {page}>` + `页数：<1-50>`；crawler 按模板展开第 2..N 页，深度与起始页相同（其链接才是详情页）。列表页**不占** `maxPages` 配额 |
| 标题 | 抽取顺序改为 `og:title → h1 → 页面内标题(#title / .article-title) → <title>`，政务站点不会再全部存成站点名 |
| 发布时间 | 新增「公告时间：/发布时间：」邻近文本解析，补 meta/`<time>`/ld+json 缺失的场景 |
| 正文范围 | skill 声明 `正文：#id` 或 `.class`，只取该容器（按同名标签配对，支持嵌套），摘要不再混入导航 |
| 标注词 | skill 声明 `标注：土地位置、土地用途`：不参与入库判断，命中才写进记录标签；解决「有的详情页有、有的没有」的字段词 |
| 抓取范围（生效） | 声明了 `抓取：<片段>` 后**只跟范围内的链接**，不再顺站内导航乱爬（施工信息、主体库等既采不到内容，还会因 502/登录墙把运行拖成「部分成功」）。范围为 0 命中时运行消息会提示检查抓取范围 |
| 5xx 重试 | `502/503/504/429/408` 退避重试 2 次（上游瞬时抖动，政务站点高峰期常见）；`4xx` 不重试 |
| 失败口径 | 跨站跳转（多为政务 SSO 登录墙）、非 HTML 内容算「跳过」而不算失败，不写 `FAILED` 记录；整站都要登录时运行状态为 `FAILED` 并提示「需要登录后访问」，避免误报已完成 |
| AI 摘要 | 数据源开关 `aiSummaryEnabled`（默认关闭）：开启后每条记录用模型生成摘要，并按关键词抽出「关键词命中信息」（`{keyword,value}`）；结果写进 `summary` 与 `rawDataJson.aiSummary`，详情接口另返 `aiSummary`。单次采集最多 20 条（`COLLECTION_AI_SUMMARY_PER_RUN`），单条 20s 超时；模型未配置/调用失败自动回退截断摘要，不影响入库 |

实测 `https://ggzy.ah.gov.cn/kyqcr/list`（2 页列表 + 3 条详情）：发现 32 个链接、入库 3 条，标题为公告标题、发布时间正确、摘要从公告正文开始。

### 13.9 旧版从未实现的页面（不得凭空补功能）
以下在旧项目 `page-map.md` 中有目标规划，但**无视图、无路由、无接口**，新项目同样不实现，标阻塞而非「迁移」。

| 页面 | 旧路径 | 状态 | 结论 |
| --- | --- | --- | --- |
| 个人中心 | `/account/profile` | 阻塞 | 无资料修改与改密接口（GAP-006）；仅保留下拉里的权限摘要与退出 |
| 文件列表 / 文件处理详情 | `/files/*` | 阻塞 | 旧版未建页；`files.ts` 上传能力服务于知识库与报告 |
| 分享中心 | `/shares/*` | 阻塞 | 无列表接口（GAP-003）；分享创建散落在报告/项目动作中 |
| 系统监控 4 页 | `/monitor/audit`、`/monitor/online`、`/monitor/job`、`/monitor/cache` | 阻塞 | **后端种子已定义路由与权限码**（`monitor:*`），但旧前端无任何视图。`audit-logs.ts` 有接口可支撑操作日志；在线用户/定时任务/缓存无前端 API 模块。新项目保留 4 条隐藏路由，页面标「待补」，不伪造 |
| 公式规则库 / 方案库 / 节点图库 | `/knowledge/*` | 阻塞 | 无表无路由（GAP-018/019/020） |

### 13.10 历史兼容与重定向清单（必须在阶段 1 落地）

路由来源改为后端种子后，旧前端 `LEGACY_PATH_REDIRECTS` 的方向大面积反转，**不能照抄**。新项目需要实现的重定向：

| 旧链接 | 新目标 | 原因 |
| --- | --- | --- |
| `/projects`、`/projects/:id` | `/project`、`/project/:id` | 后端菜单 routePath 为 `/project` |
| `/reports` | `/reports/center` | 后端把 `/reports` 定为目录，菜单「报告列表」落在 `/reports/center` |
| `/system/enterprise` | `/content/profile` | 后端把 `/system/enterprise` 定为目录，页面是 `/content/*` |
| `/collection` | `/collection/site` | 后端把 `/collection` 定为目录，页面只有 `/collection/site` |
| `/collection/{manual,dashboard,skills,sources,tasks,records}` | `/collection/site?tab=<对应值>` | 种子删除这些菜单，页面深链接保留 |
| `/login` | `/sign-in` | shadcn 模板登录路径 |
| `/ai-config/prompt` | `/ai-config/business-prompts` | 种子 `LEGACY_MENU_ROUTE_PATHS` 已统一 |

后端 seed 侧同时声明了三张清理表，前端组件别名必须与之对齐：

- `DEPRECATED_MENU_ROUTE_PATHS`（9 条）：`/content`、`/masterdata`、`/construction`、`/thermal`、`/comparison`、`/standard`、`/nodes`、`/monitor`、`/review-center` 作为**一级目录**被删除，但它们的叶子路径全部保留（如 `/thermal/calc` 仍有效，父级改为 `/products`）。
- `LEGACY_MENU_ROUTE_PATHS`（11 条）：`/collection/{manual,dashboard,skills,sources,tasks,records}`、`/system/ai`、`/monitor/ai`、`/ai-config/prompt`、`/report/index`、`/projects` 在 seed 时删除。
- `HIDDEN_MENU_ROUTE_PATHS`（22 条）：隐藏但保留路由，见 13.0.1 表中「隐藏」行。

组件 key 别名（后端 `component` 值 → 本地白名单 key）：`ai/index`→`ai-ops/debug/index`、`projects/index`→`projects/index`（`/project` 的显式 component）。旧前端里 `system/admins/index`、`project/index`、`collection/*/index` 等别名**随种子删除已失效**，新项目不再保留。

> 旧前端的 `ORDINARY_HIDDEN_SIDEBAR_PATH_PREFIXES`（22 条前端隐藏前缀）与 `SIDEBAR_TITLE_OVERRIDES`（4 条改名）**不再迁移**：隐藏改由后端 `visible` 控制，避免前端硬编码掩盖菜单配置问题（AGENTS.md 第 5 节明确禁止）。菜单展示名以后端 `name` 为准。

### 13.11 裁决记录与遗留待确认

#### 已裁决（用户确认，2026-10-30）

| 项 | 结论 |
| --- | --- |
| 品牌主色 | 按旧版：默认 `#0052d9`，预设 科技蓝 `#0b6cc4`、靛青 `#5b50c8`、青色 `#0b8fa8`、生态绿 `#07885d`、紫色 `#7a3fc5`；派生规则沿用 `utils/color.ts` |
| 标签页持久化 | 按旧版：标签列表**不持久化**，会话内内存态；持久化的只有「标签栏是否显示」这个开关 |
| 布局模式 / 圆角 / 内容宽度 | 布局按 shadcn：`variant: inset/floating/sidebar`、`collapsible: offcanvas/icon/none`；单一 `--radius: 0.5rem`；内容流体撑满；密度为全局固定 Token，不提供用户档位与最大宽度配置 |
| 路由 | 按后端 `menu-seed-tree.ts`，见 13.0.1 |

#### 遗留待确认（不自行决定）

| # | 事项 | 事实 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| 1 | 报告列表实体错配（已结案） | 种子「报告列表」= `/reports/center`，component `reports/center/index` 在旧前端是**模板报告**页；平台报告列表（旧 `/reports`）无菜单 | 运营点「报告列表」看到的可能是模板报告 | 已按产品口径在**前端**定调：`/reports/center`（菜单「报告列表」）改为平铺全部报告 + 项目筛选；模板报告下沉到隐藏路由 `/reports/template-reports`。若后端后续把菜单改成 `/reports/list`，只需调整 `menu-redirects` 与路由注释 |
| 2 | 两个页面无菜单 | `/knowledge/aliases`（249 行）、`/knowledge/search-logs`（151 行）页面存在，种子均未收录 | 两页不可达 | 保留前端隐藏路由，请后端补菜单或确认下线 |
| 3 | 候选方案试算无菜单 | `/thermal/candidates` 静态路由存在，种子未收录 | 入口缺失 | 保留前端隐藏路由，等待后端补菜单 |
| 4 | 系统监控 4 页 | 种子有 `/monitor/{audit,online,job,cache}` 与权限码，旧前端无视图 | 4 条路由指向不存在的页 | 阶段 4 只做操作日志（有 API），其余 3 页需后端提供接口后再排期 |
| 5 | 企业信息路由反转 | 页面从 `/system/enterprise` 变为 `/content/profile`、`/content/certificates` | 旧收藏与通知链接失效 | 已列入 13.10 重定向；需确认 `/system/enterprise` 作为目录是否与旧链接冲突 |
| 6 | `Agent设置` 命名 | 后端菜单名为 `Agent设置`，旧前端覆盖为「高级设置」 | 前端不再改名后，界面出现 `Agent设置` | 建议保留后端名称；如运营要求改名，应由后端改 `name` |
| 7 | `/thermal/standard-limits` 挂载位置 | 种子把它挂在 知识中心/标准规范，路径前缀却是 `/thermal` | 面包屑与路径不一致 | 路径不变（保深链接），面包屑按菜单树渲染，不按路径推导 |

## 14. 验收记录模板

每轮追加：日期、模块、提交或文件范围、旧功能对照、实际执行命令及结果、真实接口验证、夹具验证、样式检查、未验证项、阻碍、下一步。

### 2026-10-30 · 阶段 1（第一批）：基础层

**范围**
- 新增 `src/types/{menu,api,auth,error,user}.ts`
- 新增 `src/lib/{rbac,menu-projection,menu-redirects,auth-session,env}.ts`
- 新增 `src/api/http/client.ts`、`src/api/modules/{auth,menus}.ts`
- 新增测试 `src/lib/{rbac,menu-projection,auth-session}.test.ts`
- 依赖修正：`@tanstack/react-table` `^9.3.1` → `^8.21.3`；`typescript` `~7.0.2` → `~5.9.3`
- 修复 `src/components/ui/calendar.tsx` 的 `table` → `month_grid`（react-day-picker v10 改名）
- 修复模板遗留测试断言 `tasks-mutate-drawer.test.tsx`（`toHaveTextContent` 不接受 RegExp）

**旧功能对照**
- `permissions/rbac.ts`：四个导出函数语义一致，超管直通、空要求通过。
- `router/dynamic-routes.ts`：保留按钮权限收集、隐藏菜单注册路由但不进侧栏、路径/路由名去重、外链校验、旧链接重定向、组件 key 规范化与 `ai/index` 别名。按裁决**移除**前端隐藏前缀表、标题覆盖表、目录置底规则（改由后端 `sortOrder` 与 `visible` 决定）。
- `api/http/client.ts`：四段行为逐条对齐（B_ADMIN 头、401 单飞刷新、刷新失败清场、403 权限同步重放）。
- `utils/auth.ts`：存储键、结构校验、过期清空一致；额外把存储改为可注入，便于无浏览器环境测试。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error（修正依赖前为 101 error，全部来自模板 v9/v8 混用） |
| `npx eslint .` | 通过，0 problem（修正 TS 版本前 eslint 无法启动） |
| `npx vitest run --browser.enabled=false src/lib/{rbac,menu-projection,auth-session}.test.ts` | 3 文件 / 35 用例全部通过 |
| `npx vite build` | 成功 |

**真实接口验证**：无。后端未启动，`/api/v1/auth/b/getRouters` 与 `getInfo` 未联调，请求层仅做静态移植。

**夹具验证**：菜单投影 21 例（按钮、隐藏、空目录剪枝、白名单、坏配置静默、重定向、静态路由复用、重复路径/名、外链、排序、权限入 meta、面包屑、首可导航路径、叶子扁平化）；RBAC 6 例；会话存储 8 例。

**样式检查**：本轮未产生业务页面与样式文件，无 CSS/内联样式新增。`calendar.tsx` 仅改类名键，未新增静态样式。

**未验证项**
1. 浏览器模式全量测试未执行：Playwright Chromium 下载被阻断（16 分钟仅建空目录），`npx playwright install chromium` 无法完成。既有 `src/**/*.test.tsx` 的浏览器用例因此未跑。
2. 菜单投影未与真实 `getRouters` 响应对拍，字段缺省情形（如 `visible`/`children` 缺失）未覆盖。
3. 请求层未做拦截器单测（需要 mock axios 适配器）。

**阻碍**：Playwright 浏览器二进制不可获取，浏览器测试链路暂时不可用。

**下一步**：TanStack 路由适配层（投影结果 → `_authenticated` 子路由 + 侧栏数据），并把 `configureHttpSession` 接到 Zustand auth store。

### 2026-10-30 · 阶段 1（第二批）：认证链路、菜单驱动侧栏、动态页出口

**范围**
- 新增 `src/stores/{auth-store,menu-store}.ts`（改写 auth-store，删除模板假登录与其测试）
- 新增 `src/lib/{route-resolution,component-registry}.tsx`、`src/components/layout/{sidebar-menus,menu-icons}.ts(x)`
- 新增 `src/features/menu-page/index.tsx`、`src/routes/_authenticated/$.tsx`
- 改写 `src/routes/_authenticated/route.tsx`（登录态 + 权限 + 菜单加载守卫）
- 改写登录页表单为真实登录（账号/密码/图形验证码 + redirect 回跳）
- 侧栏 `app-sidebar` / `nav-group` / `command-menu` 改为后端菜单驱动，支持三级嵌套与「未迁移置灰」
- 清理：删除 `src/routes/clerk/**`、`src/components/layout/data/sidebar-data.ts`、`team-switcher.tsx`、`clerk-logo.tsx`，移除 `@clerk/react` 依赖

**关键行为**
- 守卫顺序固定：`hasSession` → `loadUserInfo`（权限/角色）→ `loadMenus`；任一失败即清场回 `/sign-in` 并带 `redirect`。
- 请求层 401 刷新失败 → `auth.reset()`；`getRouters` 的 403 不触发权限同步重放。
- 动态页只渲染白名单已登记的 key；未登记路径 404，不会渲染空白页。
- 侧栏项按 `componentKey` 是否登记决定可点击性，避免迁移期点进 404；搜索面板同样只列已登记叶子。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint .` | 0 problem |
| `npx vitest run --browser.enabled=false`（5 个文件） | 48 用例通过 |
| `npx vite build` | 成功 |

**真实接口验证**：无。`/api/v1/auth/b/login`、`/getInfo`、`/getRouters` 均未联调，登录与菜单链路处于「代码完成、待联调」。

**夹具验证**：路由解析 7 例（路径规范化、精确匹配、前缀不误命中、权限判定、旧链接）、侧栏映射 6 例（三级嵌套、置灰、外链、空目录丢弃）。

**已知限制**
1. 组件白名单当前为空 → 侧栏所有叶子置灰、动态页全部 404。这是迁移期的真实状态，不是缺陷；登记一个页面即可点亮。
2. 浏览器模式测试仍不可用（Playwright Chromium 取不到），`cookies.test.ts` 等依赖 DOM 的既有用例未执行。
3. 面包屑、多标签页、顶部栏搜索联动尚未接菜单数据。

**下一步**：阶段 3 用户管理样板（同时点亮第一条动态路由），或先补面包屑与标签页。



### 2026-10-30 · 阶段 1（第三批）：线上环境、登录页重做、文案规范

**接口切换**
- 新增 `.env`、`.env.production`，`VITE_APP_API_BASEURL=https://lgapi.zblack.cn`；`.env.example` 同步为线上地址并去掉 Clerk 项。
- 源码无任何接口地址硬编码，构建产物中的地址来自环境变量。
- 实测：`GET /api/v1/auth/b/captchaImage` 返回 200 且 `captchaEnabled=true`；CORS 预检放行 `http://localhost:5173`（含 `x-client-type` 请求头）。

**登录页重做**
- `AuthLayout` 改为左右分栏：大屏左侧品牌墙（主色底 + 品牌标记 + 产品名），右侧纯表单；小屏只留表单与轻量品牌头。
- 品牌标记重绘为三段错位叠层（`src/assets/logo.tsx`），使用 `currentColor`，替换模板的 shadcn 占位图标。
- 品牌主色落到 Token：`:root --primary` 改为 `#0052d9` 对应的 `oklch(0.492 0.218 261.4)`，深色模式提亮为 `oklch(0.66 0.17 258)`；`--ring` 同步。全站按钮、选中态随之统一。

**文案规范落地**
- 删除登录页说明句与卡片描述，登录页只保留「登录」标题与表单。
- 侧栏品牌头去掉副标题，只留标记 + 产品名。
- 5 个错误页改为统一 `ErrorShell`（状态码 + 中文标题 + 操作），去掉英文解释段落。
- 删除模板演示认证页 `sign-up` / `forgot-password` / `otp` / `sign-in-2` 及其 feature 目录。

**真实接口验证（本轮首次跑通）**
| 场景 | 结果 |
| --- | --- |
| 打开 `/sign-in` | 验证码从线上拉取并渲染（SVG） |
| 提交错误账号 + 错误验证码 | `POST /api/v1/auth/b/login` 返回业务错误，前端 toast 显示「验证码错误或已过期」 |
| 登录失败后 | 自动重新拉取验证码，表单保留账号、清空验证码 |
| 登录成功态 | **未验证**（无可用测试账号） |

**命令与结果**：`tsc -b` 0 error；`eslint .` 0 problem；5 个测试文件 48 用例通过；`vite build` 成功。

**未验证项**：登录成功后的 `getInfo` / `getRouters` 链路、深色模式下的登录页观感、移动端真机。

**下一步**：阶段 3 用户管理样板（点亮第一条动态路由），随后补面包屑与多标签页。

### 2026-10-30 · 阶段 3 第一块：用户管理样板 + 全局顶栏

**全局布局**
- 新增 `src/components/layout/top-bar.tsx` 并在 `AuthenticatedLayout` 统一渲染：固定顶栏含侧栏开关、搜索、主题、外观设置、账号菜单。
- 页面不再各自渲染 `<Header>`；工作台页已移除重复顶栏，其余演示页路由未在菜单中暴露，后续删除。
- `ProfileDropdown` 改为读登录用户（姓名首字头像、角色 + 手机号），移除静态头像与演示菜单；`NavUser` 去掉破图头像。
- `ConfirmDialog` 默认取消文案改为「取消」；搜索框占位改为「搜索」。

**表格操作展示规则（全局约定）**
- 行操作默认以文字按钮直出，`MAX_INLINE_ACTIONS = 6`，仅超出上限时才收进「更多」下拉。
- 依据权限动态裁剪：客户端用户不显示编辑/重置密码/分配角色；已删除行只留查看与恢复。
- 该规则后续所有列表页沿用，不再一律用省略号。

**用户管理（`system/user/index`，白名单首个登记项）**
- 列表：关键词、部门、状态、访问端筛选 + 服务端分页；访问端筛选映射后端 `role` 参数。
- 行操作：查看、编辑、禁用/启用、重置密码、分配角色、删除/恢复，全部走二次确认。
- 新建/编辑：新建强制 `SUPER_ADMIN`，编辑仅改资料与状态，账号与密码不在此维护。
- 导入：CSV 文件上传，展示成功/失败行明细，并提供模板下载；导出走后端 `text/csv`。
- 依赖接口：`/platform/users`、`/users/:id`、`/users/:id/{status,restore,reset-password,roles}`、`/users/import`、`/users/export`、`/departments/tree`、`/roles`。

**验证**
- `tsc -b` 0 error；`eslint .` 0 error（1 条 TanStack Table 的 React Compiler 提示）；`vite build` 成功。
- 用本机 Edge + 接口拦截渲染真实页面截图，确认顶栏固定、筛选区、六个文字操作按钮均正常。

**未验证**：真实账号登录后的数据加载；导入/导出与真实后端联调；岗位分配与部门分配尚未提供入口。

**下一步**：角色管理页（同样登记白名单并复用操作展示规则），随后补面包屑与多标签页。

### 2026-10-30 · 用户管理视觉调整（反馈落地）

**三处调整**
1. 部门筛选改为左右布局：左侧固定宽度部门树（`lg` 及以上），右侧搜索 + 表格 + 分页；窄屏回退为部门下拉。树按层级缩进（Tailwind 固定档位，不用内联样式），当前节点以 `bg-primary/10` 高亮，点击即筛选并回到第 1 页。
2. 全局 Toast 改为顶部居中：`Toaster position='top-center' offset={88}`，偏移量用于避开 64px 固定顶栏。
3. 详情抽屉重做：头部为头像首字 + 姓名 + 账号 + 状态徽标，正文按「基本信息 / 访问权限 / 角色与岗位 / 备注」分区，基本信息用两列纵向 label-value，去掉整排分隔线与右对齐。头部加 `pe-12` 避免关闭按钮压住状态徽标。

**验证**
- `tsc -b` 0 error；`eslint .` 0 error；`vite build` 成功。
- 用接口拦截渲染真实页面截图确认：左树右表、树高亮、详情分区、toast 位于顶栏下方且文字完整。

**过程记录**：预览脚本里路由注册顺序导致 `/users/:id` 被 `/users**` 抢先匹配，出现 500 与空 toast，均为夹具问题，非应用缺陷。

### 2026-10-30 · 角色管理页（白名单第二项）

**实现**
- `system/role/index` 登记进组件白名单，与用户管理复用同一套列表规范。
- 列表：关键词（名称/编码/描述）、状态筛选；角色接口不分页，筛选与分页在前端完成。
- 列：角色名称、角色编码、数据范围、状态、描述、更新时间、操作（编辑 / 停用启用 / 删除，全部文字直出）。
- 新建 / 编辑：名称、编码（创建后只读）、数据范围（6 档枚举）、描述、启用开关；删除与启停均二次确认。
- 新增 `lib/system-role.ts`（数据范围字典 + 筛选纯函数）、`api/modules/system-org.ts` 的 create/update/status/delete。

**顺手修复**
- `MenuPage` 的懒加载 fallback 从 `null` 改为「加载中」提示：首次访问某页面时动态分块未就绪会出现整片空白，现在有明确反馈。

**未做**：权限分配（需权限资源树 + code→id 映射）、角色成员列表、自定义数据范围的部门选择。

**验证**：`tsc -b` 0 error；`eslint .` 0 error / 3 warning（均为 TanStack Table 提示）；`vite build` 通过；接口拦截截图确认列表与操作按钮渲染正常。

### 2026-10-30 · 角色权限分配

**实现**
- `lib/permission-tree.ts`：菜单树（分组 + 页面访问码）+ 权限资源（码→id、可读名称）合成为权限树。分组 key `menu:<id>` 只用于展开，叶子 key `code:<code>` 可提交；未挂载到菜单的资源进「其他权限」分组。
- `stores/menu-store.ts` 保留后端原始 `routers`，投影结果已剥离 `permissionCode` 与按钮节点，权限树需要原始结构。
- 弹窗 `role-permission-dialog`：搜索过滤、展开折叠、父级半选、全选/清空、已选计数；提交时把权限码映射为 id 调 `PUT /roles/:id/permissions`。
- 角色操作列新增「权限」入口（现为 权限 / 编辑 / 停用启用 / 删除，四个文字按钮直出）。

**验证**
- 接口拦截截图：分配 3 条权限的角色回显为「系统管理 3/5」「用户管理 1/3」「角色管理 2/2」，父级半选状态正确。
- `tsc -b` 0 error；`eslint .` 0 error / 5 warning（TanStack Table）；`vite build` 通过。

**未做**：角色成员列表、自定义数据范围的部门勾选。

**下一步**：部门管理（左树右表，与用户管理同构），随后岗位管理。

### 2026-11-01 · 阶段 3 第二块：部门管理、部门成员、岗位管理

**范围（文件）**
- `src/types/system-org.ts`：新增部门创建/更新、部门成员、岗位契约。
- `src/api/modules/system-org.ts`：新增 `/departments`（增改、启停、删除）、`/departments/:id/members`（列表、添加、移除）、`/posts`（列表、增改、启停、删除）。
- `src/lib/system-org.ts`：新增 `filterDepartmentTree`、`flattenDepartmentTree`、`flattenVisibleDepartmentTree`、`findDepartmentTreeNode`、`collectDepartmentSubtreeIds`、`collectDepartmentParentIds`、`toNullableText`；`flattenDepartmentOptions` 增加排除子树参数。
- `src/lib/system-org.test.ts`：11 个用例。
- `src/hooks/use-permissions.ts`：按钮级权限判定（超管直通）。
- `src/features/system/dept/index.tsx` + `components/dept-form-dialog.tsx`。
- `src/features/system/dept/members.tsx` + `dept-members-route.tsx` + `components/dept-member-add-dialog.tsx`。
- `src/features/system/post/index.tsx` + `components/post-form-dialog.tsx`。
- `src/routes/_authenticated/system/dept/$id/members.tsx`：静态隐藏详情路由。
- `src/lib/component-registry.tsx`：登记 `system/dept/index`、`system/post/index`。

**旧功能对照**
- 部门列表：树形层级、关键词搜名称/编码/负责人、全部展开/收起、列（名称/编码/负责人/联系电话/状态/排序）、行操作（成员/编辑/启停/删除）、新增只提交基础层级字段、编辑补负责人电话邮箱、父级排除自身子树、删除冲突由后端拒绝——逐项保留。
- 部门成员：`?name=` 带入部门名、返回部门列表、关键词 + 状态筛选、前端分页、添加成员只搜普通用户且已在部门中的置灰、移除二次确认——逐项保留。
- 岗位：服务端分页、无筛选参数故不设筛选区、编码规则 `^[a-z][a-z0-9_.-]{1,79}$`、新增/编辑/启停/删除——逐项保留。
- 交互差异（有意）：部门树展开改由行首箭头控制（旧版整行点击展开），避免与行内操作冲突。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint src/features/system src/hooks src/lib src/api src/types src/routes` | 0 error / 3 warning（均为既有：role-permission-dialog、user/index 的 TanStack Table 提示） |
| `npx vitest run --browser.enabled=false src/lib src/api` | 9/10 文件通过；`src/lib/cookies.test.ts` 2 例失败，该文件依赖 `document.cookie`，node 模式下必然失败（既有已知项）。新增 `system-org.test.ts` 11 例全通过 |
| `npx vite build` | 成功 |

**真实接口验证**：无。`/platform/departments*`、`/platform/posts` 未与真实后端联调，也未用真实账号登录；页面处于「代码完成、待联调」。

**夹具验证**（`_dept-verify.mjs`，接口拦截 + 本机 Edge，1440×900）
- `/system/dept`：折叠 2 行、全部展开 6 行、关键词「后端」命中 3 行（祖先路径 + 命中项），新增弹窗字段正确（新增隐藏负责人/电话/邮箱）。
- `/system/dept/d-1/members?name=总公司`：成员 2 行，添加成员弹窗候选 2 行，已在本部门的「王小明」显示「已在部门中」且不可点。
- `/system/post`：列表 2 行，新增弹窗字段正确，分页条正常。
- 运行期 `pageerror` 为 0。截图：`_shots/dept-expanded.png`、`dept-create-dialog.png`、`dept-members.png`、`dept-member-add.png`、`post-list.png`、`post-dialog.png`。

**样式检查**：无新增业务 CSS/SCSS/CSS Modules/@apply/style 标签；无静态内联样式；缩进用固定 `ps-*` 档位，操作列 sticky 用既有 `shadow-sticky-right`，状态徽标用 `Badge dot` + success/secondary/warning 语义色。

**未验证项**
1. 真实后端分页、权限码、删除冲突与重复添加的实际报错文案。
2. 部门树的部门数量较多时的滚动与展开性能（当前一次拉全量，与旧版一致）。
3. 深色模式与窄屏下的部门成员弹窗布局。

**阻碍**：无。

**下一步**：字典管理 + 字典项（全量请求 + 前端确定性分页，隐藏详情路由），随后菜单管理。

### 2026-11-01 · 阶段 3 收尾：菜单管理、字典管理、字典项 + 菜单图标方案

**图标方案（结论：用第三方 lucide-react，不自绘）**

| 方案 | 判断 |
| --- | --- |
| 自绘 SVG 图标集 | 否决：要维护几十个图标的一致性（线宽、端点、栅格），且违反「不在业务里堆内联 SVG」的方向 |
| 再引一套图标库（TDesign Icons / Ant Design Icons） | 否决：与 shadcn 的 1.5px 线条风格不一致，还多一套包体与打包配置 |
| lucide-react（已装、按需打包） | 采用：线条风格与 shadcn/ui 同源，`size-4` 统一，tree-shaking 后只进实际用到的图标 |

解析顺序（`src/components/layout/menu-icons.ts`）：
1. `lucide:Name` —— 菜单管理新选的值；
2. 存量值 `tdesign:stem` / 裸名（`settings`、`app`…）走别名表；
3. 路由路径映射 —— **后端叶子菜单本来就没有 icon**，靠这张表给每项语义图标；
4. 兜底 `Folder`（目录）/`Circle`（菜单），保证渲染不失败。

后端数据不改：`menu-seed-tree.ts` 只有 6 个目录配了 `tdesign:*`，其余为空，因此第 3 步是「侧栏图标正常显示」的关键。菜单管理里重新选图标会写 `lucide:Name`，新老值可共存。

**范围（文件）**
- `src/components/layout/menu-icons.ts` 重写（stem 别名 25 项 + 52 项可选图标目录 + 约 70 条路由映射）+ `menu-icons.test.ts` 10 例。
- `src/components/layout/sidebar-menus.ts`：解析时把路径一并传入。
- `src/lib/system-menu.ts` + `system-menu.test.ts` 16 例：建树（孤儿/成环不丢节点）、过滤、可见行、上级选项（不出现按钮、排除自身子树）、表单规范化、提交前校验。
- `src/types/system-org.ts`、`src/api/modules/system-org.ts`：补菜单与字典契约/端点（菜单 CRUD、字典 CRUD、字典项 CRUD）。
- `src/features/system/menu/*`：列表 + `components/menu-form-dialog.tsx` + `components/menu-icon-picker.tsx`。
- `src/features/system/dict/*`：列表 + `items.tsx` + `dict-items-route.tsx` + 两个表单弹窗。
- `src/routes/_authenticated/system/dict/$id/items.tsx`：静态隐藏详情路由。
- `src/lib/component-registry.tsx`：登记 `system/menu/index`、`system/dict/index`。

**旧功能对照**
- 菜单管理：树表、关键词搜名称/路径/组件/权限码、全部展开收起、类型（目录/菜单/按钮）、行内新增子级/同级、外链只允许 HTTP(S)、组件只选白名单、可见/状态、排序、删除提示先处理下级——逐项保留；保存后重新拉取运行时菜单（失败给 warning，不假装成功）。
- 字典管理 / 字典项：全量 + 前端确定性分页、编码创建后不可改、元数据仅接受 JSON 对象、删除字典连带字典项提示——逐项保留。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint .` | 1 error / 4 warning；唯一 error 是既有调试残留 `src/__probe-radio.test.tsx` 的 `console.log`，本轮新增代码 0 error |
| `npx vitest run --browser.enabled=false src/lib src/api src/components/layout` | 12/13 文件通过，108 例通过；失败仍是 `cookies.test.ts` 2 例（node 无 `document.cookie`，既有） |
| `npx vite build` | 成功 |

**夹具验证**（`_menu-verify.mjs`，接口拦截 + 本机 Edge，1440×900）
- 侧栏：7/7 菜单项均渲染 SVG 图标（改造前叶子项全是同一个圆点）。
- 菜单管理：展开后 6 行；新增弹窗字段完整；切到「按钮」后图标/路由/组件/可见性自动隐藏、只留权限码；图标选择器 52 项可选。
- 字典管理 2 行 → 字典项页 2 行，元数据 `{"color":"green"}` 正常展示；新增字典项弹窗字段完整。
- 运行期 `pageerror` 为 0。截图：`_shots/menu-list.png`、`menu-dialog.png`、`menu-icon-picker.png`、`dict-list.png`、`dict-items.png`、`dict-item-dialog.png`。

**已知取舍**
1. 菜单表 9 列在 1440 宽下需要横向滚动（表头 sticky、操作列 sticky 右固定），与旧版一致；没有强行压缩列宽。
2. 角色管理的「角色用户」抽屉、用户管理的按钮级权限回填仍未做。
3. 菜单管理里的图标目录是前端静态清单（52 项），不是旧版那套 3000+ TDesign 图标；存量值仍可正常显示，但新建菜单只能从中选。

**未验证项**：菜单/字典接口与真实后端未联调（含删除冲突、权限码校验、菜单保存后 `getRouters` 的实际返回）。

**阻碍**：无。

**下一步**：企业信息（`/content/profile`、`/content/certificates`，阶段 4，需要 `company.ts` 与附件上传）；之后进入阶段 4 项目中心与报告中心。

### 2026-11-01 · 补充：工作台本地路由 + 项目中心（列表/详情）

**一、工作台走本地菜单**

问题：种子注释写明「静态首页，不入库」，所以 `/` 有页面但侧栏没有任何入口；同时该路由之前渲染的是 shadcn 模板 Dashboard（英文标题 + 假指标），属于必须清掉的演示数据。

做法：
- `src/lib/local-menus.ts` 新增 `LOCAL_MENU_GROUP`：一个匿名目录，包一条「工作台」`/`（组件 key `local/workbench`，图标 `home`）。
- `app-sidebar.tsx` 把本地分组拼在后端菜单之前；`nav-group.tsx` 对空标题不再渲染 `SidebarGroupLabel`，所以工作台既置顶又不出现空分组标题。
- 组件白名单登记 `local/workbench → @/features/workbench`，侧栏项因此可点击（未登记会被置灰）。
- 删除模板 `src/features/dashboard/*`（Analytics/Overview/RecentSales 假数据）；`/` 改渲染 `features/workbench`：真实问候语（上午/下午/晚上好 + 日期）+ 账号摘要（登录账号、账号类型、所属部门、数据范围）。
- 指标条、时间轴、AI 趋势/检索热度/热工分布面板依赖 `workbench.ts` 的 overview/insights，尚未迁移，**不补数字**，随阶段 4 接入。

**二、项目中心（把上一条被打断的部分补完）**

- `types/project.ts`、`api/modules/projects.ts`、`lib/project.ts`：平台项目列表/统计/详情/删除、项目会话、项目操作日志、项目 AI 记忆（确认/标记无效）。
- `features/projects/index.tsx`：统计卡（总数/公开/私有/部门，后端不返回 department 时不渲染该卡）、关键词 + 可见范围筛选（空 visibility 不下发，避免 400）、服务端分页、查看/删除（删除按服务端 `canDelete` 优先、回退创建者/超管）。
- `features/projects/detail.tsx` + `components/project-memory-panel.tsx` + 静态隐藏路由 `_authenticated/project/$id`：基本信息、AI 对话、报告入口、AI 记忆、操作记录五个 Tab，每个 Tab 按权限裁剪；报告 Tab 只有在 `/reports/center` 已投影且组件已登记时才出现，避免点了掉 404。
- 组件白名单登记 `projects/index`（种子给 `/project` 的 component 值）。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint .` | 1 error / 4 warning；唯一 error 仍是既有 `src/__probe-radio.test.tsx` 的 `console.log` |
| `npx vitest run --browser.enabled=false src/lib src/api src/components/layout` | 14/15 文件、122 例通过；`cookies.test.ts` 2 例失败（node 无 document.cookie，既有） |
| `npx vite build` | 成功 |

**夹具验证**（`_workbench-verify.mjs`、`_project-verify.mjs`）
- 侧栏首项为「工作台」且在最上方无分组标题，`data-active` 随路由切换（工作台 ↔ 用户管理）；页面标题「下午好，管理员」+ 日期；`body` 中已无 `Dashboard` 字样；账号摘要四项取自 getInfo。
- 项目列表 3 行、统计卡 4 项数值正确；点「查看」进入 `/project/p-1`；Tab 为基本信息/AI 对话/AI 记忆/操作记录（报告因未迁移自动隐藏）；会话 1 行、记忆 2 行、日志 1 行；pageerror 0。

**踩坑（记一笔）**：夹具里只 mock 了部分平台接口时，未覆盖的请求会 401 → 触发真实 refresh → 清会话 → 跳登录页，看起来像「点菜单被踢」。给 `**/api/v1/platform/**` 兜底返回空页即可，属夹具问题不是产品问题。

**未验证项**：项目/工作台均未与真实后端联调；工作台指标面板待阶段 4。

### 2026-11-01 · 工作台完整面板 + 产品中心（产品管理 / 产品对比）

**一、工作台按旧版数据重做**

- `types/workbench.ts`、`api/modules/workbench.ts`：`overview`（指标 + 最近动态 + unavailable）与 `insights`（AI 趋势 / 检索热度 / 热工分布，`days` 默认 30）。
- `lib/workbench.ts`：`buildMetricViews`（分区 null 不渲染、真实 0 如实显示、路由不可达时只展示数据不给点击）、`buildTimeline`（相对时间、审计类带操作人）、`formatCompactNumber`（万/亿）、`formatPercent`、`describeUnavailable`、`greetingOf`、`formatTodayLabel`；17 例单测。
- 组件：`metric-strip`、`ai-trend-panel`（recharts 双线，实线 + 虚线区分，含图例）、`search-heat-panel`（Top 8 条形，宽度走 `w-(--bar)` + CSS 变量）、`thermal-panel`（环形图，品牌单色系切片）、`activity-timeline`、`panel`（面板壳）。
- 页面：问候语 + 日期 + 刷新（overview 与 insights 一起刷）；首屏失败整页错误态，洞察失败单独降级；`unavailable` 非空时在指标下方列出未加载分区。

**二、产品中心**

- `types/catalog-product.ts`、`api/modules/catalog-products.ts`（列表/详情/增改/删除/对比）、`api/modules/knowledge.ts`（只补「关联知识资料」所需的文档列表，其余知识接口属阶段 5）、`lib/catalog-product.ts`、`lib/product-compare.ts`（对比投影：过滤评分/排名/权重维度、缺失值统一「暂无可靠资料」、热工结果按产品投影）+ 10 例单测。
- `components/form/multi-select.tsx`：通用多选（搜索 + 勾选 + 标签回显 + 上限），产品表单与对比页共用。
- 产品管理：9 列表格 + 关键词/状态筛选 + 服务端分页 + 新增/编辑（厚度标签、关联资料多选、启停）+ 删除。
- 产品对比：甲方产品单选、对比产品多选（≤9）、AI 说明开关、对比矩阵、资料说明、AI 说明（含免责声明）、来源依据、热工数据表 + 技术数据 JSON。
- 组件白名单登记 `products/manage/index`、`products/compare/index`。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint .` | 1 error / 4 warning；唯一 error 仍是既有 `src/__probe-radio.test.tsx` 的 `console.log` |
| `npx vitest run --browser.enabled=false src/lib src/api src/components/layout` | 16/17 文件、149 例通过；`cookies.test.ts` 2 例失败（node 无 document.cookie，既有） |
| `npx vite build` | 成功 |

**夹具验证**（`_workbench-verify.mjs`、`_products-verify.mjs`）
- 工作台：4 张指标卡（1,286 / 146.9万 / 16 / 40）、3 个面板 + 时间轴、2 个图表 SVG、时间轴点击进 `/project/p-1`、刷新可用，pageerror 0。
- 产品管理：列表 3 行数据完整；新增弹窗可加厚度标签（120 mm）、关联知识资料勾选回显；规格分类下拉未选时显示「未指定」。
- 产品对比：选择甲方 + 对比产品后矩阵 3 行、缺失值显示「暂无可靠资料」、评分维度「性价比分数」被过滤、资料说明与来源依据正常。
- 修复：表单弹窗内容超过视口时加 `max-h-[calc(100svh-4rem)] overflow-y-auto`，页脚按钮不再被裁。

**踩坑**
1. Base UI Select 的 `items` 必须包含当前 value 对应的项，否则触发器直接显示原始值（`none`）；空值要用哨兵值，不能用空字符串。
2. React Compiler 规则 `react-hooks/set-state-in-effect`：弹窗里「打开后统一重置本地 state」会报错，改为把表单主体抽成子组件并 `key={product?.id ?? 'new'}`，用初始化函数代替 effect。
3. 夹具顺序又踩一次：`**/platform/products**` 会盖住 `/platform/products/compare`，泛匹配要先注册。

**未做**：`/thermal/calc`（旧版 838 行，构造层/热阻口径，属阶段 5）、产品详情与 `产品参数（兼容）` 下的系列/规格/参数/附件（种子 `visible:false`，不在侧栏）。

**未验证项**：工作台、产品管理、产品对比均未与真实后端联调；对比接口的 `dimensions` 真实结构、发布/审批权限码未验证。

### 2026-11-01 · 热工计算（`/thermal/calc`）

**范围（文件）**
- `types/thermal.ts`（计算模式 / 请求 / 执行结果 / 冻结记录）、`types/construction.ts`（已发布构造方案 + 层 + 产品选项）、`types/masterdata.ts`（已发布产品规格）。
- `api/modules/thermal.ts`（`POST /platform/thermal/calc`）、`api/modules/construction.ts`（已发布方案列表/详情）、`api/modules/masterdata.ts`（已发布规格列表）。
- `lib/thermal-calc.ts`：结果汇总（双 R / K / 限值 / ΣR / 厚度 / 规则 / 标准）、层表投影、图集命中行、验算对账与容差判定、证据文本（`Sheet1` → 工作表 1）、厚度与产品热阻口径标签、`formatThermalNumber`（8 位去尾零）；14 例单测。
- `features/thermal/calc/index.tsx` + `components/calc-result-panel.tsx`；白名单登记 `thermal/calc/index`。

**口径照旧，未做任何"优化"**
- 数值全部取自后端冻结快照，**前端不重算 R / K**；层热阻按步骤 key（`layer_N` / `product_N`）取序，没有对应步骤就留空，不用相邻层顶替。
- 层热阻 / 产品热阻 / 整体热阻三分：`productResistanceScope=PRODUCT_LAYER_ROWS_ONLY` 时标签改为「产品层热阻 R（仅产品层行）」并给出「不等于产品整体热阻」的口径提示。
- 厚度口径随模式切换：逐层计算填芯材厚度（方案下限），整体计算/查表填产品厚度（规格档案厚度），切换时重取默认值，避免把 35 当 15。
- 查表命中行由后端排序，前端不插值、不重排；`Sheet1` 之类导出编号仍翻译成「工作表 1」。

**命令与结果**
| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | 0 error |
| `npx eslint .` | 1 error / 4 warning；唯一 error 仍是既有 `src/__probe-radio.test.tsx` 的 `console.log` |
| `npx vitest run --browser.enabled=false src/lib src/api src/components/layout` | 17/18 文件、163 例通过；`cookies.test.ts` 2 例失败（node 无 document.cookie，既有） |
| `npx vite build` | 成功 |

**夹具验证**（`_thermal-verify.mjs`）
- 选构造后构造层预览 4 行；选规格后厚度自动带出 20mm；查表计算结果卡显示「命中 1 行」、图集命中行、参考值对账，「Sheet1」显示为「工作表 1」。
- 切到逐层计算：厚度标签变「芯材厚度 (mm)」；结果出现层表（λ / α / R + 合计 235 / 4.94482）、计算过程、依据来源；产品热阻标签带「仅产品层行」并有口径提示；结论「满足要求」。
- pageerror 0。截图：`_shots/thermal-calc-reference.png`、`thermal-calc-layered.png`。

**踩坑**
1. 详情接口被列表泛匹配盖住（`construction-schemes**` 命中 `/construction-schemes/sc-1`），页面拿到 `PageResult` 后 `.productOptions.map` 直接崩到 500 页。除修夹具顺序外，页面也把 `productOptions` / `layers` 统一降级为空数组，坏载荷不再整页崩。
2. Base UI Select 的 `value` 从 `undefined` 变字符串会触发「uncontrolled → controlled」告警，空态改用 `null`。

**未做**：`/thermal/candidates`（候选方案试算，种子隐藏）、计算记录 / 计算规则 / 图集参考表 / 标准限值（`产品参数（兼容）` 隐藏子树或阶段 5 其他页）、旧版「高级调试」原始 JSON 面板（旧版已自行下线）。地区（regionCode）字段按旧版权衡保持隐藏，请求里暂不下发。

**未验证项**：未与真实后端联调；`REFERENCE_TABLE` 快照的 `verification` 结构、`productResistanceScope` 取值、限值判定口径仍需真实数据核对。

### 2026-11-24 · 用量统计与用户管理统计卡

**范围**
- 后端 `GET /api/v1/platform/ai/usage/summary`、`/usage/records`（`system:ai:conversation:list`），菜单「用量统计」`/ai-ops/usage`。
- 后端 `GET /api/v1/platform/users/stats`（`system:user:list`）。用户管理页顶部四张卡和按日趋势。
- 侧栏要出现「用量统计」，需要重新执行菜单 seed 并重启 API。seed 按 routePath upsert，已有角色沿用 `system:ai:conversation:list`。

**口径**
- Token 只计主回答的输入/输出，`reasoning_tokens` 不重复加。费用、缓存命中、平台余额没有字段，页面不展示。
- 用户卡是新增用户、累计用户（不含已删除）、成功登录去重人数、成功登录次数。没有页面埋点，不做访问深度、停留时长和地区。

**命令与结果**
- 后端 `vitest`：`ai-usage.service.test.ts`、`user-stats.service.test.ts`、`menu-seed-tree.test.ts` 共 20 例通过。`tsc -p tsconfig.json --noEmit` 通过。
- 前端新增文件 `eslint` 无新增错误（用户管理页原有的 `useReactTable` 编译器警告仍在）。`tsc -b` 仍有一批与本次无关的既有未使用变量错误，本次新增文件不在其中。
- 用户管理页浏览器测试未跑成：本机没有 Playwright Chromium，安装包下载停在 0%。页面未对真实后端做浏览器联调。
