# 采集管理（独立 Domain）

Collection 负责获取外部候选资料，Knowledge 负责管理正式知识资料。二者独立，不把 Collection 做成 Knowledge 子模块。

```
外部资料 / 图集 / 标准
        ↓
    Collection（手动 URL 或 Source + Skill + Agent Loop）
        ↓
     结构化 CollectedRecord（fingerprint 去重）
        ↓
     待确认 WAITING_CONFIRM（手动入库）
        ↓
    Knowledge（DRAFT，走现有解析/审核/发布）
```

P0 两类：`MANUAL` / `AUTO`。不向业务管理员开放 XPath、CSS Selector、Cookie、Header、Proxy、分页规则、Cron。自动采集频率由 Backend 固定，不给业务管理员配置。自动采集结果以结构化记录 + 看板 API 展示，不把静态 HTML 文件当主要展示方式。

## 数据模型

- `collection_skills`：采集技能。字段：名称、`keywordsJson`、`instruction`、启用状态。
- `collection_sources`：自动采集来源。字段：名称、来源 URL、启用状态、`skillId`、`lastRunAt`。
- `collection_runs`：一次 Agent Loop（`runType=COLLECTION`），含 maxSteps/maxPages、visitedUrl、stored/duplicate 计数。
- `collection_records`：结构化采集结果。`fingerprint` 唯一，用于内容去重，避免每日重复计数。
- `collection_tasks`：采集任务（手动下载或自动 Run 的任务壳）。自动任务禁止直接 `PUBLISHED`，也不能被 C 端 AI 正式检索。

## 自动采集 Agent

运行时必须拿到：来源 URL + Skill 关键词 + Skill instruction。

工具抽象（不向管理员暴露选择器；AI SDK `generateText` + `tool()` + `stepCountIs`）：

- `browse_page`：AI 选择下一 URL；Backend 强制同域 / visited / maxPages / 频率 / 重试，返回标题、正文摘要、同域未访问链接
- `save_record`：AI 决定是否保存及结构化字段；Backend 负责 fingerprint、唯一约束、去重和归属写入
- `finish_collection`：AI 决定何时结束

循环上限：`maxSteps`、`maxPages`、`overallTimeout`、单页 timeout。Agent Runtime 与对话共用限制思想，`runType` 区分为 `CHAT | COLLECTION`。AI 不决定跨域是否合法，也不自己做去重或事务。

## API（前缀 `/api/v1/platform/collection`，标签 `B端 / 平台 / 采集管理`）

- `POST /manual`：手动采集（名称、sourceUrl、备注），创建任务后异步下载，完成进入 `WAITING_CONFIRM`。
- `GET/POST /sources`、`PUT /sources/:id`、`POST /sources/:id/enable|disable`：自动来源（可绑 skillId）。
- `GET/POST /skills`、`PUT /skills/:id`：采集技能（关键词 + instruction）。
- `GET /tasks`、`GET /tasks/:id`：任务列表/详情。
- `POST /tasks/:id/import-to-knowledge`：管理员确认后导入 Knowledge，产物始终 `DRAFT`。
- `GET /records`：结构化采集记录（来源名称、关键词、发布时间、采集时间、摘要、状态，来自真实 `collection_records`）。
- `GET /dashboard`：累计总量、今日/本月/今年新增。
- `GET /trends?granularity=day|month|year`：Backend 聚合趋势，不让前端拉全量自行统计。

自动扫描：Worker 启动时用 `upsertJobScheduler` 注册 24h 周期 `scan_sources`，重启幂等，不产生重复 repeat job。来源 DTO 含 `lastRunAt` / `nextScanAt`。

权限码：`system:collection:list|manual:create|auto:{list,create,update,toggle}|skill:{list,create,update}|task:{view,import}|dashboard|record:list`。

旧知识库抓取源 `/api/v1/platform/knowledge/crawler-sources` 与 `knowledge_crawler_sources` 仅 Legacy 兼容，普通菜单已隐藏。

---

## 01 模块：网站采集 MVP（B 端配置 / Worker 执行 / C 端 AI 查询）

