import { calculateCustomConstruction, formatCustomResult, missingHint, parseCustomLayers } from "../thermal/custom-construction-calculation.js";
import { customerCandidateName } from "../../shared/customer-display.js";
import { and, eq, desc } from "drizzle-orm";
import { createHash } from "node:crypto";
import { thermalCalcRecords, thermalCalcRules, catalogProducts } from "../../db/schema.js";
import { productSpecs } from "../../db/schema.js";
import { publishedReferenceConditions } from "../construction/construction-structure.service.js";
import { executeThermalCalc } from "../thermal/thermal-calc.service.js";
import { getPublishedConstructionSchemeDetail, getPublishedInsulationSystem } from "../construction/construction-read.service.js";
import { assertSolutionAccess, loadCalculatedCandidates } from "./solution-state.service.js";
import { publishCandidateResult } from "./candidate-result.service.js";
import { referenceRowsStillCurrent } from "./reference-candidate-source.service.js";
import type { ReferenceReadContext } from "./reference-candidate-resolver.service.js";
import type { ReferenceLookupCandidate } from "./conversation-task.js";
import { resolveMaterialFacts } from "../knowledge/knowledge-fact-resolver.js";
import { readReferenceFactHistory } from "./reference-fact-history.js";
import { currentReferenceFocus } from "./reference-focus.js";
import { solutionSelectionSummary } from "./solution-selection-summary.js";

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
const value = (number: unknown) => typeof number === "number" && Number.isFinite(number) ? String(Number(number.toPrecision(10))) : "未提供";

/** 调用方已逐项重验本人计算记录和参数版本；这里只展示冻结实值差异，不重算或推断节能率。 */
export function renderCalculationChange(previous: ReferenceLookupCandidate | undefined, current: ReferenceLookupCandidate) {
  if (!previous) return "本轮没有可核验的上一轮计算记录，先保留本次结果；不会用旧话题或参考表数值冒充上次计算。";
  const before = previous.resultSnapshot ?? {}, after = current.resultSnapshot ?? {};
  const modeLabel = (item: ReferenceLookupCandidate) => item.inputSnapshot?.mode === "EQUIVALENT" ? "整体当量法" : item.inputSnapshot?.mode === "LAYERED" ? "分层法" : "未提供";
  const lines = ["两次已核验计算结果对照：", "| 项目 | 上次 | 本次 |", "| --- | ---: | ---: |",
    `| 计算方法 | ${modeLabel(previous)} | ${modeLabel(current)} |`,
    `| 调整层厚度 mm | ${value(previous.inputSnapshot?.thicknessMm)} | ${value(current.inputSnapshot?.thicknessMm)} |`,
    `| 产品层行热阻 m²·K/W | ${value(before.productResistance)} | ${value(after.productResistance)} |`,
    `| 整构造总热阻 m²·K/W | ${value(before.totalResistance)} | ${value(after.totalResistance)} |`,
    `| 传热系数 K W/(m²·K) | ${value(before.kValue)} | ${value(after.kValue)} |`];
  if (typeof before.kValue === "number" && typeof after.kValue === "number")
    lines.push(`本次与上次的K值差为 ${value(after.kValue - before.kValue)} W/(m²·K)（本次减上次）。这是计算值变化，不等同于实际节能率或达标结论。`);
  return lines.join("\n");
}

