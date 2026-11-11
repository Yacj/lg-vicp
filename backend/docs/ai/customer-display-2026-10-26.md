# 客户字段展示与报告管理修复验收（2026-10-26）

本轮完成 Backend、App 与 B 端的客户展示修改，以及专项自动测试和真实页面验证。**本轮未发布，不据此给整体系统 READY 结论。** 主工作区并行功能已保留，没有运行生产 migration、seed，未修改工程值、已发布规则或历史快照/PDF。

## 根因与修复

1. 内部身份和客户名称共用 constructionCode/schemeCode 等字段，旧说明又会将这些字段插入自然语言。新增统一客户名称投影，用于对话事实、候选/比较/确认卡片、冲突说明、报告内容和来源。正式身份仍用于授权、选择和来源绑定。**只有明确归属知识页的原图集编号保留展示**；热工模型即使有来源页，也不能把内部编码当图集编号。
2. 报告直接输出 UTC ISO、确认人 UUID 和方案快照 UUID。封面改为北京时间（UTC+8）、报告生成人和方案确认人姓名，移除上述可见标识。新确认/报告将姓名保存在已有冻结 JSON 中；不覆写历史载荷，旧记录缺少姓名时不以 UUID 代替。
3. 非方案/历史报告及 Word 直接展开原始 JSON，字段边界不一致。Backend 提供中文白名单客户内容，HTML/Word/PDF/B详情采用投影；App 历史正文优先采用服务器客户投影，保留旧接口兼容。旧 PDF 文件不会自动改变，需重新生成采用新版输出。
4. B 端菜单、页签和隐藏路由没有统一活动菜单归属。报告列表独立展示标题、摘要、生成人、来源项目或AI对话、状态、时间和操作；改用 B 端授权分页接口，不再一次拉取2000条后前端过滤。模板维护归报告设置。详情直接读取本报告已授权的文件信息，不借读 C 端会话附件；普通角色仍保留本人范围，原项目已发布保护保留。分享管理按报告读取本人创建的元数据，精确限制报告/附件目标，不返回冻结正文或其他人的链接，避免移除C会话读取时丢失原功能。
5. 实际页面发现“整体法”未匹配时，后端校验和模型未决字段走不同提示入口，仍会输出通用诊断。两处统一为按**原话证据及字段**描述缺项，保留原问题和既有条件，不执行扩大范围的查询，不补造模型ID。未增加针对某一句话的关键词/正则。

## 验证结果与证据

