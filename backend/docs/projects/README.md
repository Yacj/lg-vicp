# 模块 02｜项目管理：B 端查看/删除 + Backend 权限 + C 端可见性/AI/报告关联

本模块把「项目」的**元数据可见性**与**私有资料（AI 会话 / 附件 / AI 记忆 / Snapshot / 报告 / PDF）的访问权**彻底拆开。
项目公开只共享项目信息，不会自动公开创建者的私有资料。

## 1. 权限矩阵

### 1.1 项目元数据（`canViewProject`）

| 项目可见性 | 创建者 | B 端超级管理员 | 同部门/子部门成员 | 其他登录用户 | 匿名 |
| --- | --- | --- | --- | --- | --- |
| `PRIVATE` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `PUBLIC`（全部登录用户可见） | ✅ | ✅ | ✅ | ✅ | ❌ |
| `DEPARTMENT`（按部门公开） | ✅ | ✅ | ✅（按 `includeChildDepartments`） | ❌ | ❌ |
| 已软删除 | ❌ | ❌ | ❌ | ❌ | ❌ |

- 「同部门」由 `departmentScopeIds`（所属部门 + 祖先）判定；`includeChildDepartments=true` 时匹配祖先链，`false` 时只匹配所属部门本身。
- C 端令牌上的超级管理员**不**继承后台全量权限（`clientType` 必须同时是 `B_ADMIN`）。
- 部门变更后立即生效：权限判定读当前 `user_departments`，不缓存历史成员关系。

### 1.2 项目私有资料（`canViewProjectContent`）

| 资料 | 创建者 | B 端超级管理员 | 他人可见项目成员 |
| --- | --- | --- | --- |
| AI 会话（`ai_conversations`） | ✅ | ✅ | ❌ |
| 聊天附件 / 项目文件 | ✅（项目内全部） | ✅（项目内全部） | 仅自己上传的文件 |
| AI 长期记忆（`project_ai_memories`） | ✅ | ✅ | ❌ |
| 报告草稿 / 排队中 / 未发布 | ✅ | ✅ | ❌ |
| 已显式发布的报告正文 | ✅ | ✅ | ✅（只读） |
| 已发布报告的 PDF/HTML/图片 | ✅ | ✅ | ✅（只读） |
| 报告冻结快照（`report_snapshots`） | ✅ | ✅ | ❌ |
| 报告关联的对话标题 / 会话 ID | ✅ | ✅ | ❌ |

要点：

- `canViewProjectContent` 的语义就是 `canManageProject`（创建者或 B 端超管），不因 `PUBLIC`/`DEPARTMENT` 放宽。
- 报告是唯一例外，但门槛是**显式发布**（`reports.published_at` 非空），不是项目可见性。发布动作由创建者主动执行。
- 报告文件虽然带 `files.project_id`，但只能经报告接口的发布门禁读取；文件接口对非内容所有者只放行本人上传的文件，防止绕过发布门禁。

### 1.3 管理动作

| 动作 | 判定 | 额外要求 |
| --- | --- | --- |
| 创建项目 | `canCreateProjectFromClient`：C_APP / PC_AI + `NORMAL_USER` | B 端不能新增（接口直接拒绝） |
| 编辑项目信息 | `canEditProject`：仅创建者 | — |
| 切换可见范围 | `canEditProject`：仅创建者 | 部门只需存在且未删除；**不要求创建者属于该部门** |
| 删除项目（C 端） | `canDeleteProject`：创建者 | — |
| 删除项目（B 端） | `canDeleteProject` + `system:project:remove` | 列表可见 ≠ 可删；无删除权统一 404，避免猜 ID 探测 |
| B 端列表 / 详情 | `system:project:list` | 非超管只看到自己创建的项目 |

## 2. API

### 2.1 C 端项目列表（授权范围内过滤，SQL 完成）

`GET /api/v1/client/projects`

| 参数 | 说明 |
| --- | --- |
| `scope` | `ALL` / `PUBLIC` / `PRIVATE`。**视图过滤，不是存储权限类型** |
| `visibility` | 历史兼容参数（`PRIVATE`/`PUBLIC`/`DEPARTMENT`） |
| `keyword` | 项目名称 / 地区 / 建筑类型模糊搜索 |
| `page` / `pageSize` | 分页，`pageSize` 上限 100 |

- 不传 `scope` 时保持历史语义：只返回本人创建的项目（可再用 `visibility` 过滤）。
- 传 `scope` 时：
  - `ALL` = 本人创建 ∪ 全局公开 ∪ 本人可访问的部门公开。
  - `PUBLIC` = 全局公开 ∪ 本人可访问的部门公开 ∪ 本人创建的非私有项目（不含任何 `PRIVATE`）。
    最后一支是必需的：项目可以公开给本人**未加入**的部门，此时创建者不在目标部门范围内，
    但它确实处于公开状态，必须在「公开」视图里找得到。
  - `PRIVATE` = 本人创建的私有项目。
- 响应附带 `counts: { all, public, private }`，与列表同一套过滤，避免前端各算一套。

`GET /api/v1/client/projects/counts` 单独返回同一组计数。

`GET /api/v1/projects/public` 保留（首页「公开案例」入口），语义 = 本人 ∪ 全局公开 ∪ 部门公开。