在既有 `collection_sources / tasks / runs / records` 上做薄适配层，**不另建任务系统**：

| 业务概念 | 复用实体 | 关键字段 |
| --- | --- | --- |
| 采集任务（配置） | `collection_sources`，`kind=SITE` | `skill_markdown`、`remark`、`enabled`、`ai_query_enabled`、`visibility`、`limits_json` |
| 一次执行 | `collection_tasks` + `collection_runs` | task：`PENDING/RUNNING/COMPLETED/PARTIAL/FAILED/CANCELLED`；run：进度与计数 |
| 采集结果 | `collection_records` | `content_text`、`content_hash`、`version`、`run_status`、`failure_reason`、`review_status`、`visibility` |

Skill 是**受控 Markdown 文本**：只解析「抓哪些页面 / 关键词 / 提取字段 / 忽略内容」，不执行 Shell/JS/Python；代码块只产生警告。

判定顺序（真实站点调校后固定）：

1. `忽略内容` 命中 URL → 不访问（起始页不要写进忽略，否则无法发现链接）。
2. 声明了「抓取页面」时它是**硬边界**：范围外页面即使命中关键词也不入库（`OUT_OF_SCOPE`）。
3. 锚文本占比 > 0.6 且正文 < 1200 字 → 栏目索引/分页页，只发现链接不入库（`LINK_LIST_PAGE`）。
4. 命中范围 → `PATH_HIT`；未声明范围时按关键词 → `KEYWORD_HIT`；再退化为同源 HTML 全收。

链接入队：命中范围的链接**优先处理且不受发现配额限制**，否则导航链接会先占满页数配额。

### 执行链路

```
B 端点「执行」→ 建 Task(PENDING) + Run(RUNNING) → BullMQ collectionFetch("site_run")
   → Worker runSiteCollection（确定性 BFS，不用 LLM 决策）
   → 每页写回 currentUrl/discovered/processed/success/failed/duplicate
   → 结束写 Task+Run 终态、Source.lastRunAt
```

限额（`env.COLLECTION_SITE_*`，前端/Skill 只能在上限内收敛）：页数、深度、单页字节、总字节、总耗时、最小请求间隔、记录数。

### 安全边界

- 只允许 `http/https`、无凭据、端口 80/443（可配白名单）。
- 域名解析结果任一为私网/回环/链路本地/保留地址即整体拒绝；连接固定到已校验 IP（DNS rebinding 防护）。
- 重定向手动逐跳校验，最多 5 跳，禁止 https→http 降级。
- 同源限制 + robots.txt（最长匹配、Allow 优先、crawl-delay）+ 最小请求间隔。
- 网页内容只作为数据，不进入系统指令；下载正文去除 script/style，仅存纯文本。
- 采集成功 ≠ 发布 ≠ 标准审核通过：不写 Knowledge/Standard/Thermal，不覆盖确认图集。

### API（前缀 `/api/v1/platform/collection/site`，标签 `B端 / 平台 / 网站采集`）

- `GET /tasks`：列表，含最近运行状态、开始/结束、发现/成功/失败/去重、记录数；按名称/URL、最近状态筛选。
- `POST /tasks`：新建（名称、sourceUrl、skillMarkdown 必填；remark/limits 可选）。
- `GET /tasks/:id`：详情（最近运行、历史运行、Skill 解析结果、记录数）。
- `GET /tasks/:id/stats?days=14`：**单任务看板**（运行次数/成功/部分/失败/取消、累计去重、平均耗时、近 N 天成功/失败趋势、关键词分布、审核状态），只读聚合不落表。
- `PUT /tasks/:id`：编辑（创建人/超管）。
- `POST /tasks/:id/run`：执行；已有 PENDING/RUNNING 时返回 `COLLECTION_INFLIGHT`。
- `PUT /tasks/:id/ai-settings`：`aiQueryEnabled` + `visibility`（PRIVATE/B_ADMIN/AUTHENTICATED），默认关闭。
- `POST /runs/:runId/cancel`：请求取消，Worker 在当前页处理后停止，终态 `CANCELLED`。
- `POST /runs/:runId/retry`：创建新运行（`retry_of_run_id`），不改写原运行。
- `GET /records`、`GET /records/:id`：记录列表/详情（标题、URL、发布日期、采集时间、摘要、正文、哈希、版本、状态、失败原因）。
- `POST /search`：与 AI Tool 同一只读 Service，用于合同自测。

