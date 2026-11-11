# 构造自然对话修复与 H5 复测

本轮针对外墙、屋面、女儿墙和架空楼板的真实对话修复 Backend，代码已同步到主工作区，未部署、未修改生产资料。本文是技术复测记录，不是所有构造均可出报告的承诺，也不替代固定 35 问的最终 UAT。

## 修复内容与根因

| 问题 | 根因与修复 |
| --- | --- |
| 厚度追问变成 λ/K/R 澄清 | 中文长度与英文品牌连写破坏单位边界。修复通用长度归一，保留原话证据，不增加针对问句的关键词规则。 |
| 平屋面结果混入坡屋面，修正后又漏查旧表 | 复合部位只保留父级；旧确认表没有独立坡平字段。完整保留坡平限制，旧表仅按完整、已确认的正式构造标签作只读投影，v2 缺字段仍不猜。 |
| 新的使用部位被套用普通外墙/屋面 | Backend 保留本人、同端、同项目及原始 24 小时时效内的使用部位。未核验适用范围时说明需要节点或做法依据，不授权正式选用、计算和报告。产品参数阅读与计算缺参帮助仍可继续。 |
| 正确查询被重复的旧部位证据拒绝 | 模型把历史部位回填为本轮新证据。Backend 继承已核验的相同部位，不采纳这类重复回填，也不刷新其时效；新部位仍校验原话。 |
| “用可以选的那套，先准备报告”断链 | 生成报告授权、选择目标和引用身份混在一起。分别复核操作，向引用层提供正式候选与对话资料的用途；身份绑定、来源和 Revision 仍由 Backend 重验。准备报告不等于确认快照或授权生成文件。 |
| 请求报告反复要求重说条件 | 操作澄清误建工程参数 pending；执行前清理读取状态后，缺快照提示又丢失了“已看原表”的显示背景。区分操作与工程查询，并用只供显示的背景解释实际缺项，不参与授权。 |
| 尚无计算记录时无法回答“缺什么才能算” | 原流程过度依赖已有计算；模型把缺项帮助误作输入全空的立即计算。增加独立只读目标核验，清理只属于运算提案的缺参 unresolved，不从历史补参数，不编造 K，不授权实际计算。 |
| 摘要出现上游 HTTP 400 | 摘要仍走严格结构化方式。改为 DeepSeek 支持的 JSON-object，Backend Zod 校验后才写状态。 |
| 回复露出内部映射备注、开场信息采集过长 | 后端回答过滤内部提取字段说明，保留工程备注和疑点；已知部位的选型开场只询问缺少的基层。 |
| 超时被说成“用户问题没理解” | 区分服务未完成与语义歧义；保留已核验的部位保护及已有 pending，不把超时当作新查询或授权。 |

补充修复了三项产品追问的共同原因：

- 用户在计算等其他目标中提过的唯一目录产品名，以紧邻本人原话作为只读名称线索；Service重新回读同会话、端、项目、时效和最新消息。名称线索与实际产品读取分开，不能把含数值、型号或多产品的旧需求缩成无条件名字。
- 产品读取新增独立 `specThickness`，复用原严格长度与比较符校验。已明确的25mm不丢失，修改到35mm时仅替换厚度，不被旧产品范围合并覆盖；重复同一厚度只看λ时保留已有效的长度证据。
- 目录只保留符合板厚的已发布同产品规格；知识参数在名称合组之前，按同一版本、原页、构造、材料层及其匹配厚度筛选，不能混进同名其他厚度的λ或α。原表档位与供货规格仍分别说明。

未知使用部位的回退根据开场、补条件或正式报告目标提供对应帮助，保留资料边界。未改公式、发布数据、Snapshot 冻结、权限、正式确认或报告授权。文件下载按用户要求不修复、不计本轮通过。

## 真实 H5 证据

使用 `127.0.0.1:8895` H5、真实 DeepSeek Chat HTTP/SSE 和隔离数据库/队列/OSS 前缀。没有预填正确 Semantic JSON。资料是 2026-10-26 的只读副本，不能据此声称已核对当前生产库全部新增或修订资料。

| 场景 | 最新核验事实 | 证据 |
| --- | --- | --- |
| 外墙 | 自然查询 → 选择 → Final → 按钮确认 → Snapshot → PDF → 真实预览已完成；开场另作增量复测，不再重问部位。 | `repair-round-06`、`repair-round-08/WALL-1-answer.ax.txt` |
| 屋面 | 平屋面、120mm 基层、25mm 档位完整保留；展示命中不混入坡屋面。只读资料无法出正式报告时解释缺项，连续请求不再退回询问“入口还是生成”。 | `repair-round-08/ROOF-*-answer.ax.txt` |
| 女儿墙 | 不再把 25毫米VICP 当作性能目标；保留女儿墙需求，不因补厚度而套用普通外墙方案。当前副本缺少可核验的适用做法，属于资料边界。 | `repair-round-08/PARAPET-*-answer.ax.txt` |
| 架空楼板 | 原4轮重放完成：缺适用构造时不套外墙/屋面；可只读解释缺少的完整模型、层参数和边界条件。接着可查25mm板材参数、换35mm、只看λ。 | 原4问与25mm追问见 `repair-round-12`；35mm变更见 `repair-round-13`；λ续问见 `repair-round-14` |