/** 仅呈现记录内冻结的层、公式与参数，不重算、不从模型答案取工程值。 */
export function renderCalculationRecord(candidate: ReferenceLookupCandidate) {
  const input = candidate.inputSnapshot ?? {}, result = candidate.resultSnapshot ?? {}, source = candidate.provenanceSnapshot ?? {};
  const rule = object(source.rule), layers = Array.isArray(source.layers) ? source.layers.map(object) : [];
  const steps = Array.isArray(source.steps) ? source.steps.map(object) : [];
  const layered = input.mode === "LAYERED";
  const singleProductLayer = layers.filter(layer => layer.layerType === "PRODUCT_LAYER").length === 1;
  const lines = [`${customerCandidateName(candidate)}，${layered ? "分层法" : "整体当量法"}。本次输入作用于唯一产品层：${value(input.thicknessMm)}mm。`,
    `计算规则 ${String(rule.code ?? "未提供")}，规则版本 ${String(rule.version ?? "未提供")}，公式版本 ${String(rule.formulaVersion ?? "未提供")}。`,
    ["| 构造层 | 厚度 mm | λ W/(m·K) | α | R m²·K/W | 参数来源 |", "| --- | ---: | ---: | ---: | ---: | --- |",
      ...layers.map(layer => `| ${String(layer.layerName ?? "未提供")} | ${value(typeof layer.thicknessM === "number" ? layer.thicknessM * 1000 : undefined)} | ${value(layer.lambda)} | ${value(layer.correctionFactor)} | ${value(!layered && singleProductLayer && layer.layerType === "PRODUCT_LAYER" ? result.productResistance : steps.find(step => step.key === `layer_${String(layer.layerOrder)}`)?.value)} | ${String(layer.evidenceSource ?? "未提供")} · ${String(layer.evidenceRef ?? "未提供")} |`)].join("\n"),
    layered ? "各材料层按 Rᵢ=δᵢ/(λᵢ×αᵢ)；产品层行热阻仅覆盖该行，包覆及其他层分别计入整构造。" : "产品层按已发布当量参数计算，其余层按各自材料参数计算。",
    `产品层行热阻 R=${value(result.productResistance)} m²·K/W；整构造总热阻 R=${value(result.totalResistance)} m²·K/W；K=${value(result.kValue)} W/(m²·K)。`,
    ...steps.filter(step => step.key === "total_resistance" || step.key === "k_value").map(step => `${String(step.label)}：${String(step.formula)} = ${value(step.value)}。`),
    `表面热阻：内表面 ${value(rule.interiorSurfaceResistance)}、外表面 ${value(rule.exteriorSurfaceResistance)} m²·K/W；${rule.includeSurfaceResistances === true ? "本次已计入" : rule.includeSurfaceResistances === false ? "本次未计入" : "冻结记录未说明是否计入"}。`,
    `${result.valid === true ? "本次计算必需参数齐全，计算参数及来源已随记录冻结。" : "请按冻结记录核对计算参数及缺项。"}未指定适用标准，不判断达标；如需改变基层或其他层，应先明确对应的正式模型。`];
  return lines.join("\n\n");
}

