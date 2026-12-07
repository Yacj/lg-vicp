# 蓝格 VICP React 管理端工程规则

## 1. 适用范围与开发前必读

本文件放在新 React 项目根目录，约束所有新增和迁移代码。旧 Vue 项目保留原有 AGENTS.md，不将其 Vue/TDesign 技术约束复制到新项目。

开发前必须阅读 `docs/migration-plan.md`，再读取当前模块的旧页面、相关 composables、API、类型、测试及业务规则。每完成一个模块，更新迁移清单和验证结果。

## 2. 项目定位与技术栈

这是蓝格 VICP 建筑节能 AI 智配系统管理后台，不是通用演示后台。
- 使用 React、TypeScript 严格模式、Vite、shadcn/ui、Tailwind CSS。
- 路由使用 TanStack Router；服务端数据使用 TanStack Query；全局客户端状态使用 Zustand。
- 表单沿用目标项目适用的 React Hook Form + Zod 体系。
- 开发前核对目标仓库实际版本、依赖和工程规范，不盲目升级依赖。
- 清除无关演示数据、模板业务和认证入口，界面使用正式中文业务文案。
- 不引入第二套完整 UI 组件库。

## 3. 强制样式规范：仅使用 Tailwind CSS

### 3.1 唯一实现方式

- 页面、组件和布局的界面样式必须通过 Tailwind CSS 原子类实现。
- 条件类名使用 `cn()`；可复用组件变体使用 CVA。
- 优先复用 shadcn/ui 组件及其变体体系。
- 响应式、暗色、悬停、焦点、选中、禁用等状态通过 Tailwind 变体实现。

### 3.2 禁止事项

- 禁止新增业务 CSS、SCSS、Less、CSS Modules 文件。
- 禁止编写业务 CSS 选择器、自定义业务样式类和 `@apply`。
- 禁止 styled-components、Emotion 等 CSS-in-JS。
- 禁止 `<style>`、JavaScript 注入样式表、运行时插入 CSS 规则。
- 禁止使用 `style` 属性实现静态颜色、间距、尺寸和布局。
- 禁止直接复制旧项目 CSS、UnoCSS 配置及未经转换的样式类。
- 禁止通过任意值反复写死品牌色、圆角、阴影等应统一管理的设计值。
- 禁止用 Tailwind 任意属性变相堆砌自定义 CSS。
- 禁止通过覆盖第三方组件内部 DOM 选择器修补样式。

### 3.3 全局入口的唯一例外

只保留一个全局样式入口，允许：

1. 引入 Tailwind CSS 和经过核对的必要依赖样式。
2. 引入 shadcn 所需的基础动画依赖。
3. 声明亮色、暗色主题 CSS 变量。
4. 使用 Tailwind 的 `@theme` 等机制映射设计 Token。
5. 保留经过核对的 shadcn 必需基础规则。

不得追加页面或业务组件样式。主题变量属于设计 Token，此例外不允许编写业务 CSS。优先使用目标项目现有动画工具；不得自行追加业务 `@keyframes`。

### 3.4 动态值与主题

- 使用 `bg-background`（页面底）、`bg-card`（卡片/表格/内容块）、`bg-popover`（弹窗/浮层）、`text-foreground`、`bg-primary`、`border-split`（分隔线）、`border-input`（控件描边）等语义类。
- 颜色、圆角、阴影、密度、留白、内容最大宽度使用统一 Token 或有限类名映射；表格行高/表头高/单元格内边距必须用 `--table-*` Token 表达，控件高度用 `--control-*` Token 表达。
- 阴影只允许 `shadow-card`、`shadow-raised`、`shadow-elevated`、`shadow-sticky-right` 四档，禁止直接用 Tailwind 物理阴影档位（`shadow-sm`/`shadow-md`/`shadow-lg` 等）。
- 运行时只允许写入明确白名单内的主题 CSS 变量和必要动态变量。
- 可枚举状态优先使用完整静态类名映射；禁止拼接 `bg-${color}` 一类无法被可靠扫描的类名。
- 连续动态值通过 CSS 变量配合固定 Tailwind 类实现，例如进度或拖动位置；不得将其扩展为任意内联样式方案。
- Tailwind 任意值仅用于无法通过现有工具类或 Token 表达的必要场景，并保持静态可扫描；重复出现时抽取 Token。`h-(--table-row-height)`、`gap-(--motion-duration)` 这类 Token 引用属于 Token 表达，不算写死任意值；禁止 `h-[55px]`、`bg-[#fafafa]`。

### 3.5 第三方组件

