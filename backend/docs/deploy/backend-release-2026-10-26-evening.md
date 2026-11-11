# 后端晚间发布记录 2026年10月26日

按用户本轮明确授权，已通过 `pnpm run deploy --skip-db` 发布独立工作树中已验收的后端版本，供客户演示和人工测试。本次发布不表示整体UAT达到READY。

- API和Worker于香港时间2026-10-26 22:35:37重载，均online。
- 本地435个dist文件与线上SHA256逐一一致；额外文件仅原有`.htaccess`，其内容不变。
- 服务器内部与公网`/health/live`、`/health/ready`均正常；部署时Chromium和真实中文PDF环境自检通过。
- 生产`.env`内容及修改时间不变；没有执行migration、seed或修改正式工程参数、知识库和历史Snapshot。
- 发布源为`C:/Users/admin/.codex/worktrees/natural-consultation/lg-vicp/backend`。该版本最终全量3452通过、1跳过；lint、build、db:check通过。
- 主工作区并行采集工具及其工具列表测试不一致未纳入此次独立发布；没有部署App或B端静态资源。
- 发布前线上与当日上午发布文件一致，没有覆盖其他线上版本。独立回滚包保存在服务器`.bak/pre-ai-release-2026-10-26T14-34-14-867Z.tgz`。

## 核验与边界

[发布日志](evidence/2026-10-26-evening-release/deploy.log)、[前后文件及配置核验](evidence/2026-10-26-evening-release/release-summary.json)、[公网健康](evidence/2026-10-26-evening-release/public-health.json)。

演示对话另用与部署源码一致的独立H5、正式资料只读副本、真实DeepSeek Chat和实际报告Worker执行，不在生产创建演示方案或报告。具体演示结果与文档另存同目录`demo-retest`；健康检查本身不代替业务验收。

原有35/25mm绑定冲突、A2-2及A3-3疑点、产品正文缺项与产品自身R口径治理继续保留，不因发布而视为已修订。文件下载仍按用户要求排除。