`GET /api/v1/client/departments/options` 返回「按部门公开」的**全部**候选部门（`id` / `name` / `pathName` / `hasChildren`），
不按当前用户所属部门过滤，供创建/编辑页的部门选择器使用；`GET /api/v1/client/me/departments` 仍只返回本人所属部门。

### 2.2 创建 / 编辑

`POST /api/v1/projects`、`PATCH /api/v1/client/projects/:id`、`PATCH /api/v1/client/projects/:id/visibility`

```json
{ "visibility": "PRIVATE" }
{ "visibility": "PUBLIC" }
{ "visibility": "DEPARTMENT", "visibleDepartmentId": "<uuid>", "includeChildDepartments": true }
```

- `PRIVATE` / `PUBLIC` 不接受 `visibleDepartmentId`（schema 直接拒绝），服务端也会清空部门字段。
- `DEPARTMENT` 只要求部门存在且未删除（`assertVisibleDepartmentAssignable`），**不要求创建者属于该部门**；
  部门是可见范围的目标，不是权限来源。
- 由 `DEPARTMENT` 切到 `PRIVATE`/`PUBLIC` 时 `includeChildDepartments` 回落默认值，避免残留造成误判。

### 2.3 授权项目上下文（给 06 AI 对话工作线）

`GET /api/v1/ai/projects/:id/authorized-context`

这是唯一允许 06 工作线读取项目权限判定的入口；**06 不得重新实现项目/部门权限判定**。

```ts
type AuthorizedProjectContext = {
  schemaVersion: 1;
  project: {
    id, name, description, region, buildingType,
    visibility: "PRIVATE" | "PUBLIC" | "DEPARTMENT",
    visibleDepartmentId, includeChildDepartments,
    createdById, status, updatedAt
  } | null;
  permissions: {
    canViewProject: boolean;
    canViewContent: boolean;
    canManageProject: boolean;
    canGenerateReport: boolean;
  };
  contentAccess: {
    reason: "OWNER" | "VISIBLE_NOT_OWNER" | "NO_ACCESS";
    granted: boolean;
    message: string | null;   // 中文，可直接展示
  };
  counts: { conversations: number; reports: number; publishedReports: number };
  summary: string | null;     // 供模型引用的项目档案描述
};
```

行为约定：

- 项目不可见、不存在、已删除或未关联项目 → 返回 `project: null` + `NO_ACCESS`，**不报错**，调用方按空上下文处理。
- 他人可见项目 → `project` 有值、`canViewProject: true`、`canViewContent: false`、`counts` 全为 0、`contentAccess.message` 说明原因。
- `counts` 只在 `canViewContent` 为 true 时查询真实数据。

> 报告冻结快照走 `/api/v1/platform/reports/:id/snapshot`，该路由先校验 `system:report:generate`，
> C 端令牌会被 403 拦在 RBAC 层；对象级「非所有者不可读」由 `canViewReportSnapshot` 兜底，
> 不要为此放开平台权限。

## 3. 项目 ↔ 会话 / 报告关联的所有权校验

| 场景 | 校验 |
| --- | --- |
| 在项目下创建会话 | `canViewProject`（可见项目即可开启自己的会话；会话归属本人） |
| 读取会话 | `ensureConversationOwner`：本人或 B 端超管 |
| 会话移入项目 | `canManageProject`（目标项目），会话必须属于本人 |
| 修改 `projectId` 把他人会话挂到自己项目 | 拒绝：目标项目必须可管理，且会话必须本人 |
| 报告继承会话项目 | 服务端从 `conversation.projectId` 推导，客户端不传 |
| 报告显式关联项目 | `canManageReport`（报告）+ `canManageProject`（目标项目）双重校验 |
| 报告读取 | `canViewReport`：内容所有者，或「项目可见 + 已发布」 |
| 报告快照读取 | `canViewReportSnapshot`：仅内容所有者 |

修改项目可见性**不会**扩大已有私有资料的可见范围：历史会话、附件、记忆、草稿、Snapshot 仍按内容所有权判定；只有创建者主动「发布」的报告才对项目可见成员开放。

## 4. 删除与审计

- 删除为软删除：`projects.deletedAt` + `status=deleted`，不级联删除会话/报告/文件（FK 也未设 cascade）。
- 删除后：项目详情 404；会话仍可被创建者读取（会话表不依赖项目存在）；报告与项目文件因 `getReportWithProject` / `findProject` 过滤 `deletedAt` 而对所有人 404——这是现有归档策略的既成事实，本轮未改动。
- 审计：`project.created` / `project.updated` / `project.visibility_changed` / `project.deleted`，与业务写入同事务。

## 5. B 端（admin-web）约束

- 只提供**列表 / 查看详情 / 删除**；不新增项目、不提供编辑入口。
- 列表与详情使用同一套判定：服务端投影 `canManage` / `canEdit` / `canDelete`，前端优先消费服务端字段，仅在字段缺失时回退本地规则。
- 删除需二次确认（danger 弹窗），失败保留弹窗并提示带 requestId 的错误；成功提示对空载荷兜底。
- 两个路由都要求 `system:project:list`，避免「列表进不去但详情能直接打开」。

## 6. 已知未决 / 未执行

见 `docs/projects/module-02-report.md` 的「已知未决产品规则」与「NOT_RUN」章节。