| 检查 | 结果 | 证据/边界 |
|---|---|---|
| 独立 Backend 全量测试 | PASS | 296文件、3418通过；另1预期失败和1跳过。见 backend-full-02.log。最终小范围展示补充后又做下列主工作区关联回归。 |
| 主工作区报告/方案/事实/来源关联回归 | PASS | 23文件、229测试；main-related-tests-02.log。 |
| 最终报告及分享边界回归 | PASS | 16文件、103测试；reports-final-regression.log，包含分享创建者、目标类型和无冻结内容校验。 |
| 澄清入口/策略/上下文回归 | PASS | 4文件、69测试；clarification-regression.log。 |
| App 最终全量测试 | PASS | 175/175；main-app-tests-03.log。 |
| B端全量测试及环境重试 | PASS（含重试） | 750测试先通过，4文件因工作进程启动超时未运行；随后4文件27测试通过，合计777通过、1跳过。保留 admin-tests-02.log / admin-worker-retry.log。最新报告/API/导航相关47项再次通过（main-admin-targeted.log）。 |
| Backend lint/build/db check | PASS | main-backend-lint-final.log / main-backend-build-final.log / main-dbcheck-final.log。 |
| App 类型检查/H5构建/修改文件lint | PASS | main-app-types.log / main-app-build-03.log / main-app-lint-04.log。 |
| B端类型检查/构建/详情lint | PASS | main-admin-types-final.log / main-admin-build-final.log / admin-final-lint.log。 |
| DeepSeek真实HTTP/SSE查询→选择→Final→确认→报告 | PASS | round-03/display-flow.json、display-flow-result.json；自然语言查询和Final，正式API确认、冻结姓名及生成PDF。没有预设Semantic JSON。 |
| C令牌访问B报告列表 | PASS（正确拒绝） | 按真实 success:false、业务error.code=403判断。旧断言仅期待HTTP403失败的原日志保留；没有修改业务保护。 |
| H5真实历史恢复/卡片/报告入口/预览翻页 | PASS | 从历史打开上述已确认会话，显示“热阻整体计算”，点击生成、查看报告、预览PDF，第1/3、2/3页实际可打开。见 http-sse.ndjson、H5-pdf-preview.png。确认步骤由真实HTTP完成，不能声称该次CONFIRM也由UI按钮完成。 |
| B端真实报告列表与详情 | PASS | 正常管理员登录；实际可看到H5隔离用户姓名、K=0.2322、UTC+8时间、所属AI对话；详情没有原始技术JSON面板。B-report-list-final.png。 |
| 模板菜单归属 | PASS（导航专项） | 设置→模板维护后面包屑为“报告管理/报告设置/报告模板”。隔离服务未挂载模板管理接口，模板列表数据加载404是测试环境边界；本轮不把模板维护数据操作计为真实通过。原模板接口未改。 |
| 真实生成PDF正文及排版 | PASS | round-03/display-report.pdf 共3页，Poppler渲染verified-pdf-1/2/3.png逐页检查，中文、表格正常；无VICP-OVERALL/LAYERED、无UUID、无确认人标识/方案快照字段，姓名和UTC+8时间可读，R=4、R₀=4.3068、K=0.2322保留。pdf-display-audit.json。unpdf图像渲染器出现的方框是其字体兼容问题，实际PDF和Poppler/真实H5阅读正常。 |
| 未匹配名称的真实自然澄清 | PASS | 修复前两种提示失败保留；最终真实DeepSeek HTTP/SSE输出具体待确认的“整体法”，无内部编码。clarification-live-result.json、clarification-current-backend-evidence.json证明mutation=NONE、原问题保存、未扩大执行范围。 |

以上证据位于 `evidence/customer-display-2026-10-26/`。UI使用独立工作树、隔离数据库和真实已发布资料副本；正式上游DeepSeek接口。最终改动已逐文件集成回主工作区，主工作区再次通过关联测试和构建。完整文件清单与SHA见 `evidence/customer-display-2026-10-26/changed-files.md` / `final-changed-files.json`。备份移到该目录 `backup-location.txt` 所指位置，避免备份测试文件被Vitest误收集；原失败日志保留。

## 保留事项与发布边界

- 本轮没有重新执行原始35问整套；此前35问仍含PARTIAL，不将这次展示专项改为全量上线通过。
- “整体法”等未能唯一绑定的自由称呼仍需确认可核验名称。这次解决的是具体、友好的澄清和不扩大查询范围，不增加未经批准的目录别名或猜测身份。
- 35mm参考行与25mm规格冲突、A2-2及A3-3原资料疑点、产品正式介绍资料不足等外部资料问题继续保留。冲突资料可以只读说明，不能进入正式确认/PDF。
- 旧会话原回答和旧PDF不追写替换。新版本发布后新生成的回答/文件采用新版展示；后端内部ID、Snapshot、来源、版本、Revision和权限继续存在。
- 文件下载功能本轮未改。实际测试的PDF读取成功，不据此宣称所有OSS问题已解决。
- 430px视口设置未在当前内置浏览器实际生效（实际innerWidth为1574），不将该次操作计为手机尺寸验收。截图为真实桌面H5预览。
- 三端代码需配套发布。报告模板版本/审核/发布规则保持；本轮不重新发布模板。尚未进行本轮生产部署与生产烟测。
