# 模块 03｜独立公开文库：B 端上传管理 + 后端文件权限 + C 端浏览

2026-10-24。本轮交付独立公开文库（`public_library_*`），与知识库、采集、AI 检索完全分离。
真实验收结论：**PASS**（隔离随机库 + 真实 OSS + 真实 HTTP/SSE + 当前正式模型），
未做生产迁移、未部署、未改知识库发布状态。

## 1. 产品边界（代码层面如何保证）

| 边界 | 实现 | 证据 |
| --- | --- | --- |
| 不生成 Knowledge Chunk / Embedding | 上传走 `purpose=PUBLIC_LIBRARY`，`shouldEnqueueDocumentParse()` 对该 purpose 返回 false | 验收 `asyncTasks=0`、`parsingJobs=0`、`knowledgeChunks=0` |
| 不触发 OCR / Vision / 页面识别 | 只写 `files` + `public_library_*`，不创建 `parsingJobs`、不投递 `page-recognition` 队列 | 同上 |
| 不进入小格 AI 检索 | 知识检索只读 `knowledge_chunks`（PUBLISHED + AI_ENABLED），文库不在其中 | 文库独有标记检索命中 0 条含标记、0 条文库 ID |
| 不等同于采集数据表 | 独立表 `public_library_documents`，与 `collection_*` 无关联 | 表结构 |
| 知识库文件不能"借用"成文库资料 | `assertLibraryAsset()` 校验 `purpose=PUBLIC_LIBRARY` | 权限用例：403「不是公开文库资料文件」 |
| 「知识库只浏览」≠ 独立文库 | 旧页面改名「公开知识（兼容）」并加说明；`/legacy-audit` 只读审计 | 见第 6 节 |

## 2. 文件 / 表 / 接口变化

### 2.1 新增表（迁移 `drizzle/0055_public_library.sql`）

- `public_library_categories`：`code`(唯一)、`name`、`description`、`sort_order`、`enabled`
- `public_library_documents`：`title`、`category_id`、`summary`、`file_id`(必填, ON DELETE RESTRICT)、`cover_file_id`、`region`、`year`、`sort_order`、`status`(`DRAFT`/`PUBLISHED`/`UNPUBLISHED`)、`published_at`、`unpublished_at`、`uploader_id`、`created_by_id`、`updated_by_id`、`deleted_at`

索引：`status+sort_order+created_at`、`category_id+status`、`file_id`、`deleted_at`。

### 2.2 枚举变更

- `file_purpose` 新增 `PUBLIC_LIBRARY`（`ALTER TYPE ... ADD VALUE`，向后兼容，不改既有值）
- 新增 `public_library_status` = `DRAFT` | `PUBLISHED` | `UNPUBLISHED`

### 2.3 新增权限码（`system:library:*`，与 `system:knowledge:*` 严格分离）

| 权限码 | 含义 |
| --- | --- |
| `system:library:list` | 查看公开文库（B 端） |
| `system:library:add` | 新增资料 / 分类 |
| `system:library:edit` | 编辑资料 / 分类 |
| `system:library:remove` | 删除资料 / 分类 |
| `system:library:publish` | 上架 / 下架 |

已写入 `src/shared/public-library-permissions.ts`、`src/db/seed.ts`、`src/db/menu-seed-tree.ts`
（一级目录「公开文库」→「文库资料」「文库分类」）。

### 2.4 新增接口