/** 正常聊天与工具共用。语义只申请计算，服务负责模型身份、层角色、继承及执行。 */
export async function calculateConversationModel(ctx: ReferenceReadContext) {
  const decision = ctx.domainDecision, proposed = decision?.semantic?.calculationRequest;
  const reject = (answer: string): { answer: string; valid: boolean; calculationId?: string } => ({ answer, valid: false });
  /**
   * 客户自带参数（芯材/浆料/厚度/修正）时，按《VICP 热工计算表格公式》现算，
   * 不要求先绑定已发布构造——实测客户给了完整参数，系统却回「还缺少可唯一定位的已发布构造」。
   */
  {
    const customLayers = parseCustomLayers(ctx.userMessage ?? "");
    if (customLayers.some(layer => layer.lambda != null)) {
      const custom = calculateCustomConstruction({ layers: customLayers });
      return {
        answer: custom.missing.length
          ? [`按热工计算表格口径（R=h/(λ·a)、R0=0.11+ΣR+0.04、K=1/R0）已经能算。`, missingHint(custom.missing), "",
            "已识别：" + customLayers.map(layer => `${layer.name} λ=${layer.lambda ?? "—"} 修正=${layer.correction ?? "—"}${layer.thicknessMm != null ? ` 厚=${layer.thicknessMm}mm` : ""}`).join("；")].join("\n")
          : formatCustomResult(custom),
        valid: true
      };
    }
  }
  if (!proposed || decision.intent !== "THERMAL_CALCULATE" || decision.mutation !== "CALCULATE")
    return reject("要算的话，告诉我三件事：用哪套构造、按当量还是分层、调哪一层多厚。");
  const conversation = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  if (conversation.projectId !== ctx.conversation.projectId) return reject("会话所属项目已变化，请重新选择计算模型。");
  let inherited: ReferenceLookupCandidate | undefined;
  if (decision.semantic?.relation === "CONTINUE" || decision.semantic?.relation === "REFINE") {
    const lookup = ctx.taskState?.lastReferenceLookup;
    const records = lookup?.candidates.filter(item => item.sourceType === "CALCULATED") ?? [];
    const age = Date.now() - Date.parse(lookup?.createdAt ?? "");
    if (lookup?.projectId === conversation.projectId && lookup.candidateQueryRevision && !lookup.candidateResultInvalid
      && age >= -60_000 && age <= 24 * 3600_000 && records.length === 1
      && await referenceRowsStillCurrent(ctx.app.db, records, { userId: ctx.user.id, projectId: conversation.projectId })) inherited = records[0];
  }
  // 明确切换发布模型是在发起另一项计算，不把旧模型指纹/参数强套到新模型上。
  if (inherited && proposed.schemeId && proposed.schemeId !== inherited.schemeId) inherited = undefined;
  const previous = inherited?.inputSnapshot;
  const schemeId = proposed.schemeId ?? (typeof previous?.schemeId === "string" ? previous.schemeId : undefined);
  const specId = proposed.productSpecId ?? (typeof previous?.productSpecId === "string" ? previous.productSpecId : undefined);
  const mode = proposed.mode ?? (previous?.mode === "LAYERED" || previous?.mode === "EQUIVALENT" ? previous.mode : undefined);
  const thicknessMm = proposed.thicknessMm ?? (typeof previous?.thicknessMm === "number" ? previous.thicknessMm : undefined);
  if (!schemeId || !mode || thicknessMm == null) {
    const customLayers = parseCustomLayers(ctx.userMessage ?? "");
    if (customLayers.some(layer => layer.lambda != null)) {
      const custom = calculateCustomConstruction({ layers: customLayers });
      return {
        answer: custom.missing.length
          ? [`按热工计算表格口径（R=h/(λ·a)、R0=0.11+ΣR+0.04、K=1/R0）已经能算。`, missingHint(custom.missing),
            "",
            "已识别：" + customLayers.map(layer => `${layer.name} λ=${layer.lambda ?? "—"} 修正=${layer.correction ?? "—"}${layer.thicknessMm != null ? ` 厚=${layer.thicknessMm}mm` : ""}`).join("；")
          ].join("\n")
          : formatCustomResult(custom),
        valid: true
      };
    }

    const history = ctx.taskState?.lastReferenceLookup?.candidates.length ? await readReferenceFactHistory(ctx.app, ctx.conversation.id) : [];
    const focusedIds = currentReferenceFocus(history, ctx.conversation, ctx.taskState?.lastReferenceLookup);
    const focused = ctx.taskState?.lastReferenceLookup?.candidates.filter(candidate => focusedIds.includes(candidate.id)) ?? [];
    if (focused.length === 1 && await referenceRowsStillCurrent(ctx.app.db, focused, { userId: ctx.user.id, projectId: ctx.conversation.projectId }))
      return reject(`前面查到的是这套做法：\n${solutionSelectionSummary(focused, false)}\n\n要算调整后的结果，得先确认两件事：它对应哪套正式构造，以及厚度加在哪一层——板材总厚和芯材厚度不能直接互相顶替。\n如果你想先看这个做法的参考档位，我可以按厚度帮你查有没有对应的。`);
    /**
     * 客户看到的必须是能照着补的话，不能是「可唯一定位的已发布构造」这种术语堆砌：
     * 客户 2026-11-27 在「VICP 薄抹灰 + 当量」这一轮撞上这句，完全不知道下一步该说什么。
     */
    return reject("这次还差几个条件，补齐我就能算：\n1. 用哪套构造（给编号就行，比如 外墙A1-1）\n2. 按当量算还是分层算\n3. 要调的是哪一层、调多厚\n你也可以直接说「按图集默认来」，我按标准做法给你选一档。");
  }
  const model = await getPublishedConstructionSchemeDetail(ctx.app.db, schemeId).catch(() => null);
  if (!model) return reject("这套构造现在查不到，可能已经下架了。换一套，或者把构造编号告诉我，我按编号重新找。");
  const modelFingerprint = createHash("sha256").update(JSON.stringify([model.id, model.version, model.layers, model.productOptions])).digest("hex");
  if (inherited && inherited.provenanceSnapshot?.modelFingerprint !== modelFingerprint)
    return reject("上次计算后构造层或产品选项已变化，不能直接沿用‘其他层不变’；请核对当前模型后重新发起计算。");
  if (inherited) {
    const rule = object(inherited.provenanceSnapshot?.rule);
    const [currentRule] = typeof rule.code === "string" ? await ctx.app.db.select().from(thermalCalcRules)
      .where(and(eq(thermalCalcRules.code, rule.code), ...publishedReferenceConditions(thermalCalcRules))).orderBy(desc(thermalCalcRules.version)).limit(1) : [];
    if (!currentRule || currentRule.id !== rule.id || currentRule.version !== rule.version)
      return reject("上次计算的规则已换版或失效，请先核对规则后重新计算，不能静默继承新的计算口径。");
    const parameters = Array.isArray(inherited.provenanceSnapshot?.parameters) ? inherited.provenanceSnapshot.parameters.map(object) : [];
    for (const parameter of parameters.filter(item => typeof item.materialId === "string")) {
      const current = (await resolveMaterialFacts(ctx.app.db, { materialId: parameter.materialId as string }))[0];
      if (!current || current.id !== parameter.id || current.version !== parameter.version || current.thermalConductivity !== parameter.thermalConductivity
        || current.correctionFactor !== parameter.correctionFactor)
        return reject("上次计算的材料参数已换版或失效，需要先核对新参数，不能将这次结果称为仅改变芯材厚度。");
    }
    for (const parameter of parameters.filter(item => item.source === "CATALOG")) {
      const [current] = typeof parameter.id === "string" ? await ctx.app.db.select().from(catalogProducts)
        .where(and(eq(catalogProducts.id, parameter.id), eq(catalogProducts.status, "ACTIVE"))).limit(1) : [];
      if (!current || current.thermalConductivity !== parameter.thermalConductivity || current.correctionFactor !== parameter.correctionFactor)
        return reject("上次使用的产品当量参数已变化，需要先核对参数后重新计算。");
    }
    if (parameters.some(parameter => !parameter.materialId && parameter.source !== "CATALOG"))
      return reject("上次当量参数还需重新核验来源版本，请明确当前模型及计算条件后重新计算。");
  }
  if (!await getPublishedInsulationSystem(ctx.app.db, model.systemId)) return reject("该模型所属保温体系未发布或已失效，当前不能用于正式计算。");
  const productLayers = model.layers.filter(layer => layer.layerType === "PRODUCT_LAYER");
  // 整体法的输入就是整块产品板厚；唯一产品层的真实身份由当前发布模型绑定。
  // 分层法仍须明确厚度作用层，不能把板材总厚自动套入芯材；显式给错层也不能覆盖。
  const target = proposed.targetLayerId ?? (productLayers.length === 1 && (mode === "EQUIVALENT"
    || inherited && previous?.schemeId === schemeId) ? productLayers[0]?.id : undefined);
  if (productLayers.length !== 1 || !target || target !== productLayers[0]!.id)
    return reject("当前公式只支持调整唯一产品层的厚度。请明确芯材层或产品层，不能将复合板总厚直接套入某一子层。");
  const productSpecId = specId ?? (model.productOptions.length === 1 ? model.productOptions[0]!.productSpecId : undefined);
  if (!productSpecId) return reject("该构造存在多个产品选项，请先指定正式规格。");
  const [spec] = await ctx.app.db.select().from(productSpecs).where(and(eq(productSpecs.id, productSpecId), ...publishedReferenceConditions(productSpecs))).limit(1);
  if (!spec) return reject("该产品规格未发布或已失效，当前不能用于正式计算。");
  if (decision.semantic?.complianceCheck?.required) return reject("本次计算还要求合规判断，需要先核验地区、建筑类型及适用的正式标准。可以补充条件后继续。");
  const execution = await executeThermalCalc(ctx.app, ctx.request, ctx.user, { mode, schemeId, productSpecId, thicknessMm, projectId: conversation.projectId });
  if (!execution.valid || !execution.record) {
    const option = model.productOptions.find(item => item.productSpecId === productSpecId);
    if (execution.errors.some(error => error.code === "CALC_THICKNESS_OUT_OF_RANGE") && option) {
      const allowed = option.minThickness === option.maxThickness ? `${option.minThickness}mm` : `${option.minThickness}～${option.maxThickness}mm`;
      return reject(`这套已发布做法允许的${mode === "LAYERED" ? "调整层（如芯材）厚度" : "板厚"}是${allowed}，你这次给的是${thicknessMm}mm，暂时不能这样重算新的K值。`
        + (inherited ? "刚才的计算结果仍可查看。" : "") + "可以先查这个厚度是否有对应的参考做法，或核对其他已发布模型的适用厚度。");
    }
    return reject(execution.errors.map(error => error.message).join("\n") || "当前条件不足以完成正式计算。");
  }
  const candidates = await loadCalculatedCandidates(ctx, execution.record.id);
  candidates.forEach(candidate => { candidate.provenanceSnapshot = { ...candidate.provenanceSnapshot, modelFingerprint, targetLayerId: target }; });
  // 新结果替换本轮计算上下文，旧记录保留；不替用户设置Final或确认。
  await publishCandidateResult({ ...ctx, candidatePublication: "READ_ONLY_ADVICE" }, {
    query: { intent: "THERMAL", schemeId, productSpecId, thicknessMm, filters: [] }, candidates, createdAt: new Date().toISOString() });
  const answer = renderCalculationRecord(candidates[0]!) + (decision.semantic?.adjustmentComparison
    ? `\n\n${renderCalculationChange(inherited, candidates[0]!)}` : "");
  return { answer, valid: true, calculationId: execution.record.id };
}

