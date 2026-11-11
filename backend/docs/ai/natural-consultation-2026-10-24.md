# 小格日常咨询与资料兜底整改

本轮实现用户批准的日常推荐、通用错字提示、知识库产品连续咨询及改厚度追问。未部署、未推送 Git、未修改生产业务数据、历史 Snapshot 或已发布计算规则；生产报告免责声明模板仍未发布。本轮范围不包含文件下载修复。

## 已实现

- “保温好一点、别太厚”等表达保存为咨询偏好，先问用途、基层等必要信息，不制造 K/λ 限值或推荐结论。补充具体条件后由 Backend 继承有效偏好及用途；模型重复旧条件不会覆盖或丢失状态。
- 从当前有权读取的目录和知识库产品/体系名称生成名称建议，支持常见字形差异、漏字及字母相邻换位。先提示并让用户确认；多个近似名称就列出选择，不能擅自绑定身份。数字差异不当成错字处理。
- 名称确认只关联服务端刚展示的选项及当前会话，保留原数值、比较符、型号及来源范围；每次重新核验名称、来源有效性。模型不生成正式 ID。
- 产品介绍来自现有知识库，目录规格作为补充。支持介绍→参数→参数含义→相同参数的其他产品；“相同数值”与“也有这一参数”区分处理，保持材料层/产品当量的归属说明。
- 当前原表对象的只读追问重新核验来源与上下文，不要求先加入正式方案。改厚度只比较同构造、同基层、同来源口径的有效记录；没有可比记录时直接解释，保留原条件，不猜改善百分比。
- 恢复管理端“页面内容”及结构化定位、备注展示；缺少来源表头时仍显示中性待核文字，不用推断的工程列名替代客户原文。
- C端原表并排比较采用来源列名与符号；混合来源在行内保留各自表头，缺表头不默认写“主断面传热阻”或补R₀/K。
- 查看报告入口是单独的只读目标，经独立核验后按当前方案状态说明先设Final、先确认或点击生成入口，不只重复参数，也不升级为生成授权。

## 根因与约束

原来普通咨询状态、原表只读对象和正式候选分别传递，模型重新分类时容易遗漏原目标；产品续问又可能被错误解释为新查询。现在 Backend 持有有归属和时效的咨询状态与参数焦点，Semantic 只提供待校验的增量提案。用途和“尽量薄”偏好已经核验过的重复项由原状态继承，其余新条件仍须本轮证据。

品牌查询保留用户的名称范围；不能因一个配置别名把整个品牌替换成单一材料全名。用户确认的错字名称由 Backend 单独绑定。原有查询/数值置信度门槛没有提高或降低，来源、权限、Revision、Candidate、Final、Confirm、Snapshot 和报告授权保护继续执行。

不承诺所有陌生问法都可以直接执行。可确认的回答直接给事实；不确定的名称提供选项；关键条件有歧义时只问缺项；资料缺失或冲突说明具体原因与可继续的操作，不以宽查、猜值或自动确认兜底。

## 验证范围

使用隔离数据库/Redis前缀/报告对象前缀，正式工程 JSON 原样复制，源业务库只读。真实 Edge H5、实际 HTTP/SSE、已批准 DeepSeek Chat（受支持的 json_object，无严格 JSON Schema），无模型 Mock。CUA 入口在本机初始化失败后采用仓库现有 Playwright/Edge 方式执行真实页面输入与点击。

- 后端完整回归、定向复测、lint、build、db:check 均留存日志；最终统计见下方收尾记录。未将既有 expected fail 或跳过项算作通过。
- 管理端：110 文件通过、1 跳过；773 测试通过、1 跳过；typecheck、build 通过。日志：round-04/admin-tests.log、admin-build.log 及 round-06/admin-typecheck.log。
- App 自动测试168项通过，H5生产构建通过；证据：round-07/app-tests.log、app-build-h5.log。
- 自然查询→加入方案→Final→Confirm→Snapshot→PDF→真实三页页面预览通过。底层原始 K=0.2322、UI 三位小数显示0.232分别核验；未把显示精度当作工程值变化。最终证据：round-09/h5-flow.json、h5-flow.log、h5-flow-pdf.png；同一用户流程、其他用户读取快照/报告/预览链接的三项拒绝同时核验。
- 四组自然咨询16轮功能和兜底检查通过，包含实际查询状态及返回值核对：round-07/natural-review.json。
- 原始35问最终结果：26 PASS、9 PARTIAL、0 FAIL，详细逐轮结论见[natural-consultation-2026-10-24-uat.md](natural-consultation-2026-10-24-uat.md)。PARTIAL包括正式资料不足、35/25mm冲突、原图缺像素坐标，以及参考行没有独立计算规则版本；不计成全部通过。所有问题保持原文，记录真实失败及重试，HTTP/SSE 完成不直接判 PASS。
- 原始屋面53页与外墙原页加载复验通过；缺坐标时显示整页及明确提示，未伪造原图框选：round-09/h5-source.json、h5-source-wall.json。

