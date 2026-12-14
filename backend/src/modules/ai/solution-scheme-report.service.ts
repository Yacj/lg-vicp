import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { aiMessages, asyncTasks, climateZones, constructionSchemes, knowledgePages, projects, regions, reports, reportSnapshots, thermalReferenceRows, users } from "../../db/schema.js"
import { QUEUE_NAMES } from "../../queues/queues.js"
import { queueReportGeneration } from "../reports/report-generation.service.js"
import { SOLUTION_SCHEME_NOTICE, SOLUTION_SCHEME_OUTPUT_POLICY, solutionSchemeDocumentSchema } from "../reports/solution-scheme-document.js"
import { loadActiveTask } from "../selection/selection-task.service.js"
import { getConversationTaskState } from "./ai-conversation-state.service.js"
import { buildSolutionReportTitle, normalizeSolutionReportTitle } from "../reports/solution-report-title.js"
import { compareSchemeCode } from "../../shared/scheme-code-order.js"
import { describeThicknessBound, type ParsedThicknessBound } from "../selection/selection-thickness-parse.js"
import { displayThickness, plateThicknessFor } from "../../shared/insulation-plate.js"

type Section = {
  heading: string
  paragraphs: string[]
  table?: { headers: string[], rows: string[][] }
  /** 段落 / 小标题 / 表格交错输出（多套体系的推导放在同一章节里用） */
  blocks?: Array<{ type: "subheading" | "paragraph", text: string } | { type: "table", headers: string[], rows: string[][] }>
}

/** 章节序号：对比章节可能不存在，编号必须连续，不能写死「四、五、六」 */
function cnNumber(value: number): string {
  return ["一", "二", "三", "四", "五", "六", "七", "八", "九"][value - 1] ?? String(value)
}

const PART_LABEL: Record<string, string> = { EXTERNAL_WALL: "外墙", ROOF: "屋面" }
const MODE_LABEL: Record<string, string> = { EQUIVALENT: "当量计算", LAYERED: "分层计算" }
/** 内外表面换热阻，GB 50176 规定值 */
const R_INNER = 0.11
const R_OUTER = 0.04

/**
 * 保温层口径：客户说的「保温板厚度」不只是芯材。
 * 复合外模板是「包覆浆料 + 真空绝热板 + 包覆浆料」，夹芯板是「岩棉 + VICP + 岩棉」，
 * 这些层都算保温层，报告统计厚度时必须一起算，否则客户按图集一核就对不上。
 */
const INSULATION_LAYER_RE = /包覆浆料|真空绝热板|复合保温板|复合外模板|岩棉|保温板|保温层|聚苯板|VIP/i
/**
 * 「芯材」只认真正的绝热芯：真空绝热板 / 复合保温板（薄抹灰里指整块芯板）。
 *
 * 以前这里还包含 `复合外模板|VICP`，于是 CB 型（E1-1）的
 * 「VICP复合外模板 50mm」被当成芯材排除，保温层总厚只剩聚苯板的 40mm，
 * 而客户要的是「AA 板 + AB 板叠起来」的 90mm。
 * 外模板体系的芯材层名都带「真空绝热板」子层标注，不会因此漏判。
 */
const CORE_LAYER_RE = /真空绝热板|复合保温板/i
/** 包覆浆料虽然名字里常带「复合外模板」，但它不是芯材，厚度要单独加 */
const isSlurryLayerName = (name: unknown) => String(name ?? "").includes("包覆浆料")
/**
 * 包覆浆料在图集里标注 λ=0.08、修正系数 1.25，但知识库这一层只解析出了厚度，
 * λ/α 是空的。这里按图集值兜底，报告里会注明取值来源，不能凭空给数。
 */
const SLURRY_LAMBDA = 0.08
const SLURRY_ALPHA = 1.25
const isCoreLayerName = (name: unknown) => CORE_LAYER_RE.test(String(name ?? "")) && !isSlurryLayerName(name)

/**
 * 层表里是否存在「同一保温层名对应多个不同厚度」。
 *
 * 这种形态说明这一版层数据把变厚度列整个摊平了（石墨聚苯板 40/50/60 算成三层），
 * 用它统计保温层总厚会把三档厚度全部加起来。出现这种情况必须换数据源。
 */
function hasExpandedOptionLayers(layers: Array<Record<string, unknown>>): boolean {
  const seen = new Map<string, number>()
  for (const layer of layers) {
    const name = String(layer.name ?? "")
    if (!INSULATION_LAYER_RE.test(name)) continue
    const thickness = Number(layer.thicknessMm)
    if (!Number.isFinite(thickness) || thickness <= 0) continue
    const previous = seen.get(name)
    if (previous != null && Math.abs(previous - thickness) > 0.01) return true
    seen.set(name, thickness)
  }
  return false
}

/**
 * 归一化体系名称与构造编号：
 * 知识库页里有「Ⅰ/Ⅱ/Ⅲ」全角罗马数字、OCR 误识别「VIPC」、以及不带「外墙/屋面」前缀的构造编号（A1-1 vs 外墙A1-1）。
 */
export function normalizeReportSystemKey(value: unknown): string {
  return String(value ?? "")
    .replace(/Ⅰ/g, "I")
    .replace(/Ⅱ/g, "II")
    .replace(/Ⅲ/g, "III")
    .replace(/Ⅳ/g, "IV")
    .replace(/VIPC/gi, "VICP")
    .replace(/\s+/g, "")
    .toUpperCase()
}

export function normalizeReportCodeKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/^(?:外墙|屋面|屋顶)\s*/g, "")
    .replace(/\s+/g, "")
    .toUpperCase()
}

export function extractSystemFromPageTitle(pageTitle: unknown): string {
  const raw = String(pageTitle ?? "").trim()
  if (!raw) return ""
  const match = raw.match(/[（(]([^（）()]+)[）)]\s*$/)
  return (match?.[1] ?? raw).trim()
}

function pageMatchesTargetSystem(pageTitle: unknown, itemSystemName: unknown, targetSystemName: string): boolean {
  const targetKey = normalizeReportSystemKey(targetSystemName)
  if (!targetKey) return true
  const titleKey = normalizeReportSystemKey(extractSystemFromPageTitle(pageTitle))
  if (titleKey && titleKey === targetKey) return true
  const itemKey = normalizeReportSystemKey(itemSystemName)
  if (itemKey && !/^(?:外墙|屋面|屋顶)?[A-Z]\d+-\d+$/.test(itemKey) && itemKey === targetKey) return true
  return false
}

function needsModeLayersReload(layers: Array<Record<string, unknown>>, calculationMode?: string | null): boolean {
  if (!layers.length || hasExpandedOptionLayers(layers)) return true
  const hasSlurry = layers.some(layer => isSlurryLayerName(layer.name))
  if (calculationMode === "EQUIVALENT") return hasSlurry
  if (calculationMode === "LAYERED") return !hasSlurry
  return false
}

function normalizeLayerName(layer: Record<string, unknown>): Record<string, unknown> {
  return {
    ...layer,
    name: typeof layer.name === "string" ? layer.name.replace(/VIPC/gi, "VICP") : layer.name
  }
}

function roofMatchTerms(code: string): string[] | null {
  const upper = String(code ?? "").trim().toUpperCase()
  if (/P1$/.test(upper)) return ["平屋面", "正置"]
  if (/P2$/.test(upper)) return ["平屋面", "倒置"]
  if (/S1$/.test(upper)) return ["坡屋面", "正置"]
  if (/S2$/.test(upper)) return ["坡屋面", "倒置"]
  return null
}

function roofSlurrySideMm(systemName: string): number {
  const fixed = plateThicknessFor(systemName, 0).fixedMm
  return fixed > 0 ? fixed / 2 : 5
}

function sanitizeRoofLayeredHit(
  layers: Array<Record<string, unknown>>,
  systemName: string
): Array<Record<string, unknown>> {
  const fallbackSideMm = roofSlurrySideMm(systemName)
  return layers.map(layer => {
    if (!isSlurryLayerName(layer.name)) return layer
    const mm = num(layer.thicknessMm)
    return {
      ...layer,
      thicknessMm: mm != null && mm <= 20 ? mm : fallbackSideMm,
      lambda: num(layer.lambda) ?? SLURRY_LAMBDA,
      alpha: Number(layer.alpha) > 0 ? Number(layer.alpha) : SLURRY_ALPHA
    }
  })
}

