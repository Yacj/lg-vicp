# Backend、B端及C端H5发布记录

2026-10-27 首次发布；2026-10-28 补充C端全屏资料说明并完成发布后核验。根据用户“全部发布上线”及后续B/C表格反馈执行。本记录说明部署、资料展示修复及本轮验证范围，不代表完整UAT达到READY。

## 发布结果

| 端 | 线上入口 | 结果 |
| --- | --- | --- |
| Backend | https://lgapi.zblack.cn | pnpm run deploy --skip-db完成；API、Worker均online；458个构建文件SHA256与线上一致 |
| B端 | http://lgadmin.zblack.cn | 2675个构建文件校验一致；入口及14个直接引用脚本/样式公网200且哈希一致 |
| C端H5 | http://lgapp.zblack.cn | 125个构建文件校验一致；入口及3个直接引用脚本/样式公网200且哈希一致 |

发布源为D:/work/lg-vicp当前主工作区，包括已有采集、公开文库、项目、工作台等模块。没有用较早的隔离AI工作树覆盖主工作区。只发布H5，没有打包原生App或提交小程序、应用商店；本轮未提交或推送Git。

后端公网live/ready均200且success=true；服务内健康检查通过。按线上实际注册合同核对696个操作，并执行40个只读业务与权限边界检查，全部通过。B_ADMIN/C_APP/PC_AI及匿名访问边界未放宽。工作台7/30天insights不含不可用分区。

证据：本目录[evidence/2026-10-27-all-clients-release](evidence/2026-10-27-all-clients-release/)。重点文件为release-summary.json、routes.json、public-api-health.json、frontend-published.json、frontend-public-checks.json、source-stability.json。

## 本轮修复

### B端知识库

- 原因：B端读取原确认语义字段，未使用Backend已经核对过的原表显示列和单列热阻布局；“页面内容”“识别结果”又展示不同投影。
- 页面仅保留“页面原图”“页面内容”。有可读模型时优先使用同一模型；缺模型时保留原文兜底。授权审核信息收进“识别核对信息”，不删除管理能力。
- 列名、符号、单位、分组采用按整份确认内容指纹匹配的原表映射，保留“外墙主断面”“板材主断面”等客户原稿名称。原表物理单列热阻不升级为工程上的完整产品热阻。参数值、层、档位、来源和Revision均保留。
- 不新增“识别提示”列；具体问题放表外。页码不同于物理页序，展示时分别处理。
- 正式知识库79页中78页有构造表，78页都有原表显示映射；第36物理页没有构造表，继续原文/原图兜底，不宣称有结构化表格。

主要文件：admin-web/src/types/knowledge-page-render.ts、src/utils/knowledge-thermal-labels.ts、knowledge-construction-table.ts、components/business/knowledge/ThermalOptionTable.vue、KnowledgePageViewer.vue、KnowledgeStructuredContent.vue及相关测试、来源夹具。

### C端表格与参数回答

- 原因：提示分散在前端表格、来源页、构造属性、Backend产品参数和只读比较回答中。仅改前端不能清理后端生成的Markdown表格。
- 表头沿用客户原表，移除“源文待核”“语义待核”“原表待核对”等笼统标签。未提供完整表头时采用中性参数名，在表外说明原表信息不全，不猜符号或热阻含义。
- 档位、构造有具体问题时，显示对应构造/厚度及实际问题；产品参数表在来源格标“见说明N”，表外列对应来源和具体问题。不会隐藏190mm厚度、λ=0.0012等资料疑点，也不会制造修订值。
- 缺页码、未确认印刷页码、防水等级或基层厚度分别明确说明缺少哪项，不用“待核”代替解释。缺值仍为“—”；来源、数值、身份、后续参数焦点不变。
- 全屏表格也保留页面的具体资料说明。对Backend生成的识别诊断作显示投影：重复的逐档热阻说明按真实构造和厚度合并，基层、防水等级分别具体说明，不显示字段填null或自动同步过程。未知业务备注与实际参数疑点保留；内部页码订正记录不重复展示，来源区继续采用Backend返回的印刷页码及验证状态。未修改原识别数据或审核结果。
- 已经保存的历史回答正文不批量改写；新回答采用新呈现。前端不对自由回答做关键词替换。

主要文件：app/src/utils/thermalSourceLabels.ts、referencePage.ts、referenceAnnotations.ts、aiAgentUi.ts；components/ai/ThermalPageTable.vue、ReferencePageViewer.vue、AiAnswerReferencePage.vue、AiReferenceAnswer.vue；pages/reference-table/index.vue、knowledge-source/index.vue。Backend：src/modules/ai/product-parameter-presentation.ts、confirmed-page-comparison.ts、product-answer.ts、reference-page.ts；src/modules/knowledge/knowledge-test-reference.ts及相关测试。

