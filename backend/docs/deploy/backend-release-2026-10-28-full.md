# 后端全量发布记录｜2026-10-28

**DEPLOYED。** 按用户明确要求，从`D:/work/lg-vicp/backend`当前完整主工作区执行`pnpm --config.verify-deps-before-run=false run deploy --skip-db`，重新构建、上传并重载API和Worker。仅发布Backend。

核验458个构建文件全部与生产SHA256一致，456个非测试TypeScript实现文件均有编译产物；实际697个接口操作与新构建合同一致，40项只读业务和端权限检查通过。内外网live/ready均200且success=true，中文字体和真实PDF环境自检通过。

## 实际更新与数据库边界

发布前旧本地产物与线上一致；重新编译当前源码后，发现并发布了4个有差异的产物：用户资料路由/服务、项目服务/路由。因此不能仅凭发布前旧dist一致就断言当前所有源码已经上线。

当前源码全量包含AI、知识库、热工、方案、报告、用户、项目、文件、采集、公开文库、工作台及其他已注册模块。本轮没有修改业务实现，也没有把已知自然对话缺陷标成修复。

迁移头均为0056，生产迁移历史与上次发布一致；不存在本次需要应用的新迁移。保留旧历史记录，不补写旧迁移或重跑业务seed。正式配置、模型、Prompt、工程参数、知识资料和模板等受保护指纹保持不变；`.env`内容及mtime、`.htaccess`保持不变。

发布期间快照整体指纹发生变化，初次核验如实失败并保留`after-initial.json`、`release-summary-initial.json`。随后只读比较发布前数据库备份与当前`solution_snapshots`的完整COPY行：备份0条，当前新增1条，确认时间北京时间13:59:45；没有删除或修改历史行。没有恢复数据库或回写快照来消除差异。

## 检查与备份

- lint及语义AST检查通过；9个关联测试文件、112项测试通过。
- 构建期间764个源文件及构建配置保持一致；全部实现编译，458个产物逐文件校验通过。
- API、Worker均online；B_ADMIN/C_APP/PC_AI与匿名权限边界核对通过；工作台无不可用分区。
- 发布前代码备份：`/www/wwwroot/lgapi.zblack.cn/.bak/pre-full-release-2026-10-28T05-57-25-466Z.tgz`。
- 发布前数据库备份：同目录`pre-full-release-db-2026-10-28T05-57-25-466Z.dump`，2,233,999字节。

证据目录：[2026-10-28-full-backend-release](evidence/2026-10-28-full-backend-release/)。以`final-verification.json`、`snapshot-history.json`和`routes.json`为最终核验依据；初始整表指纹差异保留，不改写为“原本全部相同”。

本次没有发布B/C静态资源，没有重新跑生产完整自然对话UAT，不给READY结论。用户随后指定的8955d936会话审计发现资料风险续问和方案采用说明仍有缺陷，另见对应审阅记录。
