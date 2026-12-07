import { customerQueryIdentityFeedback } from "./query-validation-feedback.js";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { normalizeEntityText } from "../thermal/thermal-query-state.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";
import { parseThermalLookupMessage } from "../thermal/thermal-lookup-mode.js";
import { parseExplicitTargetK } from "../selection/selection-target-k-parse.js";

const AFFIRMATIVE_REPLIES = new Set(["是的", "是", "对", "对的", "没错", "确认", "好", "可以", "嗯", "是的介绍"]);
/** 意图没对齐时的兜底。点名还缺的城市、地区和传热系数，方便继续推荐。 */
export const recommendationFallback = "为了给您更好的推荐，请补齐以下条件：项目所在城市、居住还是公共建筑、外墙或屋面要做到多少传热系数。";

const RESISTANCE_CONFIRM = /是不是传热(?:阻|系数)/;
/** 只给数字时先确认是不是传热系数；确认后只问当量或分层，不再重复问数字。 */
export function resistanceDialogueTurn(message: string, earlier: string[]): string | null {
  const text = message.trim();
  const last = [...earlier].reverse().find(item => item.trim()) ?? "";
  if (RESISTANCE_CONFIRM.test(last) && confirmsHeatTransferCoefficient(text))
    return "好的，传热系数记下了。接下来按当量计算，还是分层计算？";
  /**
   * 已指名指标就不再反问。
   * `K` 是行业里最常用的写法（「外墙 K 不超过 0.30」），旧规则只认「传热系数/热阻」，
   * 于是每次都要多问一句「0.30 是不是传热系数」，客户照原话答不上来就卡死在第三步。
   */
  // 「K 改成 0.35」这类改写指令同样是明确指标，不能再反问「是不是传热系数」——
  // 否则条件已经改好了，回复还在确认，客户会以为没听懂。
  const named = /传热阻|传热系数|热阻|导热系数/.test(text) || parseExplicitTargetK(text).length > 0
    || /[Kk]\s*(?:值|要求|改成|改为|调到|调整为|不超过|小于|≤|<=)/.test(text);
  const numbers = describeNumberRoles(text).filter(number => number.role === "UNKNOWN" || number.role === "THERMAL_TARGET");
  /**
   * 上一句如果是系统自己在问「传热系数要求是多少」，客户答一个数字就是答案，
   * 再反问一遍等于没听懂。只有上下文不明（系统在问别的）时才需要确认。
   */
  const askedKBefore = /传热系数[^。？\n]{0,14}(多少|要求|呢|是)/.test(last);
  // 上一句刚列过「这几套里的哪些」，客户回一个 1/2 是选序号，不是报传热系数
  const answeringSystemList = /这几套里的哪些|可以选这几套/.test(last) && /^\s*\d{1,2}\s*$/.test(text);
  if (answeringSystemList)
    return null;
  /**
   * 「改成0.30」是明确改值，不是含糊报数。
   * 这里直接放行交给条件吸收去处理，否则会被自己反问「这个 0.30 是不是传热系数」。
   */
  if (/改成|改为|调整成|调成/.test(text) && /\d/.test(text) && !/[ⅠⅡⅢⅣ]型/.test(text))
    return null;
  /**
   * 小数形式的数值（0.15 / 0.4 / 0.35）基本就是传热系数：
   * 客户不会用小数报楼层、面积或厚度。以前一律反问，客户答完「是」才继续，
   * 中间白白多一轮；答得不巧还会卡住。
   */
  const looksLikeK = /(?:^|[^\d])([01](?:\.\d{1,3})?)(?:[^\d]|$)/.test(text) && !/mm|毫米|平方|平米|层|米/.test(text);
  // 「1和2型有什么区别」里的数字是型号序号，不是传热系数
  const comparingTypes = /区别|差别|不同|差异|差在哪/.test(text) && /\d|[ⅠⅡⅢⅣⅤ]/.test(text);
  if (!comparingTypes && numbers.length === 1 && !named && !askedKBefore && !looksLikeK && !/当量|分层|mm|毫米/.test(text) && !RESISTANCE_CONFIRM.test(last))
    return `您说的这个${numbers[0]!.raw}，是不是传热系数？`;
  return null;
}