function deriveRoofLayeredFromEquivalent(
  layers: Array<Record<string, unknown>>,
  systemName: string
): Array<Record<string, unknown>> {
  const sideMm = roofSlurrySideMm(systemName)
  const result: Array<Record<string, unknown>> = []
  for (const layer of layers) {
    if (isCoreLayerName(layer.name) && !isSlurryLayerName(layer.name)) {
      result.push(
        { name: "包覆浆料", thicknessMm: sideMm, lambda: SLURRY_LAMBDA, alpha: SLURRY_ALPHA },
        { name: "真空绝热板", thicknessMm: null, lambda: 0.0025, alpha: 1.25 },
        { name: "包覆浆料", thicknessMm: sideMm, lambda: SLURRY_LAMBDA, alpha: SLURRY_ALPHA }
      )
    } else {
      result.push(layer)
    }
  }
  return result
}

export function selectKnowledgePageLayers(
  rows: Array<{ metadata: unknown }>,
  systemName: string,
  code: string,
  calculationMode?: string | null
): Array<Record<string, unknown>> | null {
  const codeKey = normalizeReportCodeKey(code)
  const roofTerms = roofMatchTerms(code)
  const isRoof = systemName.includes("屋面") || Boolean(roofTerms)
  if (!codeKey && !roofTerms) return null
  const hits: Array<Array<Record<string, unknown>>> = []
  for (const row of rows) {
    const meta = (row.metadata ?? {}) as { confirmedStructuredData?: unknown, structuredData?: unknown }
    const structured = (meta.confirmedStructuredData ?? meta.structuredData ?? {}) as {
      pageTitle?: unknown
      systems?: Array<Record<string, unknown>>
    }
    for (const system of structured.systems ?? []) {
      const sysItemName = String(system.systemName ?? "")
      const itemCodeKey = normalizeReportCodeKey(system.constructionCode || sysItemName)
      const matchedByCode = Boolean(codeKey) && itemCodeKey === codeKey
      const matchedByRoof = Boolean(roofTerms) && roofTerms!.every(term => sysItemName.includes(term))
      if (!matchedByCode && !matchedByRoof) continue
      if (!pageMatchesTargetSystem(structured.pageTitle, system.systemName, systemName)) continue
      const rawLayers = (system.layers ?? []) as Array<Record<string, unknown>>
      if (!rawLayers.length || hasExpandedOptionLayers(rawLayers)) continue
      hits.push(rawLayers.map(normalizeLayerName))
    }
  }
  if (!hits.length) return null
  const hasCoreLambda = (layers: Array<Record<string, unknown>>) =>
    layers.some(layer => isCoreLayerName(layer.name) && Number(layer.lambda) > 0)
  const sorted = [...hits].sort((a, b) => Number(hasCoreLambda(b)) - Number(hasCoreLambda(a)))
  if (calculationMode === "EQUIVALENT") {
    return sorted.find(layers => !layers.some(layer => isSlurryLayerName(layer.name))) ?? sorted[0]!
  }
  if (calculationMode === "LAYERED") {
    const layeredHit = sorted.find(layers => layers.some(layer => isSlurryLayerName(layer.name)))
    if (layeredHit) return isRoof ? sanitizeRoofLayeredHit(layeredHit, systemName) : layeredHit
    if (isRoof) return deriveRoofLayeredFromEquivalent(sorted[0]!, systemName)
    return sorted[0]!
  }
  return sorted.find(layers => layers.some(layer => isSlurryLayerName(layer.name))) ?? sorted[0]!
}

/**
 * 图集构造层数据：按计算口径取当量页或分层页。
 * 当量页里 VICP 是一整层产品（如「I型VICP复合保温板」），分层页才拆成
 * 「包覆浆料 / 真空绝热板 / 包覆浆料」。
 */
export async function loadConstructionLayers(
  app: FastifyInstance,
  systemName: string,
  code: string,
  calculationMode?: string | null
): Promise<Array<Record<string, unknown>> | null> {
  const strippedCode = normalizeReportCodeKey(code)
  const roofTerms = roofMatchTerms(code)
  const isRoof = systemName.includes("屋面") || Boolean(roofTerms)
  if (!systemName || (!strippedCode && !roofTerms)) return null
  try {
    const rows = await app.db.select({ metadata: knowledgePages.metadata })
      .from(knowledgePages)
      .where(isRoof
        ? sql`${knowledgePages.metadata}::text like '%屋面%'`
        : sql`${knowledgePages.metadata}::text like ${`%${strippedCode}%`}`)
      .limit(isRoof ? 80 : 60)
    return selectKnowledgePageLayers(rows, systemName, code, calculationMode)
  }
  catch { return null }
}

/**
 * 报告档位的唯一权威来源：对话当轮算出来的候选。
 *
 * 客户要求「对话推荐什么、报告就是什么」。这些候选存在
 * `ai_conversation_states.task_state_json.lastReferenceLookup.candidates` 里，
 * 报告必须直接采用，不能自己再查一遍库——两套算法各跑一遍，
 * 迟早出现「对话说 20mm、报告写 25mm」。
 *
 * 以前这里读的是 `ai_messages.metadata.referenceCandidates`：那个字段只通过 SSE
 * 下发给前端、从不落库（全库 0 条），所以候选恒为空，报告一直走独立重算。
 */
type ConversationTierRow = {
  code: string | null
  systemId: string | null
  systemName: string | null
  thickness: number | null
  k: number | null
  rTotal: number | null
  pageLabel: string | null
  mode: string | null
}

async function loadConversationTierRows(app: FastifyInstance, conversationId: string): Promise<ConversationTierRow[]> {
  try {
    const taskState = await getConversationTaskState(app, conversationId)
    const lookup = taskState?.lastReferenceLookup
    if (!lookup?.candidates?.length) return []
    return lookup.candidates.map(candidate => {
      const row = candidate as unknown as Record<string, unknown>
      return {
        // 图集构造编号：优先 schemeCode，退回 constructionCode
        code: String(row.schemeCode ?? "").trim() || String(row.constructionCode ?? "").trim() || null,
        systemId: String(row.systemId ?? "").trim() || null,
        systemName: String(row.systemName ?? "").trim() || null,
        thickness: numOrNull(row.thicknessMm),
        k: numOrNull(row.kValue),
        rTotal: numOrNull(row.totalThermalResistance),
        pageLabel: String(row.sourcePageLabel ?? "").trim() || null,
        mode: null
      }
    })
  }
  catch {
    // 读不到任务状态就退回查库，不能让报告直接失败
    return []
  }
}

/** 允许 0 的数值转换：热阻/K 值只排除 null 与非数，不把 0 当缺失 */
function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const num = (value: unknown): number | null => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed !== 0 ? parsed : null
}
const fixed = (value: number, digits = 3) => value.toFixed(digits)

/**
 * 正式方案报告：客户在对话里定好系统 / 目标 K / 计算口径，选定档位即视为条件确认，
 * 因此这份报告不再声明「尚未确认」，并且必须给出逐层热工推导——每一步都代入客户给的条件，
 * 让甲方能顺着算式核对，而不是只看到一个结论。
 */