- 优先通过 `className`、插槽、官方主题 API 适配。
- 图表、编辑器等使用官方配置 API，配色读取统一 Token。
- 第三方库内部生成的样式不属于业务自定义 CSS；不得借此引入另一套样式方案。
- 确有适配阻碍时记录原因、影响和替代方案，不自行放宽规则。

## 4. 外观与页面主体自定义

提供统一外观设置面板：

- 亮色、暗色、跟随系统。
- 品牌色预设与自定义颜色，默认 `#0052d9`（沿用旧版 VICP 深蓝），预设：科技蓝 `#0b6cc4`、靛青 `#5b50c8`、青色 `#0b8fa8`、生态绿 `#07885d`、紫色 `#7a3fc5`。
- 页面背景、卡片、浮层、输入框统一使用语义 Token：页面 `bg-background`（浅灰）、内容块 `bg-card`（白）、浮层 `bg-popover`（白）、控件描边 `border-input`；不提供背景预设或自定义。
- 内容宽度：流体撑满，不提供最大宽度配置。
- 内容留白与密度：使用统一的密度 Token（AntD 默认档，全局固定），不提供用户切换档位。
- 圆角：单一 `--radius`（默认 `0.5rem`，派生 4/6/8/12px），不提供档位。
- 侧栏：`variant: inset | floating | sidebar` × `collapsible: offcanvas | icon | none`，侧栏配色跟随主题。
- 顶部栏沿用 shadcn 原版 sticky；页面标签栏可显示或隐藏，标签列表为会话内内存态、刷新后重建，不持久化。

主题由 Zustand 统一管理，使用带版本迁移的 localStorage 持久化（键沿用 `vicp-admin-appearance-v1`）；首屏前应用主题，跟随系统变化，支持实时预览、取消还原、保存及恢复默认。

自定义主色经 `utils/color.ts` 的 `generateBrandColorScale` 生成 11 级色阶，派生悬停、选中、弱背景、边框、焦点及前景色，亮暗各一套。品牌色与成功、警告、错误等业务语义分离。正常字号文本达到 WCAG AA 对比度，检查焦点与控件可辨识性。无效颜色拒绝保存，不可读组合提供修正选项。

页面使用统一内容容器：筛选、主体、分页/底部操作。列表页使用 `Page` + `PageCard`（`src/components/layout/page.tsx`），不再为了重复侧栏菜单名渲染 `PageHeader`。列表主操作放在表格或记录列表卡片内部左上角的 `PageToolbar`；卡片用内边距把按钮和表格与边框隔开，没有主操作时不留空条。筛选仍在表格上方；筛选和表格写在同一张卡片里时，工具条插在筛选和表格之间。详情页、带返回的子页、工作台、账号设置、个人中心，以及没有数据表的表单或工具页，继续用 `PageHeader`。筛选区、表格、内容块各自成白卡片。支持表格横向滚动和详情多栏布局，不能强行压缩复杂表格列宽；表格纵向滚动必须落在表格容器上，表头 sticky，右侧操作列固定。

**标题下方不加描述文字**（2026-11-01 定稿）：`PageHeader` 不提供 `description` 属性，任何页面都不得在标题下面补一行说明文案，也不得用 `children` 插槽变相塞说明性文字。原来写在副标题里的口径，属于业务规则的写进本文件或 `docs/migration-plan.md`，属于界面提示的放进对应卡片、`Alert` 或字段 `FormDescription`，不要挂到标题下。表格空态（`DataTableState`）、卡片、表单字段的 `description` 不受此限制。

例外：工作台标题下的「今天日期」是业务信息而非页面说明，保留在标题下方，用 `PageHeader` 的 `children` 渲染，不要改回 `description` 写法。

**面包屑由 `PageHeader` 统一派生**（2026-11-02 定稿）：`PageHeader` 默认渲染 `PageBreadcrumb`，独占一行、位于标题上方，页面不得自己写 `<Breadcrumb>`。链路来自后端原始菜单树（`menuStore.routers`）加 `src/lib/breadcrumb.ts` 的静态表：菜单页按树走，详情页必须在该表声明 `parent` 绑定上一级列表，未进菜单的静态页也在表里登记，解析不到结果时整块不渲染。详情页用 `breadcrumbTail` 传实体名覆盖末级；首页、全屏页用 `breadcrumb={false}` 关闭。

**弹窗内容按「挂载期」渲染，不跟 `open` 直接走**（2026-11-02 定稿）：Base UI 关闭时会让弹层继续留在 DOM 里播完退出动画，如果内容写成 `{open ? <Body/> : null}`，容器会在关闭的第一帧从整块表单塌成标题栏高度，只剩空壳淡出。统一用 `src/hooks/use-exit-presence.ts` 的 `useExitPresence(open)`：