/** 仅本人同项目的实际记录可解释；确认来源仍由调用方重验。 */
export async function readCalculationDetails(ctx: ReferenceReadContext, candidate: ReferenceLookupCandidate) {
  if (!candidate.calculationId) return undefined;
  const [record] = await ctx.app.db.select().from(thermalCalcRecords).where(and(eq(thermalCalcRecords.id, candidate.calculationId), eq(thermalCalcRecords.createdById, ctx.user.id))).limit(1);
  return record && record.projectId === ctx.conversation.projectId ? renderCalculationRecord(candidate) : undefined;
}

export async function readConversationCalculation(ctx: ReferenceReadContext) {
  await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  const lookup = ctx.taskState?.lastReferenceLookup;
  const age = Date.now() - Date.parse(lookup?.createdAt ?? "");
  const candidates = lookup?.candidates.filter(candidate => candidate.sourceType === "CALCULATED") ?? [];
  if (!lookup?.candidateQueryRevision || lookup.projectId !== ctx.conversation.projectId || lookup.candidateResultInvalid
    || !Number.isFinite(age) || age < -60_000 || age > 24 * 3600_000 || candidates.length !== 1
    || !await referenceRowsStillCurrent(ctx.app.db, candidates, { userId: ctx.user.id, projectId: ctx.conversation.projectId }))
    // 已经有可选档位时，绝不能再说“算不出 K”——那是自相矛盾，客户会直接不信这张表
    return { answer: ctx.domainDecision?.semantic?.calculationRead?.purpose === "INPUT_REQUIREMENTS"
      ? (lookup?.candidates?.length ?? 0) > 0
        ? "已按您选定的口径把这套体系的档位整理好了，见下方可选方案。要逐层复核某一档，指定厚度就行。"
        : "这套构造我没核对到可用的完整计算模型，暂时给不出 K 值。"
        + "常见原因是这个体系在所选口径下没有图集档位——比如预制混凝土夹心外墙板、金属面夹芯板，图集里只有当量页、没有分层页，"
        + "这时换「当量算」就能出结果；如果换成当量仍然查不到，把做法编号（如 外墙A1-1）发我，我按图集逐层核对。"
      : "当前没有可核验的最近计算记录，请先指定本次计算；不会从旧话题补入参数。" };
  const candidate = candidates[0]!, details = await readCalculationDetails(ctx, candidate);
  if (!details) return { answer: "该计算记录已不可读取，请重新核对来源。" };
  return { answer: renderCalculationRead(candidate, ctx.domainDecision?.semantic?.calculationRead) };
}