测试基线使用独立 worktree（1f28ebe），仅复制本轮拥有的29个源文件，避免与另一任务的 public-library 改动交叉。全量结果只覆盖该明确基线及本轮改动，不冒充并行功能的集成验收。App 本轮无源码修改；真实 H5 复用现有 App，未做原生 Android/iOS 验收。

## 尚未解除的限制

- 35mm 分层参考行仍绑定25mm规格：展示两处原值及来源，只读参考，不能进入正式备选、Snapshot或PDF；需正式资料修订。
- A2-2厚度、A3-3 λ 等疑点按用户要求保留原值并标注，不改工程数据。
- 产品用途、优势、价格、寿命及标准结论超出现有知识库证据时不能作保证；部分正式记录尚未关联原图。
- VICP-CALC-1 已发布计算口径的既有 expected fail 保留；没有修改正式规则使其“通过”。
- 已批准的新版免责声明变更文件仍处于准备状态，生产模板未发布。

本轮不是 READY 上线结论。软件功能与资料冲突分开记录；需要生产发布、模板发布或正式资料修订时再按相应流程执行。

## 最终代码检查与复测记录

- 最终后端全量：283文件通过、1跳过；3354测试通过、1 expected fail、1跳过（总3356），退出码0。最终lint/AST、build、db:check均通过；证据为round-09/backend-*.log。
- 后端最终定向合同/表头/只读原页144项通过；管理端773项及App168项结果如上。所有源码与独立工作区的SHA256一致，清单29个源文件。没有以并行任务中的public-library变更冒充本轮测试基线。
- 轮次1至5保留了真实发现与修复过程，包括名称词表、只读参数投影、低置信名称确认、软偏好转具体条件时的错误分类及旧条件复述。
- round-06测试中出现登录未完成及队列连接中断，保留基础设施失败，不判业务通过。隔离DB已删除，随后按专用前缀补清13个Redis键并验证无残留（round-06/cleanup-verification.json）。后续独立重跑保留真实状态；未修改生产服务来迁就测试。
- round-07完整执行35问后发现比较表头及报告入口说明问题；最终round-09再次原样执行全部35问，并完成正式按钮闭环与跨用户拒绝验证。原始失败、复测、问题哈希和逐轮审计均保留。
- PDF三页逐页加载并目视核对：最终采用25mm、基层200mm、产品R=4、总R₀=4.3068、K=0.2322及Sheet1来源与冻结方案一致，没有把35mm冲突记录带入报告；第3页仍是现行生产模板的免责声明占位说明，未冒充新版已发布。工程内容核对与模板发布限制分别记录。放大核对首次脚本在登录导航尚未完成时超时，补齐首页就绪等待后重跑通过，保留首次失败。截图：round-09/pdf-page-1.png至pdf-page-3.png。
- 所有本轮隔离数据库和Redis专用前缀均已独立验证清理；最终生成的两个报告对象已按专用前缀清理。本轮4343/8895测试服务已关闭，临时登录凭据已删除；保留源码与脱敏证据供复核，不影响其他任务服务。最终环境记录见round-09/environment.json、cleanup-verification.json及finalization.json。

## 修改文件

本轮清单及最终 SHA256 见 `evidence/natural-consultation-2026-10-24/owned-source-sha256.json`。主要文件为：

- 新增：consultation-guidance.ts、consultation-name.ts、reference-adjustment.ts、reference-query-continuation.ts 及 consultation-guidance.test.ts。
- AI合同/状态/执行：ai-domain-semantic.ts、ai-domain-policy.ts、ai-domain-turn-decision.ts、ai-domain-turn-decision.service.ts及测试、query-need.ts、semantic-query.service.ts、ai-generation.service.ts、domain-clarification.ts。
- 产品/原表读取：product-knowledge-facts.ts、product-read.service.ts、product-continuation-review.ts、product-parameter-read.service.ts、reference-candidate-resolver.service.ts、confirmed-page-reference-read.ts、confirmed-page-comparison.ts及测试。
- 查询与规则：thermal/semantic-query.ts及测试、scripts/semantic-matching-exemptions.json。
- 管理端：KnowledgePageViewer.vue及测试、knowledge-thermal-labels.ts、package.json。
- 规则文档：Backend AGENTS.md、README.md、.cursor/rules/30-ai-and-reports.mdc、.agents/skills/lg-backend/references/ai-and-reports.md，以及管理端检查记录。