权限沿用 `system:collection:list|task:view|manual:create|auto:create|auto:update|record:list`；`PRIVATE` 配置仅创建人与超管可读，写/执行仅创建人或超管。

### AI 只读检索（`search_collected_records`）

输入 `query, taskIds?, dateRange?, limit?`，后端参数化检索（模型不能执行 SQL），过滤条件：

1. `kind=SITE` 且 `ai_query_enabled=true`；
2. `run_status=SUCCESS`；
3. 可见范围：B 端管理面可读 `B_ADMIN/AUTHENTICATED` 及本人 `PRIVATE`；C 端身份仅 `AUTHENTICATED`；非客户端身份一律不返回；
4. 可选任务/日期范围。

输出 `records[{recordId,taskId,taskName,title,sourceUrl,collectedAt,publishedAt?,excerpt,sourceType:'COLLECTED_WEB',reviewStatus,visibility,trust:'UNREVIEWED_COLLECTED_SOURCE'}]`，并附固定提示：只能作为线索引用，不得表述为现行标准或已审核结论。

### 迁移

`drizzle/0056_collection_site_mvp.sql`：新增 4 个枚举、4 个枚举值、`collection_sources/runs/records` 字段与 5 个索引。
**已仅在随机隔离库执行验证；生产 DDL/DML 需另行审批，未部署。**

### 真实站点验证（2026-10-25，隔离库，未落生产）

| 站点栏目 | 起始 URL | 结果 |
| --- | --- | --- |
| 安徽省住建厅 · 通知公告 | `https://dohurd.ah.gov.cn/wjgk/tzgg/index.html` | 4 篇正文，`meta:pubdate` 日期，0 失败 |
| 安徽省住建厅 · 建设要闻 | `https://dohurd.ah.gov.cn/zx/jsyw/index.html` | 4 篇正文，`meta:pubdate` 日期，0 失败 |

已验证的站外探测结论：住建部栏目页返回 200 但响应体为空（疑似反爬/动态渲染）；中国政府网「最新政策」为动态渲染（仅 12 条链接）；中国工程建设标准化协会连接超时。这些站点不属于本期能力范围。

真实站点验证过程中修正的问题：Node 20+ `autoSelectFamily` 的 IPv6 lookup 回调、栏目索引页被当内容入库、导航链接抢占页数配额。

### 界面结构（2026-10-25 收敛）

采集中心不再用多个 tab 平铺旧能力，默认进入**网站采集**单入口：

- 列表：名称/网站/创建人/启用与可见范围/最近运行/起止时间/发现·成功·失败·去重/记录数。
- 详情抽屉：当前运行进度（已处理 X／当前发现 Y）→ **任务看板**（指标卡 + 近 14 天趋势 + 关键词分布 + 审核状态）→ AI 查询设置 → Skill 解析结果 → 历史运行 → 采集记录表。
- 旧入口（手动采集 / 自动采集 / 全局看板）保留深链接 `?tab=manual|auto|dashboard`，不再占用 tab，功能与代码未删除。
- 左侧菜单同步收敛为一级「采集管理」→ 唯一子项「网站采集」（`/collection/site`），6 个 BUTTON 权限节点沿用原权限码。
  旧菜单节点（`/collection/manual|dashboard|skills|sources|tasks|records`）列入 `LEGACY_MENU_ROUTE_PATHS`，`db:seed` 时删除；权限码本身由 `COLLECTION_PERMISSION_SEEDS` 独立维护，角色权限不丢。
  菜单是数据不是代码：**必须对目标库执行一次 `pnpm db:seed`（或等价菜单同步）才会生效**，生产需审批。