/** 事实来源与输入要求分别回答；无新执行记录时不暗示改厚或切换方法已算过。 */
export function renderCalculationRead(candidate: ReferenceLookupCandidate,
  read?: { purpose?: "DETAILS" | "PROVENANCE" | "INPUT_REQUIREMENTS"; method?: "LAYERED" | "EQUIVALENT" | null } | null) {
  if (read?.purpose === "PROVENANCE")
    return `前面${value(candidate.inputSnapshot?.thicknessMm)}mm那组是按已发布构造和规则实际计算的结果，不是直接抄原表。本轮只是核对来源，没有重新计算。每层参数、来源和计算版本都保存在这次记录里，可以继续查看。`;
  if (read?.purpose === "INPUT_REQUIREMENTS") {
    if (read.method === "EQUIVALENT") return "整体当量法需要板厚和有正式依据的产品当量参数，其他构造层也要能核对。资料中已有的参数我会先读取，不用你重复填写；缺少或有冲突的部分再一起确认。现在只是在说明需要什么，还没有发起新的计算。";
    return `${read.method === "LAYERED" ? "分层算时，" : "如果采用分层法，"}需要把芯材和其他材料层分开核对，包括各层厚度、导热系数和修正系数。芯材厚度不能直接用整块板的总厚代替。已发布做法里有清楚的记录，我会先读取；没有记录或有冲突，才需要你补充资料。${candidate.inputSnapshot?.mode === "EQUIVALENT" ? "刚才的整体结果不能直接当作芯材参数。" : "整板总厚与芯材厚度要分别确认。"}这轮还没有进行新的分层计算。`;
  }
  return renderCalculationRecord(candidate);
}