export function guideUnclearReply(text: string, selectionHint?: string | null) {
  const generic = text.includes("沿用已明确的条件") || text.includes("这轮希望查看的产品") || text.trim() === recommendationFallback;
  if (!generic) return text;
  const hint = selectionHint?.trim();
  if (hint && !hint.includes("沿用已明确")) return hint;
  return recommendationFallback;
}
/** 只识别“确认上一轮唯一建议”的封闭短回执；否定、换一个、继续问都不算。 */
export function isAffirmativeReply(text: string) {
  return AFFIRMATIVE_REPLIES.has(normalizeEntityText(text).replace(/[。！!？?，,、\s]/g, ""));
}

/** 确认传热系数时接受「对，就是这个」这类口语，否定不算。 */
export function confirmsHeatTransferCoefficient(text: string) {
  const compact = normalizeEntityText(text).replace(/[。！!？?，,、\s]/g, "");
  if (/^(不|不是|不对|不是的|不行)/.test(compact)) return false;
  if (isAffirmativeReply(text)) return true;
  return /^(对|是|没错|好的|好|可以|嗯)/.test(compact);
}

/** 内部拒绝依据保留在semantic；客户只接收按结构化目标生成的问题，不直接展示模型内部说明。 */
export function customerDomainClarification(semantic: DomainTurnSemantic, message: string): string {
  /**
   * 纯确认句（「可以」「好的」「行」）是对上一轮提议的回应，本身不带新诉求。
   * 这类句子一律不澄清——实测客户回答「可以」时被塞了一句
   * 「想看哪类做法？薄抹灰、复合外模板、装饰板…」，等于把问题原样丢回给客户。
   * 放行后由下游按上一轮提议继续执行。
   */
  if (isAffirmativeReply(message)) return "";
  // Backend 已根据原问生成唯一、可回答的问题时优先使用；它仍然不是新的查询授权。
  if (semantic.clarificationQuestion?.trim()) return semantic.clarificationQuestion.trim();
  const identityFeedback = customerQueryIdentityFeedback(semantic.pageQuery?.unresolved ?? [], semantic.pageQuery ?? undefined, message);
  if (identityFeedback.length) return identityFeedback.join(" ");
  // 诊断可能是一段说明。只回显其中逐字出现在用户原话的引号片段，不采纳模型猜测的纠正名称。
  const quotedNames = semantic.ambiguity.flatMap(item => {
    const names: string[] = [];
    for (const [open, close] of [["“", "”"], ["「", "」"], ["『", "』"], ['"', '"']]) {
      let cursor = 0;
      while (cursor < item.length && names.length < 8) {
        const start = item.indexOf(open!, cursor), end = start < 0 ? -1 : item.indexOf(close!, start + 1);
        if (start < 0 || end < 0) break;
        const fragment = item.slice(start + 1, end).trim();
        if (fragment.length >= 2 && fragment.length <= 80 && fragment !== message && message.includes(fragment)) names.push(fragment);
        cursor = end + 1;
      }
    }
    return names;
  });
  const names = [...new Set([...semantic.ambiguity.filter(item => item.length <= 160 && item !== message && message.includes(item)), ...quotedNames])];
  /**
   * 业务范围先判：工业建筑这类项目，直接说清我们覆盖什么，别塞给「产品名称确认」。
   * 实测「工业厂房」被当成产品名，客户收到的却是「请确认产品正式名称或目录别名」——
   * 客户根本不知道该回什么。
   */
  if (/工业建筑|厂房|车间|仓库/.test(message) && !/办公|宿舍|门卫|食堂|综合楼/.test(message)) {
    return "厂房、车间这类属于工业建筑，我们的保温系统目前覆盖的是民用住宅和公共建筑。"
      + "如果项目里有配套的办公、宿舍或门卫房，可以按民用或公建来算，我接着帮你选。";
  }
  if (names.length) return `“${names.join("、")}”指的是哪个产品或体系？说个名字或者大概用途都行，我按原来的目标继续。`;
  if (semantic.productQuery) return "具体是哪个产品？说个名字或者大概用途都行，比如「外墙保温板」，我按现有资料介绍。";
  if (semantic.parameterQuery) return "想查哪个参数？比如导热系数、传热系数、厚度都行；前面说过的条件不用重复。";
  switch (semantic.intent) {
    case "PRODUCT_DISCOVERY": case "PRODUCT_DETAIL":
      return "想了解哪款产品？说个名字或者大概用途都行，我先按现有资料介绍。";
    case "MATERIAL_COMPARE":
      return "请先完成产品选型推荐（说明城市、建筑类型、部位和传热系数要求），拿到推荐方案后我再为你对比传统材料。";
    case "SOLUTION_ADVICE":
      return semantic.adviceFocus === "PROS_CONS" ? "想了解哪种做法的优劣？说说用在外墙还是屋面，我给你对比厚度、防火和施工这些实际差别。"
        : "想看哪类做法？薄抹灰、复合外模板、装饰板这些都行，说个方向我帮你查。";
    case "THERMAL_CALCULATE":
      return "当前计算对象或参数来源尚未核验完整。请关联对应的已发布构造或原始资料，我会先核对缺项。";
    case "REFERENCE_QUERY": case "REFERENCE_REFINE":
      return "查询条件中还有一项尚未明确，请说明要查看的构造或参数；已给定的指标和厚度无需重复提供。";
    case "REPORT_REQUEST":
      return "请明确要查看报告入口，还是创建报告；正式方案报告还需要已确认的最终方案。";
    default:
      // 已知唯一未定角色的数值时只问它的含义，不把已给数字抹掉，也不替用户猜参数类别。
      // 「K 不超过 0.30」这类明确表达已在 selection 层确定性采信，这里不能再反问一遍。
      const explicitTargets = parseThermalLookupMessage(message).filters.map(filter => filter.targetValue);
      const unknownNumbers = describeNumberRoles(message).filter(number => number.role === "UNKNOWN"
        && !explicitTargets.includes(Number(number.raw)));
      if (unknownNumbers.length === 1
        && !/传热阻|传热系数|热阻|导热系数/.test(message)
        && !parseExplicitTargetK(message).length
        // 「大概 0.3 的标准」「0.25 的要求」已经说明了这是指标，不该再反问是不是传热系数
        && !/(\d+(?:\.\d+)?)\s*(?:的)?\s*(?:标准|规范|要求|限值|控制值|指标)/.test(message))
        return `您说的这个${unknownNumbers[0]!.raw}，是不是传热系数？`;
      return recommendationFallback;
  }
}

/** 模型诊断只作审计材料；客户问题由字段和已确认目标生成，不能展示模型对执行范围的内部说明。 */
export function customerQueryDiagnosticClarification(semantic: DomainTurnSemantic, message: string): string | undefined {
  if (semantic.clarificationTarget === "PRODUCT_IDENTITY" && semantic.clarificationQuestion) return semantic.clarificationQuestion;
  // 查询服务收到计算合同，本身就是已知的目标冲突，不依赖模型自由填写的unresolved字段名。
  if (semantic.pageQuery?.intent === "THERMAL")
    return "你希望先查已有参考档位，还是按当前构造重新计算？已经给出的条件会保留。";
  const diagnostics = semantic.pageQuery?.unresolved;
  if (!diagnostics?.length) return undefined;
  if (diagnostics.some(item => item.field === "intent"))
    return "你希望先查已有参考档位，还是按参数重新计算？刚才给出的条件会保留。";
  if (diagnostics.some(item => item.field === "sourceScope"))
    return "这次资料来源还没有对应清楚。可以告诉我资料名称，或说明不限定来源；其他已给出的条件会保留。";
  return customerDomainClarification({ ...semantic, clarificationQuestion: null }, message);
}
