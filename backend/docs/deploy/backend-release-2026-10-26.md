# 后端发布记录 2026年10月26日

已按用户明确指令，将本轮已测试的AI修复发布到线上供人工测试。本次发布不代表最终UAT为READY。

- 命令：`pnpm run deploy --skip-db`。独立工作树为 `codex/ai-release-2026-10-26`；基础提交 `1f28ebed61a5684a19e6593297b23e85e1afed7e`，包含未提交的已测修复。
- 服务重载时间：2026-10-26 09:40:06（香港时间）。API与Worker均online。
- 430个dist文件与线上SHA256全部一致；线上额外文件仅既有`.htaccess`，其内容保持不变。
- 内外网`/health/live`、`/health/ready`均HTTP 200且业务success=true；报告环境真实中文PDF自检通过。
- `.env`内容及修改时间不变；未执行migration、seed、正式计算规则改写或历史快照更新；未部署App和管理后台。
- 独立回滚包及前后状态已保留于`evidence/2026-10-26-backend-release/`。

## 验证范围

发布前独立工作树65个后端文件指纹与已测版本一致。此前Backend全量测试3410通过、1个既有expected fail、1个跳过，lint、构建和迁移合同检查通过。本次重新构建并执行部署环境与健康检查，没有重跑全量单测。原始固定35问已在真实H5、DeepSeek与隔离资料副本执行，含PARTIAL；公网健康检查不能代替完整线上业务验收。

35mm参考行绑定25mm规格、正式计算V1历史口径差异、产品正文缺项与少量自然追问/原页定位不足保留。并行公开文库任务的未验收代码未包含在本次独立发布中。

## 证据

- [发布日志](evidence/2026-10-26-backend-release/deploy.log)
- [文件与生产配置核验](evidence/2026-10-26-backend-release/release-summary.json)
- [公网健康检查](evidence/2026-10-26-backend-release/public-health.json)
- [线上版本基线核验](evidence/2026-10-26-backend-release/production-baseline.json)