### 工作台实际SQL问题

发布核验发现insights接口虽然200，aiUsage分区实际因PostgreSQL42803不可用。根因为两次构造时区分桶SQL产生不同占位符，分组表达式不能与选择列对应。workbench.service.ts两个分桶查询改为显式bucket别名并按别名分组。未改变统计范围、权限或时区。

在独立临时PostgreSQL数据库中应用现有57条迁移后，验证7/30天、本人/他人/删除记录、角色、跨上海日期边界及不可用状态等5项检查；结束后临时库已清理。正式数据库没有执行迁移。

## 验证范围及真实记录

| 检查 | 结果及边界 |
| --- | --- |
| Backend发布初始基线 | lint通过；309测试文件通过、1跳过；3603通过、1既有expected fail、1跳过 |
| 工作台修复 | lint、14项关联测试、真实SQL5项及构建通过 |
| 最后C展示修改 | lint、11个测试文件114项、部署时构建通过；未重复全量3603项 |
| B端初始基线 | 类型检查、114个文件813项通过；1文件/1项既有跳过 |
| B端知识库最终修改 | 类型检查、6个文件38项关联测试通过；源文件一致的隔离副本构建成功；未重复813项 |
| C端最终修改 | 类型检查、180项测试、production H5构建通过；配置指向正式API。完整测试文件集合限制并发4、单项超时60秒，未减少文件或放宽断言；新增资料说明相关测试独立21项亦通过 |
| B端原表页面 | 正式只读接口抽取物理页1/5/33/77；真实当前组件浏览器检查1/33/77，单表单内容入口及原列名正确 |
| C端原表页面 | 正式已授权接口资料驱动当前ThermalPageTable组件只读预览，最终浏览器检查1/3/6/33/77；表头正确，无内部审核标签，190mm及λ=0.0012的实际问题与原值保留，见c-table-final-ui-checks.json |
| 部署后 | 文件哈希、主源码稳定性、40项接口/权限、内外网健康及两端入口资源检查通过 |
| 正式H5浏览器 | 2026-10-28内置浏览器直开正式C端报ERR_HTTP_RESPONSE_CODE_FAILURE；同一入口的独立HTTP及资源哈希通过。没有绕过浏览器安全机制，不能把这项记PASS |

组件只读预览不等同于登录后的完整H5对话；C预览的scroll-view仅使用测试容器，不作为uni-app实际滚动交互通过的依据。本轮没有重新跑原始35问或完整DeepSeek/SSE→Snapshot→PDF流程。此前真实演示与PDF证据仍按原记录及PARTIAL保留，不由这些自动测试升级为全部通过。

首次B端测试发现WorkbenchHero原生button不符合项目UI规则，已换为原有TDesign按钮。随后主目录构建遇到Windows生成components.d.ts写文件错误；使用源文件一致的副本构建，验证561个非生成源码文件无差异。首次失败日志保留。B端页面实测另发现多余“识别提示”列，移除后重新运行38项及构建。

C端修改期间，测试中与新表头冲突的旧文案断言已更新；参数数值、筛选、来源和身份断言保留，新增具体资料问题、缺页码、UNKNOWN范围与输入不变检查。失败的两次日志保存在backend-c-copy-attempt1/2.log，没有把失败结果记为通过。

## 数据与回滚

最终Backend发布前备份：

- /www/wwwroot/lgapi.zblack.cn/.bak/pre-full-release-2026-10-27T14-15-12-071Z.tgz
- /www/wwwroot/lgapi.zblack.cn/.bak/pre-full-release-db-2026-10-27T14-15-12-071Z.dump

最终前端备份目录：/www/wwwroot/lgapi.zblack.cn/.bak/frontends-2026-10-28T01-16-19-349Z，其中admin.tgz、app.tgz。更早基线备份及中间发布证据继续保留。最后一次更新只补充C端代码，B端发布文件哈希保持一致。

前端先验证暂存文件，再写资源，最后原子切换入口；保留旧哈希资源供已打开的会话继续使用。Backend .env内容/mtime、.htaccess和B/C .user.ini哈希均不变。正式资料、规则、Snapshot和模板等受保护数据指纹发布前后相同；新增迁移0、seed0，无生产资料修订或模板发布。

## 仍有边界

文件下载不计本轮通过；35mm参考行绑定25mm规格等原资料冲突仍只读说明，不能进入正式方案及报告。部分自然问法和演示备用路线仍有PARTIAL，详见原演示实测说明。不得把本次三端部署成功描述成完整上线验收READY。