外墙报告：`08d9396f-3c6e-4120-8200-862888053eeb`；对应确认快照 `4ed7c576-dc26-46ea-b734-7bbbee0374e4`。真实报告请求携带该 Snapshot，任务状态 READY、未发布。人工预览确认基层 200mm、板厚 25mm、产品 R=4、总热阻 4.3068、K=0.2322，与确认响应一致，六层材料未串行。姓名、北京时间和免责声明可见。这里的 READY 仅是文件任务状态。

预览证据：

- [报告首页](evidence/construction-h5-2026-10-27/repair-round-06/WALL-pdf-cover.png)
- [参数与分层](evidence/construction-h5-2026-10-27/repair-round-06/WALL-pdf-parameters.png)
- [免责声明](evidence/construction-h5-2026-10-27/repair-round-06/WALL-pdf-disclaimer.png)

基线 4 组、15 轮原问及修复过程中的 FAIL/PARTIAL 均保留在 [证据目录](evidence/construction-h5-2026-10-27)。`semantic.ndjson` 保存决策，`http-sse.ndjson` 保存真实接口，`upstream-requests.json` 保存模型输出及状态，AX 文件保存页面展示。第 08 轮楼板第 2 问发生真实 TimeoutError；没有记为业务通过。随后本地服务和测试页中断，补采时沿用同一隔离库，不修改旧消息。

新发现的失败也保留原样：第10轮产品省略名称失败，第11轮计算缺项说明仍泛化，第12轮改35mm被旧厚度覆盖，第13轮重复35mm只看λ被二次归一误拒。分别修复后在真实H5复测，最终证据不能覆盖这些历史失败。

## 自动检查

- 主工作区 Backend 全量：**3602 PASS、0 FAIL、1 SKIP**，见 `main-complete-suite.json`。随后板厚变更和重复厚度证据的最小增量修复，执行关联回归 **190 PASS**，见 `product-thickness-final-tests.log`；没有把增量测试次数加进全量通过数。
- 产品只读指代测试覆盖同人/端/项目、时效、最新消息、多产品歧义、旧数值/型号拒绝、Service失效回读、厚度变更、边界及不同来源参数隔离；正式动作、计算和报告权限回归保留。
- 主工作区语义 AST、TypeScript、构建通过，见 `main-final-verified-lint.log`、`main-final-verified-build.log`。
- `db:check` 通过，无 migration。本轮未修改 App 代码；H5 为真实交互验证，不声称重跑了全部 App 自动测试。
- 唯一跳过项为“实际图集 PDF 回归：拒绝 CAD Outline，从目录页解析真实 TOC，并正确映射 pageLabel”。不能将其计作 PASS。

## 独立事实核对与逐轮结果

[业务不变量核对](evidence/construction-h5-2026-10-27/business-invariants.json) 11项通过：确认Snapshot与实际PDF请求同一身份；楼板对话没有误建正式方案或报告；缺参帮助没有捏造K值；25mm/35mm筛选确实进入最终查询；每条展示参数重新回读隔离库的当前确认原页，核对版本、Revision、构造、材料层、厚度和值。不是只凭HTTP200或文件存在计通过。

[逐轮原文与回答](evidence/construction-h5-2026-10-27/turn-results.json) 记录原15问及3个关联追问，累计复测 **10 PASS、8 PARTIAL、0最终未修软件FAIL**。PARTIAL表示缺少该用途的正式适用资料或方案准入，安全回退行为已验证，并不代表这些场景能出正式报告。该结果来自各次修复后的实际轮次，**不是最终同一版本一次18问全跑，也不是固定35问**。同时间戳的旧采集数组不保证角色顺序，因此按同会话Semantic原话证据和页面记录对应，不按数组相邻猜配对。

## 交付范围与未完成项

代码清单与同步哈希见 [repair-source-files.json](evidence/construction-h5-2026-10-27/repair-source-files.json)。保留主工作区其他任务的改动，特别是项目记忆的用户隔离上下文。长期约束同步于 AGENTS、README、Backend skill reference 和 Cursor rule。

当前不出整体上线 READY：本轮没有完整重跑固定 35 问，没有刷新为当前生产全部资料，也不能用墙体方案证明女儿墙或楼板适用性。屋面等只读资料若要成为正式方案，需要按既有审核与准入流程补齐适用构造、规格绑定和计算依据。旧副本中的疑点与冲突原值保留，本轮没有以软件改写资料来凑通过。


## 对话执行清单