export async function generateSolutionSchemeReport(input: {
  app: FastifyInstance
  conversationId: string
  projectId: string | null
  userId: string
  userName: string
  /** 客户自己填的报告名称；不传按规则生成 */
  title?: string | null
}): Promise<{ reportId: string, taskId: string, reused: boolean } | null> {
  const { app, conversationId, projectId, userId } = input
  const task = await loadActiveTask(app.db, userId, conversationId)
  if (!task) return null
  const part = task.parts.find(item => (item.systemScope?.length ?? 0) > 0)
  if (!part) return null

  // 生成人必须在构造文档之前拿到，否则只能落兜底文案
  const [creator] = await app.db.select({ name: users.displayName }).from(users).where(eq(users.id, userId)).limit(1)
  const creatorName = creator?.name?.trim() || input.userName?.trim() || ""

  /**
   * 参考页不一定在最后一条助手消息上：客户先说「要对比」，那条只带对比表，
   * 表格停在更早那一轮。这里往前找最近几条，取第一个有参考页的。
   */
  const recent = await app.db.select({ metadata: aiMessages.metadata }).from(aiMessages)
    .where(and(eq(aiMessages.conversationId, conversationId), eq(aiMessages.role, "ASSISTANT")))
    .orderBy(desc(aiMessages.createdAt)).limit(6)
  const pages = recent
    .map(row => ((row.metadata as { referencePages?: unknown } | null)?.referencePages ?? []) as Array<Record<string, unknown>>)
    .find(list => list.length > 0) ?? []

  /**
   * 档位以对话当轮的候选为准，见下方 loadConversationTierRows。
   *
   * 这里以前读的是 `metadata.referenceCandidates`，而那个字段只通过 SSE 下发、
   * 从不落库（全库 0 条），取出来恒为空数组，等于报告一直在走独立重算。
   * 候选真正的落点是 ai_conversation_states.task_state_json.lastReferenceLookup。
   */

  // 客户在对话里做过对比，报告就要带上这一节；没做过不编造
  const comparison = recent
    .map(row => (row.metadata as { materialComparison?: unknown } | null)?.materialComparison)
    .find(Boolean) as { materials?: Array<Record<string, unknown>> } | undefined

  const systemNames = (part as { systemScopeNames?: string[] }).systemScopeNames ?? []
  const partName = PART_LABEL[part.applicationPart] ?? "外墙"
  const modeName = part.calculationMode ? MODE_LABEL[part.calculationMode] ?? "" : ""
  const targetK = part.targetK
  /**
   * 客户自提的保温层厚度要求。与目标 K 并列写进报告：
   * 只写 K 会让人以为「K 达标就完事」，而客户提厚度往往是为了留安全余量。
   */
  const customerThickness: ParsedThicknessBound | null =
    part.minThicknessMm != null || part.maxThicknessMm != null
      ? {
        minMm: part.minThicknessMm ?? null,
        minExclusive: Boolean(part.minThicknessExclusive),
        maxMm: part.maxThicknessMm ?? null,
        maxExclusive: Boolean(part.maxThicknessExclusive)
      }
      : null
  const thicknessText = describeThicknessBound(customerThickness)
  /**
   * 地区必须按会话里确认的城市取，不能写死。
   * 之前直接硬编码「杭州市」，芜湖的项目也印成杭州，报告和对话对不上。
   */
  let regionText = "按客户确认地区"
  if (task.task.regionCode) {
    const [region] = await app.db.select({ name: regions.name, provinceName: regions.provinceName, climateZoneCode: regions.climateZoneCode })
      .from(regions).where(eq(regions.code, task.task.regionCode)).limit(1)
    if (region) {
      let zoneName = ""
      if (region.climateZoneCode) {
        const [zone] = await app.db.select({ name: climateZones.name }).from(climateZones)
          .where(eq(climateZones.code, region.climateZoneCode)).limit(1)
        zoneName = zone?.name ?? ""
      }
      const provincePrefix = region.provinceName && !region.name.startsWith(region.provinceName) ? region.provinceName : ""
      regionText = `${provincePrefix}${region.name}${zoneName ? `（${zoneName}）` : ""}`
    }
  }
  const buildingText = task.task.buildingType === "PUBLIC" ? "公共建筑"
    : task.task.buildingType === "RESIDENTIAL" ? "居住建筑" : "按客户确认类型"
  const targetText = targetK == null ? "未指定" : `K ≤ ${Number(targetK).toFixed(2)} W/(m²·K)`

  const pageLabels = pages
    .map(page => String((page.page as { pageLabel?: string } | undefined)?.pageLabel ?? "").trim())
    .filter(Boolean)
    .slice(0, 6)
  const sections: Section[] = []
  const issues: string[] = []
  const derivations: string[] = []
  const parameterRows: string[][] = []
  /**
   * 每套达标体系各留一条「最薄达标档」，供第三章逐套推导。
   * 客户 2026-12-01 明确要求：对话推荐几套体系，传热系数推导就要有几份——
   * 四套只推一套，另外三套的 λ、R、K 在报告里没有任何计算依据，
   * 客户拿图集对不上，也看不出 I 型（λ=0.005）和 Ⅱ 型（λ=0.008）板的差别。
   */
  const insulationEntries: Array<{
    code: string
    systemName: string
    thickness: number
    k: number
    rTotal: number
    layers: Array<Record<string, unknown>>
  }> = []
  /** 全部达标档位数量（参数表只列每套体系最薄的那一档） */
  let qualifiedTotal = 0

  // 取当前条件下最先达标的档位，作为方案的推荐档
  let applied: { code: string, systemId?: string, systemName: string, thickness: number, k: number, rTotal: number | null, layers: Array<Record<string, unknown>> } | null = null
  const layersByCode = new Map<string, Array<Record<string, unknown>>>()
  for (const page of pages) {
    const renderModel = page.renderModel as { constructions?: Array<Record<string, unknown>> } | undefined
    for (const construction of renderModel?.constructions ?? []) {
      const code = String(construction.constructionCode ?? "")
      if (code && Array.isArray(construction.layers)) layersByCode.set(code, construction.layers as Array<Record<string, unknown>>)
    }
  }
  /**
   * 参数表直查档位表，这是唯一可靠的口径：
   * 候选列表只带回部分档位、参考页可能停在上一轮，都会让报告的档位与对话对不上。
   * 按系统 → 构造 → 档位查出来，再按客户的目标 K 过滤，报告与对话必然一致。
   */
  const systemIds = (part.systemScope ?? []).filter(Boolean)
  if (systemIds.length) {
    /**
     * 候选优先：对话当轮算出来的档位就是客户在表格里看到的那份，
     * 报告必须原样采用（Q3：对话推荐什么、报告就是什么）。
     * 只有在任务状态里确实没有候选（老会话 / 任务状态被清理）时，
     * 才退回按图集参考行重查一遍。
     */
    const systemNameOf = (systemId: string, fallback?: string | null) => {
      if (fallback) return fallback
      const index = (part.systemScope ?? []).indexOf(systemId)
      return (index >= 0 ? systemNames[index] : systemNames[0]) ?? ""
    }
    const conversationTierRows = (await loadConversationTierRows(app, conversationId))
      .filter(row => row.systemId == null || systemIds.includes(row.systemId))
      .filter(row => !part.calculationMode || !row.mode || row.mode === part.calculationMode)
    const hasQualifiedConversationRows = conversationTierRows.some(row =>
      row.k != null && row.thickness != null && (targetK == null || Number(row.k) <= Number(targetK) + 1e-9)
    )
    const rawDbRows = hasQualifiedConversationRows
      ? []
      : await app.db.select({
        code: constructionSchemes.schemeCode,
        systemId: constructionSchemes.systemId,
        systemName: sql<string | null>`null`,
        thickness: thermalReferenceRows.thicknessMm,
        k: thermalReferenceRows.kValue,
        rTotal: thermalReferenceRows.totalThermalResistance,
        pageLabel: thermalReferenceRows.sourcePageLabel,
        mode: thermalReferenceRows.calculationMode
      }).from(thermalReferenceRows)
        .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
        /**
         * 报告的档位也必须按默认构造筛：对话推荐用的是默认构造（A1-1），
         * 报告如果还从全部构造里挑最薄，就会出现「对话说 20mm、报告写 25mm」的自相矛盾。
         */
        .where(and(
          inArray(constructionSchemes.systemId, systemIds),
          or(
            eq(constructionSchemes.isDefault, true),
            sql`not exists (select 1 from construction_schemes c2 where c2.system_id = ${constructionSchemes.systemId} and c2.is_default)`
          )
        ))
        .orderBy(asc(thermalReferenceRows.thicknessMm))
    const tierRows: ConversationTierRow[] = hasQualifiedConversationRows
      ? conversationTierRows
      : rawDbRows.map(row => {
        const rowSysName = systemNameOf(String(row.systemId ?? ""), row.systemName)
        return {
          ...row,
          thickness: row.thickness == null ? null : displayThickness(rowSysName, Number(row.thickness), row.mode ?? part.calculationMode)
        }
      })
    const modeWanted = part.calculationMode ?? null
    const qualified = tierRows
      .filter(row => row.k != null && row.thickness != null)
      .filter(row => !modeWanted || !row.mode || row.mode === modeWanted)
      .filter(row => targetK == null || Number(row.k) <= Number(targetK) + 1e-9)
      /**
       * 同厚同 K 时按图集构造编号自然序，与对话侧 keepThinnestCompliant 完全一致。
       * 以前只按厚度排，平局由数据库返回顺序决定，
       * 于是「同样参数下应优先 D1-1」变成了随机命中 D2-1。
       */
      .sort((a, b) => Number(a.thickness) - Number(b.thickness) || compareSchemeCode(a.code, b.code))
    if (qualified.length) {
      const best = qualified[0]!
      const bestCode = String(best.code ?? "").trim()
      const bestSystemName = systemNameOf(String(best.systemId ?? ""), best.systemName) || systemNames[0] || ""
      let bestLayers = await loadConstructionLayers(app, bestSystemName, bestCode, part.calculationMode)
      if (!bestLayers?.length) {
        const fallback = layersByCode.get(bestCode) ?? layersByCode.get(bestCode.replace(/^(外墙|屋面|屋顶)/, "")) ?? []
        bestLayers = needsModeLayersReload(fallback, part.calculationMode) ? [] : fallback.map(normalizeLayerName)
      }
      applied = {
        code: bestCode || "按图集构造",
        systemId: String(best.systemId ?? ""),
        systemName: bestSystemName,
        thickness: Number(best.thickness),
        k: Number(best.k),
        rTotal: best.rTotal == null ? 1 / Number(best.k) : Number(best.rTotal),
        layers: bestLayers
      }
      /**
       * 参数表只列「每套体系的最薄达标档」。
       * 以前把所有合格档位全铺出来，多套体系能到十几二十行，客户翻着就晕；
       * 结论要看的是「这套做到目标 K 要几毫米」，完整档位回对话里看表更合适。
       */
      const seenSystem = new Set<string>()
      for (const row of qualified) {
        const systemId = String(row.systemId ?? "") || systemNameOf("", row.systemName) || String(row.code ?? "")
        if (seenSystem.has(systemId)) continue
        seenSystem.add(systemId)
        const systemName = systemNameOf(String(row.systemId ?? ""), row.systemName)
        const displayMm = Number(row.thickness)
        const entryCode = String(row.code ?? "")
        let rowLayers = await loadConstructionLayers(app, systemName, entryCode, part.calculationMode)
        if (!rowLayers?.length) {
          const fallback = layersByCode.get(entryCode) ?? layersByCode.get(entryCode.replace(/^(外墙|屋面|屋顶)/, "")) ?? []
          rowLayers = fallback.map(normalizeLayerName)
        }
        /**
         * 参数表要能看出「I 型板和 Ⅱ 型板不是同一种板」：图集对 I 型标 λ=0.005、
         * Ⅱ 型标 λ=0.008，只给厚度和 K，客户看不出差别在哪、也没法自己复核。
         */
        const coreLayer = rowLayers.find(layer => isCoreLayerName(layer.name) && num(layer.lambda) != null)
        const coreLambda = coreLayer ? num(coreLayer.lambda) : null
        const coreAlpha = coreLayer ? (Number(coreLayer.alpha) > 0 ? Number(coreLayer.alpha) : 1) : null
        parameterRows.push([
          String(row.code ?? ""), systemName,
          `${displayMm} mm`,
          coreLambda == null ? "—" : `${coreLambda}`,
          coreAlpha == null ? "—" : `${coreAlpha}`,
          row.rTotal == null ? fixed(1 / Number(row.k)) : String(row.rTotal),
          String(row.k), partName
        ])
        insulationEntries.push({
          code: entryCode,
          systemName,
          thickness: Number(row.thickness),
          k: Number(row.k),
          rTotal: row.rTotal == null ? 1 / Number(row.k) : Number(row.rTotal),
          layers: rowLayers
        })
      }
      qualifiedTotal = qualified.length
      if (best.pageLabel && !pageLabels.includes(String(best.pageLabel))) pageLabels.push(String(best.pageLabel))
    }
  }
  /**
   * 最后兜底：只有前面两条路径都没产出档位（候选缺失且参考行查不到）时，
   * 才从参考页的构造表反推。
   *
   * 这里以前是 `!applied || chosen.thicknessMm < applied.thickness`，
   * 会在对话已经定好档位后再被更薄的页面档位覆盖，直接破坏
   * 「对话推荐什么、报告就是什么」。现在只在前两条路径全空时才接管。
   */
  for (const page of pages) {
    if (applied || parameterRows.length) break
    const renderModel = page.renderModel as { constructions?: Array<Record<string, unknown>> } | undefined
    for (const construction of renderModel?.constructions ?? []) {
      const code = String(construction.constructionCode ?? "")
      // 图集里的 systemName 常为空，用对话确认的系统全名，构造编号只作标识
      const systemName = systemNames[0] ?? String(construction.systemName ?? "")
      const layers = Array.isArray(construction.layers) ? construction.layers as Array<Record<string, unknown>> : []
      const options = Array.isArray(construction.options) ? construction.options as Array<Record<string, unknown>> : []
      const qualified = options.filter(option => option.kValue != null)
        .sort((a, b) => Number(a.thicknessMm) - Number(b.thicknessMm))
      const chosen = targetK != null
        ? qualified.find(option => Number(option.kValue) <= Number(targetK) + 1e-9) ?? qualified[0]
        : qualified[0]
      if (!chosen) continue
      if (!applied) {
        applied = {
          code, systemName, thickness: Number(chosen.thicknessMm),
          k: Number(chosen.kValue), rTotal: num(chosen.totalThermalResistance), layers
        }
      }
      // 参数表列出该构造下全部达标档位，客户要比较厚度与 K 时不用再回对话里查
      for (const option of qualified) {
        if (targetK != null && Number(option.kValue) > Number(targetK) + 1e-9) continue
        parameterRows.push([
          code, systemName, `${option.thicknessMm} mm`,
          option.totalThermalResistance == null ? "—" : String(option.totalThermalResistance),
          String(option.kValue), partName
        ])
      }
      if (targetK != null && Number(chosen.kValue) > Number(targetK) + 1e-9) {
        issues.push(`${code} 的选定档位 K=${chosen.kValue} 未满足目标 K ≤ ${Number(targetK).toFixed(2)}，请复核。`)
      }
    }
  }
  if (!applied) return null

  /**
   * 分层计算必须用分层页的层数据：当量页里 VICP 是一整层，没有包覆浆料，
   * 直接拿来算「保温层厚度」会少算两侧浆料（D1-1 少 25mm、D2-1 少 30mm）。
   */
  const isLayeredCalculation = part.calculationMode === "LAYERED"
  /**
   * 不看口径也补一次：当量构造里本来就没有浆料层，查不到就保持原样；
   * 分层构造则必须换成带浆料的那一版，否则推导表和结论会对不上。
   */
  if (needsModeLayersReload(applied.layers, part.calculationMode)) {
    const modeLayers = await loadConstructionLayers(app, applied.systemName || systemNames[0] || "", applied.code, part.calculationMode)
    if (modeLayers?.length) {
      applied = { ...applied, layers: modeLayers }
    }
  }
  /**
   * 保温层总厚度 = 芯材厚度 + 构造内其它保温层（包覆浆料、岩棉等）。
   * 客户核算是按图集一层层加的：D1-1 = 真空板 20 + 浆料 12.5×2 = 45mm。
   */
  const insulationExtraMm = applied.layers
    .filter(layer => INSULATION_LAYER_RE.test(String(layer.name ?? "")) && !isCoreLayerName(layer.name))
    .reduce((sum, layer) => sum + (Number(layer.thicknessMm) || 0), 0)
  /**
   * 当量口径按标准表 H 列（保温板成品厚度）出数，用定值固定层换算，不再依赖层数据。
   *
   * 层数据在这三种情况下都会算错，而且客户拿标准表一对就能看出来：
   *   薄抹灰当量页没有包覆浆料  → 18mm（应 28mm）
   *   CB 型没算抗裂砂浆         → 90mm（标准表 93mm）
   *   金属面夹心板层名对不上     → 75mm（标准表 65mm）
   * 分层口径保持按层数据算：那条路径要展示的是「芯材（真空绝热板）+ 浆料」的实际构成。
   */
  const plateFixed = plateThicknessFor(applied.systemName || systemNames[0] || "", applied.thickness, part.calculationMode)
  /**
   * 报告正文里指代「参与热工计算的那块芯板」时用图集自己的叫法，
   * 不写「芯材」这类内部术语：客户拿报告对图集，看到的名字应该和图集层名一致。
   *   单芯构造（Ⅰ/Ⅱ/Ⅲ型外模板、薄抹灰、装饰板、加气、屋面）→ 真空绝热板
   *   Y 型 → 岩棉条   CB/G/超低能耗 → 聚苯板
   */
  const appliedSystemName = applied.systemName || systemNames[0] || ""
  const coreTerm = /Y型.*外模板/.test(appliedSystemName) ? "岩棉条"
    : /外贴热固|复合保温板外贴/.test(appliedSystemName) ? "热固复合聚苯板（G型）"
      : /CB型|G型.*外模板|超低能耗/.test(appliedSystemName) ? "聚苯板"
        : "真空绝热板"
  /**
   * 分层口径优先用层数据实算（要展示「浆料 + 芯材 + 浆料」的实际构成），
   * 但层数据缺失时必须用定值兜底：薄抹灰 Ⅱ 型（A2-1）在知识库里只有一版层，
   * 里面没有包覆浆料层，实算会得到 10mm，而同族的 A1-1 算出 20mm——
   * 同一份报告里两套同族体系一个加浆料一个不加，客户一眼就看出来不对。
   */
  /**
   * `applied.thickness` 在出候选时已经按口径换算成**保温板成品厚度**了
   * （分层档是芯材 + 固定层，当量档本身就是板厚），报告只是展示，不能再加一次。
   * 2026-11-30 修：这里原先当量加 plateFixed、分层加 insulationExtraMm，
   * 结果当量 15mm 报成 25mm、分层 18mm 报成 28mm，厚度和 K 都对不上图集。
   */
  const insulationTotalMm = applied.thickness
  /**
   * 主墙体口径：客户要的是「按主墙体构造（A1-1 剪力墙）计算」这种说法。
   * 钢筋混凝土基层在薄抹灰体系里就是剪力墙，直接按这个叫法给客户看。
   */
  const isRoofPart = part.applicationPart === "ROOF"
  const roofTypeLabel = roofMatchTerms(applied.code)?.join("") ?? ""
  const wallLayerName = applied.layers
    .map(layer => String(layer.name ?? ""))
    .find(name => /钢筋混凝土|混凝土|砌块|加气混凝土/.test(name)) ?? ""
  const wallConstructionText = isRoofPart
    ? `${applied.code}${roofTypeLabel ? ` ${roofTypeLabel}` : ""}`
    : `${applied.code}${wallLayerName ? ` ${/钢筋混凝土/.test(wallLayerName) ? "剪力墙" : wallLayerName}` : ""}`
  const isInsulationLayer = (layer: Record<string, unknown>) => INSULATION_LAYER_RE.test(String(layer.name ?? ""))
  const hasExplicitVariableLayer = (layers: Array<Record<string, unknown>>) =>
    layers.some(layer => isInsulationLayer(layer) && !isSlurryLayerName(layer.name) && !num(layer.thicknessMm))
  const isVariableInsulationLayer = (layer: Record<string, unknown>, layers: Array<Record<string, unknown>>) => {
    if (!isInsulationLayer(layer) || isSlurryLayerName(layer.name)) return false
    return hasExplicitVariableLayer(layers) ? !num(layer.thicknessMm) : isCoreLayerName(layer.name)
  }
  const variableLayerThicknessFor = (
    systemName: string,
    totalPlateMm: number,
    layers: Array<Record<string, unknown>>,
    calculationMode?: string | null
  ) => {
    const fixedMm = plateThicknessFor(systemName, 0, calculationMode).fixedMm
    const hasFixedInsulation = layers.some(layer => isInsulationLayer(layer) && !isVariableInsulationLayer(layer, layers) && num(layer.thicknessMm) != null)
    const shouldSubtractFixed = calculationMode === "LAYERED" || hasFixedInsulation
    if (shouldSubtractFixed && fixedMm > 0 && totalPlateMm > fixedMm) {
      return Math.round((totalPlateMm - fixedMm) * 10) / 10
    }
    return totalPlateMm
  }
  const appliedVariableMm = variableLayerThicknessFor(appliedSystemName, applied.thickness, applied.layers, part.calculationMode)
  const insulationComposition = applied.layers
    .filter(layer => INSULATION_LAYER_RE.test(String(layer.name ?? "")))
    .map(layer => {
      const isVar = isVariableInsulationLayer(layer, applied!.layers)
      const mm = isVar ? appliedVariableMm : (Number(layer.thicknessMm) || 0)
      return `${String(layer.name ?? "保温层")} ${mm}mm`
    })
    .join(" + ")

  // ————— 一、项目概况 —————
  sections.push({
    heading: "一、项目概况",
    paragraphs: ["本报告依据客户在对话中确认的工程条件编制，条件逐项列示如下，后续计算全部以这些条件为前提。"],
    table: {
      headers: ["项目", "确认内容"],
      rows: [
        ["所在地区", regionText],
        ["建筑类型", buildingText],
        ["应用部位", partName],
        ["保温系统", systemNames.join("、") || applied.systemName],
        ["目标传热系数", targetText],
        ...(thicknessText ? [["保温层厚度要求", `${thicknessText}（按保温板含包覆浆料的总厚计）`] as string[]] : []),
        ["计算口径", modeName || "按客户确认口径"],
        /**
         * 与参数表、结论保持同一口径：一律报保温板成品厚度（含包覆浆料）。
         * 分层计算只影响 K 怎么算，不改变「保温板有多厚」这个实物事实。
         */
        ["推荐档位", `${applied.code}，保温层 ${insulationTotalMm}mm，K=${applied.k}`]
      ]
    }
  })

  // ————— 二、设计依据 —————
  sections.push({
    heading: "二、设计依据",
    paragraphs: [
      `（1）客户条件：本项目位于${regionText}，建筑类型为${buildingText}，需在${partName}部位采用${systemNames.join("、") || applied.systemName}，要求${targetText}${thicknessText ? `，且${thicknessText}` : ""}，按${modeName || "客户确认口径"}核算。以上条件均在对话中由客户逐项确认，是本报告的计算前提。`,
      "（2）计算方法：围护结构传热系数依据《民用建筑热工设计规范》GB 50176 计算，采用 K = 1/(Ri + ΣR + Re)。其中 Ri 为内表面换热阻，取 0.11 (m²·K)/W；Re 为外表面换热阻，取 0.04 (m²·K)/W；ΣR 为各构造层热阻之和。",
      `（3）构造层热阻按 R = δ/λ 计算，δ 为材料层厚度（m），λ 为材料导热系数（W/(m·K)）。各层厚度与导热系数取自 VICP 系统图集${pageLabels.length ? `第 ${pageLabels.join("、")} 页` : ""}的已确认构造数据（构造 ${applied.code}），报告中逐层列出，可对照图集原件核对。`,
      `（4）达标判据：客户要求 ${targetText}，计算所得 K 值小于等于该项即判定满足。`
    ]
  })

  // ————— 三、传热系数推导（每套达标体系一份）—————
  /**
   * 热阻口径必须分清：
   *   基础层（砂浆 / 混凝土 / 抹面…）R = δ/(λ·α)
   *   保温层按图集该层标注的 λ 与修正系数计算；图集缺 λ 时才用整墙 K 反算兜底。
   * 保温层要从「基础层」里整体排除，否则芯材热阻会被重复累加，
   * 反算出来的保温层热阻会变成负数（线上出现过 −1.531 这种数）。
   */
  const layerR = (layer: Record<string, unknown>, thicknessOverride?: number | null): number | null => {
    const thickness = thicknessOverride ?? num(layer.thicknessMm)
    const slurry = isSlurryLayerName(layer.name)
    const lambda = num(layer.lambda) ?? (slurry ? SLURRY_LAMBDA : null)
    const alpha = Number(layer.alpha) > 0 ? Number(layer.alpha) : (slurry ? SLURRY_ALPHA : 1)
    if (thickness == null || lambda == null) return null
    const stored = num(layer.rValue)
    if (stored != null) return stored
    return (thickness / 1000) / (lambda * alpha)
  }
  const alphaOf = (layer: Record<string, unknown>) => Number(layer.alpha) > 0 ? Number(layer.alpha) : 1
  /** 报告正文指代芯板时用图集自己的叫法：Y 型是岩棉条，CB/G/超低能耗是聚苯板，其余是真空绝热板 */
  const coreTermFor = (systemName: string) => /Y型.*外模板/.test(systemName) ? "岩棉条"
    : /外贴热固|复合保温板外贴/.test(systemName) ? "热固复合聚苯板（G型）"
      : /CB型|G型.*外模板|超低能耗/.test(systemName) ? "聚苯板"
        : "真空绝热板"

  /** 没有候选条目（老会话）时，退回第一套体系单份推导 */
  const thermalEntries = insulationEntries.length ? insulationEntries : [{
    code: applied.code,
    systemName: applied.systemName,
    thickness: applied.thickness,
    k: applied.k,
    rTotal: applied.rTotal ?? 1 / applied.k,
    layers: applied.layers
  }]

  const derivationBlocks: NonNullable<Section["blocks"]> = []
  for (const [entryIndex, entry] of thermalEntries.entries()) {
    const entrySystemName = entry.systemName || systemNames[0] || ""
    const entryCoreTerm = coreTermFor(entrySystemName)
    let entryLayers = entry.layers
    if (needsModeLayersReload(entryLayers, part.calculationMode)) {
      const modeLayers = await loadConstructionLayers(app, entrySystemName, entry.code, part.calculationMode)
      if (modeLayers?.length) entryLayers = modeLayers
    }
    // 回写给条目本身：对比章节要用基准体系的芯材 λ，从同一份层数据取，避免两处不一致
    entry.layers = entryLayers
    const entryDerivations: string[] = []
    const entryVariableMm = variableLayerThicknessFor(entrySystemName, entry.thickness, entryLayers, part.calculationMode)
    const showInnerCore = part.calculationMode === "LAYERED" || entryVariableMm < entry.thickness
    const variableLayerName = String(entryLayers.find(layer => isVariableInsulationLayer(layer, entryLayers))?.name ?? "").trim()
    const variableDisplayLabel = showInnerCore
      ? entryCoreTerm
      : (variableLayerName || entrySystemName.replace(/外保温系统|保温系统|系统$/, ""))
    const baseLayers = entryLayers.filter(layer => !isInsulationLayer(layer))
    const otherInsulationLayers = entryLayers.filter(layer => isInsulationLayer(layer) && !isVariableInsulationLayer(layer, entryLayers))
    const sumBaseR = baseLayers.reduce((sum, layer) => sum + (layerR(layer) ?? 0), 0)
    const sumOtherInsulationR = otherInsulationLayers.reduce((sum, layer) => sum + (layerR(layer) ?? 0), 0)
    const rTotalFromK = 1 / entry.k
    const rInsulation = rTotalFromK - R_INNER - R_OUTER - sumBaseR
    const rVip = rInsulation - sumOtherInsulationR
    const lambdaVip = rVip > 0 && entryVariableMm > 0 ? (entryVariableMm / 1000) / rVip : 0

    entryDerivations.push(
      `第一步，明确计算目标。按客户条件，${partName}部位采用${entrySystemName}（构造 ${entry.code}），需要满足 ${targetText}，按${modeName || "客户确认口径"}核算。下面从构造层参数出发逐层推算。`
    )
    entryDerivations.push(
      `第二步，确定构造层参数。选用构造 ${entry.code}，逐层厚度、导热系数与热阻如下（${showInnerCore ? `保温板总厚 ${entry.thickness}mm，其中${entryCoreTerm}厚度 ${entryVariableMm}mm` : `保温板厚度 ${entry.thickness}mm`}）：`
    )
    const layerRows: string[][] = []
    let coreUsedAtlasParams = false
    for (const layer of entryLayers) {
      const name = String(layer.name ?? "构造层")
      const isCore = isVariableInsulationLayer(layer, entryLayers)
      const thicknessMm = isCore ? entryVariableMm : (num(layer.thicknessMm) ?? null)
      const lambda = num(layer.lambda) ?? (isSlurryLayerName(name) ? SLURRY_LAMBDA : null)
      if (thicknessMm == null || lambda == null) continue
      // 芯材按「所选档位厚度 + 图集 λ 与 α」现算；不能用层里存档的 rValue（那是别的档位）
      const coreAtlasR = isCore ? (thicknessMm / 1000) / (lambda * alphaOf(layer)) : null
      const rValue = isCore ? (coreAtlasR ?? (rVip > 0 ? rVip : null)) : layerR(layer, thicknessMm)
      if (rValue == null) continue
      if (isCore && coreAtlasR != null) coreUsedAtlasParams = true
      const lambdaText = isCore && coreAtlasR == null ? fixed(lambdaVip, 4) : `${lambda}`
      layerRows.push([name, `${thicknessMm}`, lambdaText, `${alphaOf(layer)}`, fixed(rValue)])
      entryDerivations.push(isCore && coreAtlasR == null
        ? `　· ${name}：δ = ${thicknessMm}mm，R = ${fixed(rValue)} (m²·K)/W（图集未给该层 λ，按整墙 K 反算的等效值）`
        : `　· ${name}：δ = ${thicknessMm}mm，λ = ${lambdaText}${isCore ? `，修正系数 α = ${alphaOf(layer)}` : ""}，R = ${fixed(rValue)} (m²·K)/W`)
    }
    const slurryNote = entryLayers.some(layer => isSlurryLayerName(layer.name) && num(layer.lambda) == null)
      ? `包覆浆料层按图集标注取 λ=${SLURRY_LAMBDA}、修正系数 ${SLURRY_ALPHA}（知识库该层未解析出这两列）。` : ""
    entryDerivations.push(coreUsedAtlasParams
      ? `　· 注：${variableDisplayLabel}（${entrySystemName}）的 λ 与修正系数 α 均取自图集该层标注，热阻按 R = δ/(λ·α) 计算；${showInnerCore ? "保温板总厚包含板内固定包覆/复合层。" : "按图集当量整板参数计。"}${slurryNote}`
      : `　· 注：图集未给该层 λ，上表 λ 为按整墙 K 反算的等效值，仅供参考；产品标称值与修正系数以产品参数表和对比表为准。${slurryNote}`)
    entryDerivations.push(
      `第三步，累加基础构造层热阻。ΣR基础 = ${baseLayers.map(layer => fixed(layerR(layer) ?? 0)).join(" + ")} = ${fixed(sumBaseR)} (m²·K)/W（保温层不计入基础层）。`
    )
    if (coreUsedAtlasParams) {
      /**
       * 图集参数齐全时不再反算：保温层热阻就是各保温层 δ/(λ·α) 之和，
       * 与基础层、内外表面换热阻相加得到 R0，K = 1/R0。这样 λ、α、R、K 四者互相可核，
       * 且 K 是对图集整墙值的独立复算，而不是把图集 K 绕一圈再宣称「一致」。
       */
      const insulationLayerR = entryLayers.filter(isInsulationLayer).reduce((sum, layer) => {
        if (isVariableInsulationLayer(layer, entryLayers)) {
          const lambda = num(layer.lambda)
          return lambda == null ? sum : sum + (entryVariableMm / 1000) / (lambda * alphaOf(layer))
        }
        return sum + (layerR(layer) ?? 0)
      }, 0)
      const totalR = R_INNER + sumBaseR + insulationLayerR + R_OUTER
      const computedK = 1 / totalR
      const matchesAtlas = Math.abs(computedK - entry.k) <= 0.002
      entryDerivations.push(
        `第四步，累加保温层热阻。保温层按各层 δ/(λ·α) 累加，其中 ${variableDisplayLabel} ${entryVariableMm}mm 按图集 λ 与修正系数计算，合计 R保温 = ${fixed(insulationLayerR)} (m²·K)/W。`
      )
      entryDerivations.push(
        `第五步，复核总热阻与传热系数。R0 = Ri + ΣR基础 + R保温 + Re = ${fixed(R_INNER, 2)} + ${fixed(sumBaseR)} + ${fixed(insulationLayerR)} + ${fixed(R_OUTER, 2)} = ${fixed(totalR)} (m²·K)/W；K = 1 / R0 = ${fixed(computedK)} W/(m²·K)，${matchesAtlas ? `与图集标注的 K = ${entry.k} 一致` : `图集标注为 K = ${entry.k}，两者存在差异，达标判定以图集值为准`}。`
      )
    } else {
      entryDerivations.push(
        `第四步，反算保温层热阻。图集标注该档位传热系数 K = ${entry.k}，对应总热阻 R0 = 1 / ${entry.k} = ${fixed(rTotalFromK)} (m²·K)/W；扣掉内外表面换热阻与基础层热阻后，保温层合计热阻 R保温 = ${fixed(rTotalFromK)} − ${fixed(R_INNER, 2)} − ${fixed(R_OUTER, 2)} − ${fixed(sumBaseR)} = ${fixed(rInsulation)} (m²·K)/W`
          + (otherInsulationLayers.length
            ? `，其中包覆浆料/岩棉等夹层 ${otherInsulationLayers.map(layer => `${String(layer.name ?? "")} ${fixed(layerR(layer) ?? 0)}`).join("、")}，${entryCoreTerm}自身热阻 ${fixed(rVip)} (m²·K)/W，按复合板整体计（含板内包覆浆料）。`
            : `，该热阻按复合板整体计（含板内包覆浆料）。`)
      )
      entryDerivations.push(
        `第五步，复核总热阻与传热系数。R0 = Ri + ΣR基础 + R保温 + Re = ${fixed(R_INNER, 2)} + ${fixed(sumBaseR)} + ${fixed(rInsulation)} + ${fixed(R_OUTER, 2)} = ${fixed(rTotalFromK)} (m²·K)/W；K = 1 / R0 = ${fixed(entry.k)} W/(m²·K)，即图集当量口径给定值。`
      )
    }
    entryDerivations.push(
      targetK == null
        ? `第六步，结论。在上述构造与 ${variableDisplayLabel} ${entryVariableMm}mm 条件下（保温层合计 ${entry.thickness}mm），传热系数 K = ${entry.k} W/(m²·K)。`
        : `第六步，达标判定。K = ${fixed(entry.k)} W/(m²·K) ${entry.k <= Number(targetK) + 1e-9 ? "≤" : ">"} ${Number(targetK).toFixed(2)} W/(m²·K)，${entry.k <= Number(targetK) + 1e-9 ? "满足客户提出的传热系数要求，可以采用该档位。" : "不满足客户要求，需加厚保温层或改用其他系统。"}`
    )
    // 保温层单独成行，仅当层表里没有可变保温层时补（当量页把 VICP 整体当一层的情况）
    if (!layerRows.some(row => entryLayers.some(layer => String(layer.name ?? "") === row[0] && isVariableInsulationLayer(layer, entryLayers)))) {
      const fallbackLambda = coreUsedAtlasParams ? "见产品参数表" : fixed(lambdaVip, 4)
      const fallbackName = showInnerCore ? `保温层（${entryCoreTerm}）` : variableDisplayLabel
      layerRows.push([fallbackName, `${entryVariableMm}`, fallbackLambda, "—", `${fixed(rVip)}`])
    }

    derivationBlocks.push({
      type: "subheading",
      text: `${entryIndex + 1}. ${entrySystemName}（构造 ${entry.code}，保温板 ${entry.thickness}mm${showInnerCore ? `，${entryCoreTerm} ${entryVariableMm}mm` : ""}）`
    })
    for (const paragraph of entryDerivations) derivationBlocks.push({ type: "paragraph", text: paragraph })
    if (layerRows.length) {
      derivationBlocks.push({
        type: "table",
        headers: ["构造层", "厚度 (mm)", "导热系数 λ [W/(m·K)]", "修正系数 α", "热阻 R [(m²·K)/W]"],
        rows: layerRows
      })
    }
  }
  sections.push({
    heading: `${cnNumber(sections.length + 1)}、传热系数推导`,
    paragraphs: [
      thermalEntries.length > 1
        ? `本次共 ${thermalEntries.length} 套保温体系，下面逐套给出构造层参数与传热系数推导，每套附一张逐层表，可分别对照图集相应页次核对。`
        : `本套保温体系的构造层参数与传热系数推导如下，可对照图集相应页次核对。`
    ],
    blocks: derivationBlocks
  })

  // ————— 五、产品参数表 —————
  if (parameterRows.length > 24) parameterRows.splice(24)
  sections.push({
    heading: `${cnNumber(sections.length + 1)}、产品参数表`,
    paragraphs: [
      `本次条件下共查得 ${qualifiedTotal || parameterRows.length} 个达标档位。下表只列每套体系的最薄达标档——做选型判断时看这一行就够，完整档位可在对话里展开表格查看。厚度列为保温板成品厚度（含包覆浆料等固定层）。`
    ],
    table: { headers: ["构造编号", "保温系统", "保温层总厚", "导热系数 λ [W/(m·K)]", "修正系数 α", "总热阻", "传热系数 K", "应用部位"], rows: parameterRows }
  })

  // ————— 六、与传统保温材料对比（仅当客户做过对比）—————
  if (comparison?.materials?.length) {
    const compareRows: string[][] = []
    /**
     * 第一行必须是 VICP 自己。
     *
     * 表头写的是「相对 VICP 倍数」，可是原来只列传统材料——客户看到「岩棉 7.0 倍」，
     * 翻遍表格找不到那个 1.0，等于把对比的基准方藏起来了（客户 2026-12-01 指出）。
     * 倍数分母一直是 applied.thickness（本报告最薄达标档），这里把它显式列出来。
     */
    const baseEntry = thermalEntries[0]
    const baseCoreLayer = (baseEntry?.layers ?? applied.layers)
      .find(layer => isCoreLayerName(layer.name) && num(layer.lambda) != null)
    const baseLambda = baseCoreLayer ? num(baseCoreLayer.lambda) : null
    /** 燃烧性能 A2 级：甲方《VICP板与传统保温材料对比表》防火等级行的标注值 */
    compareRows.push([
      `VICP复合保温板（${applied.systemName}）`,
      `${applied.thickness}`,
      "1.0 倍（基准）",
      "A2",
      baseLambda == null ? "—" : `${baseLambda}`
    ])
    for (const material of comparison.materials) {
      const name = String(material.name ?? "")
      if (!name) continue
      const targets = Array.isArray(material.thicknessAtTargets)
        ? material.thicknessAtTargets as Array<Record<string, unknown>> : []
      const matched = targetK == null ? targets[0] : targets.find(item => Math.abs(Number(item.targetK) - Number(targetK)) < 1e-9) ?? targets[0]
      const thickness = matched?.thicknessMm == null ? null : Number(matched.thicknessMm)
      // 热固复合这类倍数本身是区间的材料，报告里也要写全 132~159，不能只留下限
      const thicknessMax = matched?.thicknessMaxMm == null ? null : Number(matched.thicknessMaxMm)
      const thicknessText = thickness == null ? "—" : (thicknessMax != null && thicknessMax > thickness ? `${thickness}~${thicknessMax}` : `${thickness}`)
      compareRows.push([
        name,
        thicknessText,
        thickness == null || !applied.thickness ? "—" : `${(thickness / applied.thickness).toFixed(1)} 倍`,
        material.combustionGrade == null ? "—" : String(material.combustionGrade),
        material.thermalConductivity == null ? "—" : String(material.thermalConductivity)
      ])
    }
    if (compareRows.length) {
      sections.push({
        heading: `${cnNumber(sections.length + 1)}、与传统保温材料对比`,
        paragraphs: [
          `在同样满足 ${targetText} 的前提下，传统保温材料所需的厚度如下表。VICP 保温层仅需 ${applied.thickness}mm，厚度优势直接体现在外墙总厚度、锚固件长度和节点处理上。`,
          thermalEntries.length > 1
            ? `表中倍数以 ${applied.systemName} ${applied.thickness}mm（本报告最薄达标档）为基准；其余体系达标厚度分别为 ${thermalEntries.slice(1).map(entry => `${entry.thickness}mm`).join("、")}，同一种材料的倍数按各自厚度等比折算。`
            : `表中倍数以 ${applied.systemName} ${applied.thickness}mm 为基准。`,
          "厚度按《VICP板与传统保温材料对比表》的倍数换算（VICP 修正系数 1.25、其它材料 1.1 已折入倍数）。实际选型还应结合防火等级、施工条件与造价综合判断。"
        ],
        table: { headers: ["材料", "达到同目标的厚度 (mm)", "相对 VICP 倍数", "燃烧性能等级", "导热系数 [W/(m·K)]"], rows: compareRows }
      })
    }
  }

  /**
   * 推荐结论放最后：客户读报告的顺序是「条件 → 依据 → 推导 → 参数 → 对比 → 结论」，
   * 结论夹在推导和参数表之间，读到一半就被打断；放在末尾才收得住。
   */
  const showAppliedInnerCore = part.calculationMode === "LAYERED" || appliedVariableMm < insulationTotalMm
  sections.push({
    heading: `${cnNumber(sections.length + 1)}、推荐结论`,
    paragraphs: [
      `在满足 ${targetText} 的档位中，按${isRoofPart ? "屋面" : "主墙体"}构造（${wallConstructionText}）计算，推荐 ${applied.systemName || applied.code}（构造 ${applied.code}），保温板 ${insulationTotalMm}mm${insulationComposition ? `（${insulationComposition}）` : ""}${showAppliedInnerCore ? `，其中${coreTerm} ${appliedVariableMm}mm` : ""}，K=${Number(applied.k).toFixed(3)}，是当前条件下的最薄达标档；本次共查到 ${qualifiedTotal || parameterRows.length} 个达标档位。`,
      isRoofPart
        ? "选最薄达标档的理由：热工达标是硬性要求，厚度每多 5mm，屋面总厚度、找坡找平构造以及女儿墙、泛水节点高度都会跟着变。满足 K 值的前提下取最薄档，材料与工序成本最低。"
        : "选最薄达标档的理由：热工达标是硬性要求，厚度每多 5mm，外墙总厚度、锚固件长度、抹面与找平工作量、窗台与女儿墙节点的可用尺寸都会跟着变。满足 K 值的前提下取最薄档，材料与工序成本最低。",
      "若项目对防火、抗风压、耐久另有要求，可在上一节参数表所列档位中选更厚的构造，热工性能只会更宽裕；勾选后我可以按新档位重新出报告。"
    ]
  })

  /**
   * 名称按规则生成：以前所有报告都叫「保温系统方案报告」，
   * 报告列表里根本分不清是哪一份。规则只用本轮已确认的条件。
   */
  let projectName: string | null = null
  if (projectId) {
    const [project] = await app.db.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
    projectName = project?.name ?? null
  }
  const reportTitle = normalizeSolutionReportTitle(input.title)
    || buildSolutionReportTitle({ projectName, regionCode: task.task.regionCode, buildingType: task.task.buildingType,
      applicationPart: part.applicationPart, systemNames })

  const document = solutionSchemeDocumentSchema.parse({
    outputPolicy: SOLUTION_SCHEME_OUTPUT_POLICY,
    title: reportTitle,
    generatedAt: new Date().toISOString(),
    generatedByName: creatorName || "系统用户",
    conversationId,
    sections,
    issues,
    provenance: { conversationId, applicationPart: part.applicationPart, targetK, calculationMode: part.calculationMode }
  })

  const result = await app.db.transaction(async (tx) => {
    const [report] = await tx.insert(reports).values({
      projectId,
      conversationId,
      reportType: "solution_scheme",
      contentJson: { title: document.title, summary: SOLUTION_SCHEME_NOTICE, risks: issues },
      status: "QUEUED",
      createdById: userId
    }).returning()
    await tx.insert(reportSnapshots).values({
      reportId: report!.id,
      dataJson: document,
      generatedById: userId
    })
    const [taskRow] = await tx.insert(asyncTasks).values({
      queueName: QUEUE_NAMES.REPORT_GENERATION,
      jobType: "generate_report",
      businessType: "report",
      businessId: report!.id,
      payload: { reportId: report!.id }
    }).returning()
    return { reportId: report!.id, taskId: taskRow!.id }
  })

  await queueReportGeneration(app, { taskId: result.taskId, reportId: result.reportId })
  return { reportId: result.reportId, taskId: result.taskId, reused: false }
}