```tsx
const { present, onOpenChangeComplete } = useExitPresence(open)
<Dialog open={open} onOpenChange={…} onOpenChangeComplete={onOpenChangeComplete}>
  <DialogContent>{present ? <Body key={…} /> : null}</DialogContent>
</Dialog>
```

`present` 打开时同步挂载、关闭时等退出动画结束才转 `false`，所以 `key` 重挂载的重置语义不变，也不能改回 `useEffect` 里 setState。同类抽屉（`Sheet`）照此处理。

**返回统一走标题左侧箭头**（2026-11-02 定稿）：返回属于导航而不是页面操作，必须用 `PageHeader` 的 `back` 属性渲染成标题前的 ghost 图标箭头，不要写进 `actions`。`actions` 只放业务操作（删除、提交审核、预览、分享等），避免「返回」和「删除」这类不可逆按钮相邻抢注意力。`back` 只传目标名，tooltip 与无障碍名称都由 `PageHeader` 统一生成：

```tsx
<PageHeader
  back={{ label: '返回项目列表', onClick: goBack }}
  title={project?.name ?? '项目详情'}
  actions={<>{/* 只放业务操作 */}</>}
/>
```

箭头不能用 `<Button>` 塞进 `title` 内部（会让 `h1` 里嵌可点元素），也不要退回到右侧 outline 文字按钮。返回动作统一用 `src/hooks/use-go-back.ts` 的 `useGoBack(fallback)`：有历史就 `history.back()`，保住上一页 URL 与滚动位置；从分享链接、通知直达时没有可回退历史，才落到 `fallback` 指定的列表页。自定义头部（如资料工作区）照同一视觉规格实现：`size-7` + `-ms-2` + `text-muted-foreground` + 底部 tooltip。

## 5. 业务、接口与安全边界

- 不修改后端，不编造接口，不用 Mock 或静态数据冒充正式功能。
- 保留请求契约、错误处理、上传下载、导入导出、SSE 协议。
- 沿用现有登录、Token 刷新及会话失效机制，不直接改为 Clerk。
- 保留动态菜单、本地组件白名单、页面权限、按钮权限和数据范围。
- 路由与菜单以后端 `backend/src/db/menu-seed-tree.ts` 为唯一依据；不按旧 B 端前端 `router/routes.ts` 自行发明路径。旧路径兼容重定向见 `docs/migration-plan.md` 13.10。
- 前端隐藏入口不能替代后端权限校验。
- 保留旧路径重定向、详情直达、通知链接等兼容行为。
- 不把密钥或敏感环境配置写入前端源码、文档或提交记录。

## 6. 复杂业务不可丢失的规则

- 保留来源表头、sourceRegion、sourceTableHeaders、sourceColumns、fieldEvidence、layerValues 等实际存在的来源证据字段。
- 保留原始构造标签和 layerIndex；过滤展示不能擅自重排原始层号。
- 不猜测旧数据来源；缺失编号不自动补码。
- 不混淆层热阻、产品热阻和整体热阻，不擅自改名来源表组。
- 简图说明与热工数据分区展示，不将说明混入热工行。
- 无编号引用使用服务端稳定 ID 及回答位置，不能自行生成业务编号。
- 保留审核、版本启用、报告生成和访问权限。
- SSE 验证取消、重复发送、断连、页面卸载和会话过期；离开页面清理监听、计时器和连接。
- 夹具测试不能声称等同真实 Backend/OSS 验收。

## 7. 状态和代码组织

- API 层描述网络契约，纯业务函数与 React 解耦。
- 服务端缓存不重复存入 Zustand。
- 表单及临时交互状态留在模块内部。
- 不机械翻译 Vue 响应式为 useEffect；避免重复请求和依赖循环。
- 先做用户管理样板，再根据实际重复需求抽取公共组件。
- 不为消除报错而删除字段、权限、操作或复杂交互。

## 8. 每阶段强制验收

执行项目实际存在的类型检查、Lint、相关业务测试和生产构建；缺少必要脚本时建立相应检查，不虚报执行结果。

检查：
- 无业务样式文件、自定义业务选择器、@apply、style 标签、静态内联样式或 CSS-in-JS。
- 动态变量符合白名单，主题 Token 统一。
- 仍使用 `PageHeader` 的页面，标题区只有标题与主操作，标题下方没有描述文案（工作台日期除外）。列表页不重复菜单标题，主操作在表格卡片顶部的 `PageToolbar`。
- 登录刷新、权限、接口和页面交互正确。
- 主题、主色、密度、宽度组合正常。
- 真实接口验证与夹具测试结果分别记录。

不符合规则的模块视为未完成，不得以“后续整理”跳过。每轮报告已完成、验证证据、待验证项及阻碍；未执行的检查必须明确标注。
