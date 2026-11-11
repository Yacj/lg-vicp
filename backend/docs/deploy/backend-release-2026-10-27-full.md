# 后端全量发布记录｜2026-10-27

**DEPLOYED。** 最终修正版 API/Worker 重载在线，完整 452 个构建文件 SHA-256 一致；生产实际 697 个接口操作与构建清单一致，41/41 项只读业务及端权限检查通过。工作台概览/7天和30天趋势/待办、网站采集、B/C公开文库、项目/报告/文件等读取成功，趋势 `unavailable=[]`。内网和公网 live/ready 均正常。

用户明确要求“全量发布，不仅三个接口，还有其他接口”。发布源固定为 `D:/work/lg-vicp/backend` 当前完整主工作区，包含未提交/未跟踪但已实现的后端文件，不再从只包含 AI 修复的独立工作树发布。仅发布后端，未发布 B 端或 App 静态资源。

## 完整范围与核验方式

- 与此前独立发布工作树对比：主目录有 17 个新增实现文件、39 个有内容差异的实现文件，没有缺失旧发布源文件；AI 核心差异为采集工具及授权项目上下文接入，没有用旧代码覆盖对话修复。
- 包含工作台、网站采集、独立公开文库，以及项目、文件、报告、知识库、产品、构造、热工、标准、比较、节点、审核、用户与通知等全部已注册后端模块。
- 本地 450 个非测试 TypeScript 实现文件均有编译产物；完整发布包含 452 个 dist 文件。逐文件 SHA-256 与线上比较，额外文件仅原有 `.htaccess`。
- 以生产环境配置构建的完整 OpenAPI 操作清单与实际运行进程 `/docs/json` 逐项比较；生产不注册开发用 `/auth/dev-token`。

## 数据库、权限与配置

- 生产原迁移水位为 0054。先在随机隔离库验证旧水位升级到全部 57 条迁移以及重复执行，清理通过；生产保留原有历史迁移记录，只新增应用 `0055_public_library`、`0056_collection_site_mvp`。
- 发布前保存完整旧代码/迁移目录回滚包和真实 PostgreSQL custom-format 备份，见 `before.json`；数据库备份 2,145,304 字节，保存在服务器 `.bak`，权限 0600。
- 权限目录按当前种子元数据补齐，新增 5 个 `system:library:*` 权限；按现有菜单树同步 222 个菜单节点，保留原端权限和账号归属。
- 没有执行通用业务 seed；模型、提示词、工程参数、知识资料、历史 Snapshot 与报告配置均作发布前后内容指纹比较。生产 `.env` 内容与 mtime、原 `.htaccess` 均保持。
- 两条必要迁移已单独执行；随后 `pnpm --config.verify-deps-before-run=false run deploy --skip-db` 从主目录完整构建上传。这里的 `--skip-db` 仅避免重复数据库初始化，不排除任何代码模块。

## 发现的问题与修复

1. 首次全量测试：3566 通过、1 失败、1 既有预期失败、1 跳过。失败为旧 Agent 工具列表断言缺少已实现的 `search_collected_records`，已按真实合同补齐；原失败日志保留。
2. 首次线上只读核验发现文件列表 500：批量引用查询把多 UUID 集合展开为 PostgreSQL record 后强转 `uuid[]`，真实错误 `42846`。修为逐项参数化的 `ARRAY[...::uuid]`，仍读取完整业务引用并排除软删除文库引用。
3. 首次工作台趋势虽然 HTTP 成功，三个序列均不可用：时区值在 SELECT/GROUP BY 中形成不同参数，真实错误 `42803`。修为选择列别名分组，时区和权限/数据范围不变。
4. 核验脚本曾把构造列表写为 `/construction/systems`，按真实清单修正为 `/construction/insulation-systems`；曾未加载 PM2 的 production 环境导致开发路由预期差异，已修正核验环境，产品路由未为此放宽。
5. 隔离 SQL 验收首次夹具把同一参数同时用于 UUID 与文本列，产生 `42P08`；修正夹具后重跑。该夹具错误不计为业务修复通过。

最终修正版仍使用完整主目录构建上传，没有只拷贝两个修复文件。首次发布/核验结果保留于 `*-attempt1` 与原日志，未以 HTTP 200 代替验收。

## 实际检查

| 检查 | 结果 |
| --- | --- |
| `pnpm lint`（语义 AST + TypeScript） | PASS |
| `pnpm db:check`、迁移 SQL/journal/snapshot 静态一致性 | PASS |
| 完整 `pnpm test --maxWorkers=4`（SQL 修复后重跑） | 3567 通过、1 既有预期失败、1 跳过 |
| 针对采集/工作台/文库/Agent 的集中测试 | 93 通过 |
| 完整本地构建 | PASS |
| 真实隔离 PostgreSQL SQL 回归 | 7 项通过：多文件/封面/软删除、单文件、重复 ID、空集合、7/30 天聚合/上海跨日/草稿排除、无权限 null；随机库清理通过 |
| Chromium、中文字体、真实中文 PDF 环境 | 部署脚本实际自检通过 |
| 完整 dist 文件、实际接口清单与端身份读取 | 452 个文件哈希一致；697 个接口操作无缺失/多出；41/41 项通过，趋势无不可用序列 |
| 配置、工程数据与清理 | `.env` 内容/mtime、`.htaccess`、17 类工程/知识/模型/Prompt/Snapshot/报告设置指纹不变；本次验证库残留 0 |

这次是后端全量代码与必要结构/权限元数据上线验证，没有在生产创建演示方案、生成业务报告或修改正式资料；未重跑原始自然对话完整 UAT，既有资料疑点与验收限制仍保留。

## 证据

目录：`docs/deploy/evidence/2026-10-27-full-backend-release/`。

- `source-comparison.json`、`source-manifest.json`、`dist-coverage.json`：源范围与编译覆盖。
- `before.json`、`isolation.json`、`migrate.json`、`metadata.json`：备份、隔离迁移、生产新增迁移、权限菜单同步。
- `tests.log`、`tests-final.log`、`tests-sql-fix.log`：完整测试过程，保留旧失败。
- `diagnose.json`、`routes-attempt1.json`、`sql-regression.json`：真实失败、SQL 诊断及隔离回归。
- `deploy.log`、`deploy-final.log`、`after.json`、`release-summary.json`：两轮完整部署及最终文件/配置/业务指纹验证。
- `routes.json`、`public-checks.json`：最终实际运行接口清单与端权限/公网健康核验。

`release-control.mjs` 为本次可复跑核验脚本，只在内存读取本机/服务器配置，输出不含密码、令牌、对象签名 URL 或用户业务正文。