| 场景 | 问题原文 | 结果 | 证据轮次 |
| --- | --- | --- | --- |
| WALL-1 | 客户家里外墙准备做保温，想薄一点但保温好些，你能帮我选一套吗？ | PASS | repair-round-08 |
| WALL-2 | 墙是200毫米钢筋混凝土，想用咱们的VICP板，先看25毫米，帮我找能选用的做法。 | PASS | repair-round-06 |
| WALL-3 | 就用资料齐全、可以选用的那套25毫米方案，帮我准备报告，我先核对一下。 | PASS | repair-round-06 |
| WALL-4 | 好，就按这套25毫米的方案定下来。 | PASS | repair-round-06 |
| ROOF-1 | 顶楼夏天很热，想给屋面做保温，你们资料里有能参考的做法吗？ | PASS | repair-round-08 |
| ROOF-2 | 是平屋面，混凝土楼板120毫米，先看25毫米的，保温参数和每一层用了什么给我看看。 | PASS | repair-round-08 |
| ROOF-3 | 我只看平屋面，就刚才第57页正置、25毫米的那套，能整理成报告吗？ | PARTIAL | repair-round-08 |
| ROOF-4 | 现在生成这套屋面方案的PDF报告。 | PARTIAL | repair-round-08 |
| PARAPET-1 | 客户想给屋顶那圈女儿墙做保温，你帮我看看咱们的板子怎么选？ | PARTIAL | repair-round-08 |
| PARAPET-2 | 女儿墙是200毫米混凝土的，先帮我找25毫米VICP板对应的资料，看看有没有能用的做法。 | PARTIAL | repair-round-08 |
| PARAPET-3 | 我说的都是厚度，墙厚200毫米，板厚25毫米。我想知道这套能不能用在女儿墙上，能不能给我一个方案。 | PARTIAL | repair-round-08 |
| FLOOR-1 | 一楼下面是架空的，冬天脚底凉，想在楼板下面做保温，有可以参考的方案吗？ | PARTIAL | repair-round-12 |
| FLOOR-2 | 是120毫米混凝土楼板，保温板先看25毫米，帮我找楼板下面保温的对应资料。 | PARTIAL | repair-round-12 |
| FLOOR-3 | 确认是钢筋混凝土楼板，其他条件不变。这种楼板下面保温，现在有没有能选用的方案，可以出报告吗？ | PARTIAL | repair-round-12 |
| FLOOR-4 | 就咱们的VICP复合保温板。按刚才这个架空楼板，能算传热系数吗？如果缺条件，告诉我缺什么。 | PASS | repair-round-12 |
| FLOOR-5 | 那先不选方案，给我看看咱们25毫米板材本身的参数。 | PASS | repair-round-12 |
| FLOOR-6 | 那换成35毫米的，参数给我看看。 | PASS | repair-round-13 |
| FLOOR-7 | 只看35毫米的导热系数。 | PASS | repair-round-14 |

## 修改文件清单

以下为本轮源码与测试文件；四份持久合同文档及本文同步更新。主工作区其他任务的改动另行保留，未覆盖。

- `src/shared/length-notation.ts`
- `src/modules/thermal/semantic-query.ts`
- `src/modules/ai/query-need.ts`
- `src/modules/ai/ai-conversation-state.service.ts`
- `src/modules/ai/calculation-read-goal.ts`
- `src/modules/ai/ai-domain-turn-decision.service.ts`
- `src/modules/ai/ai-domain-policy.ts`
- `src/modules/ai/conversation-calculation.service.ts`
- `src/modules/ai/report-next-step.ts`
- `src/modules/ai/solution-advice.service.ts`
- `src/modules/ai/solution-report.service.ts`
- `src/modules/ai/ai-generation.service.ts`
- `src/modules/ai/construction-use.ts`
- `src/modules/ai/ai-domain-semantic.ts`
- `src/modules/ai/ai-domain-turn-decision.ts`
- `src/modules/ai/construction-flow.test.ts`
- `src/modules/ai/solution-advice.service.test.ts`
- `src/shared/reference-annotations.ts`
- `src/modules/knowledge/knowledge-test-reference.ts`
- `src/modules/knowledge/confirmed-page-facts.ts`
- `src/modules/knowledge/confirmed-page-facts.test.ts`
- `src/shared/legacy-confirmed-page-scope.ts`
- `src/modules/ai/thermal-answer-validation.ts`
- `src/modules/ai/solution-report.service.test.ts`
- `src/modules/ai/ai-domain-turn-decision.service.test.ts`
- `src/modules/ai/customer-advice-narrative.ts`
- `src/modules/ai/solution-action-semantic.service.ts`
- `src/modules/ai/solution-action-semantic.service.test.ts`
- `src/modules/ai/product-read.service.ts`
- `src/modules/ai/product-read.service.test.ts`
- `src/modules/ai/product-subject-context.ts`
- `src/modules/ai/product-subject-context.test.ts`
- `src/modules/ai/product-thickness-filter.ts`