/**
 * 报告返回 null 时的精准原因诊断：区分「条件未齐」与「条件已齐但当前口径无达标档位」，
 * 并顺带探测另一计算口径（如当量无解 → 分层有解）以引导客户一键切换出报告。
 */
export async function diagnoseSolutionReportBlock(input: {
  app: FastifyInstance
  conversationId: string
  userId: string
}): Promise<{ reason: "MISSING_CONDITIONS" | "NO_QUALIFIED_TIER"; message: string; altMode?: "LAYERED" | "EQUIVALENT" }> {
  const { app, conversationId, userId } = input
  const task = await loadActiveTask(app.db, userId, conversationId)
  const part = task?.parts.find(item => (item.systemScope?.length ?? 0) > 0)
  if (!task || !part || part.targetK == null || !part.calculationMode) {
    return {
      reason: "MISSING_CONDITIONS",
      message: "出报告还需要先把条件定齐：保温系统、目标传热系数、按当量还是分层算。补齐后我马上生成。"
    }
  }
  const systemIds = (part.systemScope ?? []).filter(Boolean)
  const systemNames = (part as { systemScopeNames?: string[] }).systemScopeNames ?? []
  const sysLabel = systemNames.join("、") || "当前所选体系"
  const curMode = part.calculationMode
  const altMode: "LAYERED" | "EQUIVALENT" = curMode === "EQUIVALENT" ? "LAYERED" : "EQUIVALENT"
  const curModeLabel = MODE_LABEL[curMode] ?? curMode
  const altModeLabel = MODE_LABEL[altMode] ?? altMode
  const targetK = Number(part.targetK)

  const rows = await app.db.select({
    thickness: thermalReferenceRows.thicknessMm,
    k: thermalReferenceRows.kValue,
    mode: thermalReferenceRows.calculationMode
  }).from(thermalReferenceRows)
    .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
    .where(and(
      inArray(constructionSchemes.systemId, systemIds),
      or(
        eq(constructionSchemes.isDefault, true),
        sql`not exists (select 1 from construction_schemes c2 where c2.system_id = ${constructionSchemes.systemId} and c2.is_default)`
      )
    ))

  const curRows = rows
    .filter(r => r.k != null && r.thickness != null && r.mode === curMode)
    .sort((a, b) => Number(a.k) - Number(b.k))
  const altQualified = rows
    .filter(r => r.k != null && r.thickness != null && r.mode === altMode && Number(r.k) <= targetK + 1e-9)
    .sort((a, b) => Number(a.thickness) - Number(b.thickness))

  const bestCur = curRows[0]
  const curDesc = bestCur
    ? `${sysLabel}在${curModeLabel}下最厚 ${Number(bestCur.thickness)}mm 档位的传热系数为 K=${Number(bestCur.k).toFixed(3)}，达不到 K≤${targetK}`
    : `${sysLabel}在${curModeLabel}下没有满足 K≤${targetK} 的达标档位`

  if (altQualified.length) {
    const bestAlt = altQualified[0]!
    return {
      reason: "NO_QUALIFIED_TIER",
      altMode,
      message: `${curDesc}，暂时无法按${curModeLabel}生成达标报告。但改用${altModeLabel}可以满足（最低可做到 K=${Number(bestAlt.k).toFixed(3)}）。要改按${altModeLabel}并直接生成报告吗？`
    }
  }
  return {
    reason: "NO_QUALIFIED_TIER",
    message: `${curDesc}，暂时无法生成达标报告。建议适当放宽传热系数要求，或换用超低能耗/CB型外模板后再生成报告。`
  }
}