**B 端** `/api/v1/platform/library/*`（`B_ADMIN` + 权限码）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/categories` | 分类列表（含停用） |
| POST/PATCH/DELETE | `/categories[/:id]` | 分类增改删（有资料时拒绝删除） |
| POST | `/upload-intents` | 文库专用直传凭证（强制 `purpose=PUBLIC_LIBRARY`，`kind=file\|cover`） |
| GET | `/documents` | 列表（含草稿/已下架，不含已删除） |
| GET | `/documents/:id` | 管理视角详情 |
| POST/PATCH/DELETE | `/documents[/:id]` | 增改删（软删除） |
| POST | `/documents/:id/publish` / `unpublish` | 上架 / 下架 |
| GET | `/documents/:id/preview-url` | 管理端预览（短期签名） |
| GET | `/legacy-audit` | 旧公开知识文件兼容审计（只读） |

**C 端** `/api/v1/client/library/*`（`C_APP` / `PC_AI`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/documents` | 已上架列表（分类/关键词/地区/年份筛选） |
| GET | `/facets` | 有资料的分类、地区、年份 |
| GET | `/documents/:id` | 详情（未上架 → 404） |
| GET | `/documents/:id/preview-url` | 预览（PDF `INLINE`，Word `DOWNLOAD`） |
| GET | `/documents/:id/download-url` | 下载（`attachment`，写审计） |
| GET | `/documents/:id/cover-url` | 封面（无封面 404） |

### 2.5 改动文件

后端：
`src/db/schema.ts`（新表/枚举/relations/类型）、`src/db/seed.ts`、`src/db/menu-seed-tree.ts`（+测试）、
`src/app.ts`（注册路由）、`src/plugins/swagger.ts`（新增 2 个标签）、`src/shared/constants.ts`（审计动作）、
`src/shared/chat-image.ts`（`shouldEnqueueDocumentParse`）、`src/modules/files/{file.schemas,files.routes,file-reference.service}.ts`、
新增 `src/shared/public-library-permissions.ts`、`src/modules/public-library/*`。

B 端：新增 `src/types/public-library.ts`、`src/api/modules/public-library.ts`（+测试）、
`src/views/library/{documents,categories}/index.vue`、`src/components/business/library/*`、
`src/router/routes.ts`（+测试）、`src/views/knowledge/public-library/index.vue`（改名与说明）。

C 端：新增 `src/api/modules/library.ts`（+契约测试）、`src/pages/library/index.vue`、
`src/pages/library-detail/index.vue`、`src/pages.json`（自动生成）。

## 3. 文件安全与权限设计

- **MIME + 扩展名双命中**：PDF↔`.pdf`、DOCX↔`.docx`、封面 PNG/JPG↔`.png/.jpg/.jpeg`；不一致直接 403。
- **体积**：资料 ≤100MB、封面 ≤5MB，且不超过全局 `MAX_UPLOAD_BYTES`。
- **魔术字节复核**：`/:id/complete` 用 `file-type` 检测真实类型；封面声明与实际不符、资料类型被篡改均拒绝。
- **上传失败回滚**：文件行先 `UPLOADING`，`complete` 校验通过才 `READY`；文库条目只在 `READY` 后可绑定。
  校验失败时文件保持未就绪，不会产生"半成品公开资料"。
- **不做 SHA-256 复用**：每个文库条目持有独立文件，避免多条目共用一份对象导致上下架/删除互相牵连
  （知识库/项目文件仍保留原有复用逻辑）。
- **私有对象授权**：对象桶保持私有；C 端一律现场签发短期 URL（`STORAGE_PRESIGN_EXPIRES_SECONDS`，默认 900s），
  绝不返回永久地址、不写入消息/快照、不做前端缓存。
- **引用保护**：`file-reference.service` 增加 `PUBLIC_LIBRARY` 引用（资料 + 封面），
  文件中心回收/永久删除时会被 `FILE_IN_USE` 拦住。
- **下架即失效**：C 端所有读取（列表/详情/预览/下载/封面）都以 `status='PUBLISHED' AND deleted_at IS NULL`
  为前置条件，下架/软删除后同一事务提交即不可读，且不泄露存在性（统一 404）。

## 4. 真实验收（PASS）

脚本：`backend/scripts/run-public-library-uat.ts`
证据：`backend/docs/ai/evidence/public-library-2026-10-24/report.json`

环境：随机库 `vicp_lib_uat_<uuid>`、Redis 前缀 `vicp-lib-uat-<uuid>`、OSS 独立前缀 `public-library/`、
本机随机端口真实 HTTP、当前正式模型 `deepseek-chat`（`enabled=true` + `lastTestStatus=PASSED`）。

| # | 用例 | 结果 |
| --- | --- | --- |
| 1 | 真实 PDF(628B) / DOCX(987B) 经预签名直传 → complete → `READY` | PASS，`purpose=PUBLIC_LIBRARY` |
| 2 | 上传未创建 `async_tasks` / `parsing_jobs` | PASS（均为 0） |
| 3 | 上架 → C 端列表 2 条、详情标题/分类正确 | PASS |
| 4 | 筛选维度含地区「华北」、年份 2026、分类「验收图集分类」 | PASS |
| 5 | 预览签名 URL 真实可访问：HTTP 200、628B、`%PDF-` 头 | PASS，`expiresIn=900` |
| 6 | 下载签名 URL：HTTP 200、SHA-256 与上传一致、`attachment` 处置 | PASS |
| 7 | 跨秒重新签发：`Expires` 推进（非缓存/永久地址） | PASS |
| 8 | DOCX 预览返回 `DOWNLOAD`（Word 不能内联） | PASS |
| 9 | 已过期签名（`expires=-1`）访问 OSS | PASS，HTTP 403 `AccessDenied/Expired` |
| 10 | 下架 → C 端列表 1 条、详情 404、下载 404；B 端仍见 `UNPUBLISHED` | PASS |
| 11 | 文库独有标记问小格（真实 SSE，13 事件）：回答与来源均不含标记 | PASS |
| 12 | 对照：已发布 `AI_ENABLED` 知识库文档可被检索命中（证明检索链路已启用） | PASS |
| 13 | 用文库标记直查知识检索：0 条含标记、0 条文库 ID；`knowledge_chunks` 含标记数 0 | PASS |
| 14 | 旧知识库不退化：源库 documents 2/versions 3/chunks 319 前后一致 | PASS |
| 15 | 清理：随机库删除、Redis 前缀 0 键、OSS 对象删除 | PASS |

### 权限用例（8/8 PASS）

| 用例 | 期望 | 实际 |
| --- | --- | --- |
| C 端令牌访问 B 端文库接口 | 403 | 403 |
| 未登录访问 B 端文库接口 | 401 | 401 |
| 未登录访问 C 端文库接口 | 401 | 401 |
| 非超级管理员（持有全部 `system:library:*`）访问平台接口 | 403 | 403（沿用既有平台边界） |
| 非超级管理员新增文库资料 | 403 | 403 |
| 知识库文件（`KNOWLEDGE_SOURCE`）借用为文库资料 | 403 | 403 |
| SVG 伪装为文库资料 | 403 | 403 |
| 200MB 超限文件 | 403 | 403 |

### 失败保留（不删除、不覆盖）

- `report-attempt1-scene-required.json`：脚本缺陷（`ai_conversations.scene` 未传），清理 PASS。
- `report-attempt2-resign-assertion.json`：断言缺陷（OSS 签名秒级精度，同秒 URL 相同），清理 PASS。
- `report-attempt3-pass-no-kb-control.json`：PASS 但对照结论偏弱（靠回显匹配），已改为直查检索服务。

## 5. 自动化测试

| 套件 | 结果 |
| --- | --- |
| `backend` `src/modules/public-library/*`（29 项：类型/体积/命名空间/权限码/路由/隔离/审计） | 29 passed |
| `backend` `src/db/menu-seed-tree.test.ts`、`src/modules/files/*` | 22 passed |
| `admin-web` `routes.test.ts`、`dynamic-routes.test.ts`、`public-library.test.ts`、`knowledge-public.test.ts` | 48 passed |
| `admin-web` 全量 | 753 passed / 1 failed / 1 skipped；失败与 3 个 error 均为 vitest worker 超时（`complex-atlas.test.ts`、`ui-governance.test.ts` 未能启动 worker），非断言失败 |
| `app` `src/api/library-contract.test.ts` | 4 passed |
| `admin-web` `vue-tsc --noEmit` | 通过 |
| `app` `vue-tsc --noEmit` | 通过 |
| `backend` `tsc --noEmit` | 本模块文件通过；`src/modules/ai/reference-query-continuation.ts` 有类型错误，该文件属并行 AI 工作流（15:45 被他人修改），非本轮改动 |

## 6. 兼容审计：BROWSE_ONLY / 旧公开知识文件

结论：**知识库「只浏览」与 PUBLIC 可见文档都不等于独立公开文库。**

- 旧 B 端页面 `/knowledge/public-library` 读取的是 `knowledge_documents`（`visibility=PUBLIC` + `PUBLISHED` + 生效中），
  这些文档仍属知识库；`usageMode=AI_ENABLED` 时仍会被小格检索。
- 本轮处理：菜单名改「公开知识（兼容）」、页面标题/说明/空态写明差异、路由 title 同步；
  保留原路由与权限码（`system:knowledge:doc:list`），不删接口、不改数据。
- 新增 `GET /platform/library/legacy-audit`：只读列出 `visibility=PUBLIC` 或 `usageMode=BROWSE_ONLY` 的文档，
  附差异说明；**不迁移、不复制、不改发布状态**。
- 新资料默认不送知识库 Worker：`PUBLIC_LIBRARY` 的 `shouldEnqueueDocumentParse()` 为 false。

## 7. NOT_RUN（明确未验证，不冒充通过）

1. **微信小程序真机**：`uni.downloadFile` + `uni.openDocument`（PDF `fileType:'pdf'`）打开文库文件未在真机验证。
2. **原生 App（Android/iOS）真机**：`openDocument` 与 `saveFile` 行为未在真机验证；
   `docs/ai` 历史记录显示 App 原生端多项仍为 NOT_RUN。
3. **B 端 / C 端界面截图与浏览器交互证据**：本轮只做了类型检查、组件契约测试与真实 HTTP 验收，
   未启动浏览器做点击流截图（前序任务的浏览器控制曾中断）。
4. **生产数据库迁移**：迁移文件已生成并只在本轮随机库执行；生产 `db:migrate` 未执行（需另行审批）。
5. **生产部署**：未部署。
6. **OSS CORS 与浏览器直传**：本轮直传由脚本完成（非浏览器），CORS 未在本轮复测。
7. **Word 在微信/App 内的打开**：只验证了接口返回 `DOWNLOAD` 模式，未验证端内打开体验。
8. **大文件（接近 100MB）实测**：只验证了体积上限拒绝逻辑，未做真实大文件端到端上传。

## 8. 并行约束遵守情况

- 未修改采集任务（`collection_*`、`collection.routes.ts`）与 AI 可信来源状态。
- 未改知识库发布/审核状态、未改 Prompt、Formula、Snapshot、历史 PDF。
- 文件 Service 改动限定为：新增 `PUBLIC_LIBRARY` purpose 分支、MIME/体积校验、引用聚合新增一类；
  未重写既有 `KNOWLEDGE_SOURCE` / `GENERAL` / `CHAT_IMAGE` 语义。
- 与项目 02 的权限接口仅通过 `files` 表与 `file-reference.service` 协商，未改动其权限判定函数。
- 生产库仅只读（`default_transaction_read_only=on`）读取计数用于对比。

## 9. 待确认 / 后续建议

1. 生产迁移窗口与备份点确认后，再执行 `0055_public_library.sql`。
2. 小程序 / App 真机文件打开需要真实设备与打包环境，建议单独排期验证。
3. 若后续要"文库资料一键入知识库"，必须新增明确提交流程与审批（当前明确不做）。
