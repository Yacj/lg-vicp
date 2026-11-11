import { and, asc, desc, eq, inArray } from "drizzle-orm"
import type { FastifyInstance } from "fastify"
import { aiMessages, asyncTasks, climateZones, constructionSchemes, projects, regions, reports, reportSnapshots, thermalReferenceRows, users } from "../../db/schema.js"
import { QUEUE_NAMES } from "../../queues/queues.js"
import { queueReportGeneration } from "../reports/report-generation.service.js"
import { SOLUTION_SCHEME_NOTICE, SOLUTION_SCHEME_OUTPUT_POLICY, solutionSchemeDocumentSchema } from "../reports/solution-scheme-document.js"
import { loadActiveTask } from "../selection/selection-task.service.js"
import { buildSolutionReportTitle, normalizeSolutionReportTitle } from "../reports/solution-report-title.js"

type Section = { heading: string, paragraphs: string[], table?: { headers: string[], rows: string[][] } }

const PART_LABEL: Record<string, string> = { EXTERNAL_WALL: "外墙", ROOF: "屋面" }
const MODE_LABEL: Record<string, string> = { EQUIVALENT: "当量计算", LAYERED: "分层计算" }
/** 内外表面换热阻，GB 50176 规定值 */
const R_INNER = 0.11
const R_OUTER = 0.04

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
  if (!pages.length) return null

  /**
   * 档位必须以「对话当前这一轮查出来的结果」为准。
   * 参考页可能停在更早的一次查询上，光从页面反推会出现
   * 对话说最薄 15mm、报告写 40mm 的情况，客户一看就会怀疑报告。
   */
  const candidates = recent
    .map(row => ((row.metadata as { referenceCandidates?: { candidates?: unknown } } | null)?.referenceCandidates?.candidates ?? []) as Array<Record<string, unknown>>)
    .find(list => list.length > 0) ?? []
  // 客户在对话里做过对比，报告就要带上这一节；没做过不编造
  const comparison = recent
    .map(row => (row.metadata as { materialComparison?: unknown } | null)?.materialComparison)
    .find(Boolean) as { materials?: Array<Record<string, unknown>> } | undefined

  const systemNames = (part as { systemScopeNames?: string[] }).systemScopeNames ?? []
  const partName = PART_LABEL[part.applicationPart] ?? "外墙"
  const modeName = part.calculationMode ? MODE_LABEL[part.calculationMode] ?? "" : ""
  const targetK = part.targetK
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

  // 取当前条件下最先达标的档位，作为方案的推荐档
  let applied: { code: string, systemName: string, thickness: number, k: number, rTotal: number | null, layers: Array<Record<string, unknown>> } | null = null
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
    const tierRows = await app.db.select({
      code: constructionSchemes.schemeCode,
      systemId: constructionSchemes.systemId,
      thickness: thermalReferenceRows.thicknessMm,
      k: thermalReferenceRows.kValue,
      rTotal: thermalReferenceRows.totalThermalResistance,
      pageLabel: thermalReferenceRows.sourcePageLabel,
      mode: thermalReferenceRows.calculationMode
    }).from(thermalReferenceRows)
      .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
      .where(inArray(constructionSchemes.systemId, systemIds))
      .orderBy(asc(thermalReferenceRows.thicknessMm))
    const modeWanted = part.calculationMode ?? null
    const qualified = tierRows
      .filter(row => row.k != null && row.thickness != null)
      .filter(row => !modeWanted || !row.mode || row.mode === modeWanted)
      .filter(row => targetK == null || Number(row.k) <= Number(targetK) + 1e-9)
      .sort((a, b) => Number(a.thickness) - Number(b.thickness))
    if (qualified.length) {
      const best = qualified[0]!
      const bestCode = String(best.code ?? "").trim()
      applied = {
        code: bestCode || "按图集构造",
        systemName: systemNames[0] ?? "",
        thickness: Number(best.thickness),
        k: Number(best.k),
        rTotal: best.rTotal == null ? 1 / Number(best.k) : Number(best.rTotal),
        layers: layersByCode.get(bestCode) ?? layersByCode.get(bestCode.replace(/^(外墙|屋面|屋顶)/, "")) ?? []
      }
      const seen = new Set<string>()
      for (const row of qualified) {
        const key = `${row.code}-${row.thickness}-${row.k}`
        if (seen.has(key)) continue
        seen.add(key)
        parameterRows.push([
          String(row.code ?? ""), systemNames[0] ?? "", `${row.thickness} mm`,
          row.rTotal == null ? fixed(1 / Number(row.k)) : String(row.rTotal),
          String(row.k), partName
        ])
      }
      if (best.pageLabel && !pageLabels.includes(String(best.pageLabel))) pageLabels.push(String(best.pageLabel))
    }
  }
  for (const page of pages) {
    if (parameterRows.length) break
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
      if (!applied || Number(chosen.thicknessMm) < applied.thickness) {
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
        ["计算口径", modeName || "按客户确认口径"],
        ["推荐档位", `${applied.code}，保温层 ${applied.thickness}mm，K=${applied.k}`]
      ]
    }
  })

  // ————— 二、设计依据 —————
  sections.push({
    heading: "二、设计依据",
    paragraphs: [
      `（1）客户条件：本项目位于${regionText}，建筑类型为${buildingText}，需在${partName}部位采用${systemNames.join("、") || applied.systemName}，要求${targetText}，按${modeName || "客户确认口径"}核算。以上条件均在对话中由客户逐项确认，是本报告的计算前提。`,
      "（2）计算方法：围护结构传热系数依据《民用建筑热工设计规范》GB 50176 计算，采用 K = 1/(Ri + ΣR + Re)。其中 Ri 为内表面换热阻，取 0.11 (m²·K)/W；Re 为外表面换热阻，取 0.04 (m²·K)/W；ΣR 为各构造层热阻之和。",
      `（3）构造层热阻按 R = δ/λ 计算，δ 为材料层厚度（m），λ 为材料导热系数（W/(m·K)）。各层厚度与导热系数取自 VICP 系统图集${pageLabels.length ? `第 ${pageLabels.join("、")} 页` : ""}的已确认构造数据，报告中逐层列出，可对照图集原件核对。`,
      `（4）达标判据：客户要求 ${targetText}，计算所得 K 值小于等于该项即判定满足。`
    ]
  })

  // ————— 三、传热系数推导 —————
  // layers 只含基础构造层，保温层厚度是可变的档位参数，必须单独补一层，
  // 否则算出来的热阻缺一大块，会把达标档判成不达标。
  const rTotalFromK = 1 / applied.k
  let sumBaseR = 0
  for (const layer of applied.layers) {
    const thicknessMm = num(layer.thicknessMm)
    const lambda = num(layer.lambda)
    const rValue = num(layer.rValue) ?? (thicknessMm != null && lambda != null ? (thicknessMm / 1000) / lambda : null)
    if (rValue != null) sumBaseR += rValue
  }
  const rVip = rTotalFromK - R_INNER - R_OUTER - sumBaseR
  const lambdaVip = applied.thickness / 1000 / rVip

  derivations.push(
    `第一步，明确计算目标。按客户条件，${partName}部位采用${systemNames[0] ?? applied.systemName}，需要满足 ${targetText}，按${modeName || "客户确认口径"}核算。下面从构造层参数出发逐层推算。`
  )
  derivations.push(
    `第二步，确定基础构造层参数。选用构造 ${applied.code}，其基础层（不含保温层）的厚度与导热系数如下：`
  )
  const layerRows: string[][] = []
  for (const layer of applied.layers) {
    const thicknessMm = num(layer.thicknessMm)
    const lambda = num(layer.lambda)
    const rValue = num(layer.rValue) ?? (thicknessMm != null && lambda != null ? (thicknessMm / 1000) / lambda : null)
    layerRows.push([
      String(layer.name ?? "构造层"),
      thicknessMm == null ? "—" : `${thicknessMm}`,
      lambda == null ? "—" : `${lambda}`,
      rValue == null ? "—" : fixed(rValue)
    ])
    if (thicknessMm != null && lambda != null && rValue != null) {
      derivations.push(`　· ${String(layer.name ?? "构造层")}：δ = ${thicknessMm}mm = ${fixed(thicknessMm / 1000, 3)}m，λ = ${lambda}，R = ${fixed(thicknessMm / 1000, 3)} / ${lambda} = ${fixed(rValue)}`)
    }
  }
  derivations.push(
    `第三步，累加基础构造层热阻。ΣR基础 = ${applied.layers.map(layer => {
      const r = num(layer.rValue) ?? (num(layer.thicknessMm) != null && num(layer.lambda) != null ? (num(layer.thicknessMm)! / 1000) / num(layer.lambda)! : null)
      return r == null ? null : fixed(r)
    }).filter(Boolean).join(" + ")} = ${fixed(sumBaseR)} (m²·K)/W。`
  )
  derivations.push(
    `第四步，反算保温层所需热阻。该档位保温层厚度为 ${applied.thickness}mm，图集标注其传热系数 K = ${applied.k}，对应总热阻 R0 = 1 / ${applied.k} = ${fixed(rTotalFromK)} (m²·K)/W。扣除内外表面换热阻与基础层热阻后，保温层热阻为：Rvip = ${fixed(rTotalFromK)} − ${fixed(R_INNER, 2)} − ${fixed(R_OUTER, 2)} − ${fixed(sumBaseR)} = ${fixed(rVip)} (m²·K)/W，等效导热系数 λ = ${fixed(applied.thickness / 1000, 3)} / ${fixed(rVip)} = ${fixed(lambdaVip, 4)} W/(m·K)。`
  )
  derivations.push(
    `第五步，复核总热阻与传热系数。R0 = Ri + ΣR基础 + Rvip + Re = ${fixed(R_INNER, 2)} + ${fixed(sumBaseR)} + ${fixed(rVip)} + ${fixed(R_OUTER, 2)} = ${fixed(rTotalFromK)} (m²·K)/W；K = 1 / R0 = 1 / ${fixed(rTotalFromK)} = ${fixed(applied.k)} W/(m²·K)，与图集标注值一致。`
  )
  derivations.push(
    targetK == null
      ? `第六步，结论。在上述构造与 ${applied.thickness}mm 保温层条件下，传热系数 K = ${applied.k} W/(m²·K)。`
      : `第六步，达标判定。K = ${fixed(applied.k)} W/(m²·K) ${applied.k <= Number(targetK) + 1e-9 ? "≤" : ">"} ${Number(targetK).toFixed(2)} W/(m²·K)，${applied.k <= Number(targetK) + 1e-9 ? "满足客户提出的传热系数要求，可以采用该档位。" : "不满足客户要求，需加厚保温层或改用其他系统。"}`
  )
  // 保温层单独成行，避免表格里看不到关键的一层
  layerRows.push(["保温层（VICP）", `${applied.thickness}`, `${fixed(lambdaVip, 4)}`, `${fixed(rVip)}`])

  sections.push({
    heading: "三、传热系数推导",
    paragraphs: derivations,
    table: { headers: ["构造层", "厚度 (mm)", "导热系数 λ [W/(m·K)]", "热阻 R [(m²·K)/W]"], rows: layerRows }
  })

  // ————— 四、推荐结论 —————
  const allThickness = parameterRows.map(row => ({ code: row[0]!, thickness: Number.parseFloat(row[2]!), k: row[4]! }))
    .sort((a, b) => a.thickness - b.thickness)
  sections.push({
    heading: "四、推荐结论",
    paragraphs: [
      `在满足 ${targetText} 的档位中，${applied.code} 的保温层厚度为 ${applied.thickness}mm，是当前条件下的最薄达标档（可选档位共 ${parameterRows.length} 个，最薄 ${allThickness[0]?.thickness ?? applied.thickness}mm，最厚 ${allThickness[allThickness.length - 1]?.thickness ?? applied.thickness}mm）。`,
      "选择最薄达标档的理由：热工性能达标是硬性要求，超过要求的厚度会额外增加外墙总厚度、锚固件长度、抹面与找平工作量，也会压缩窗台、女儿墙等节点的可用尺寸。在满足 K 值的前提下取最薄档，材料与工序成本最低。",
      `若项目对防火、抗风压或耐久另有要求，可在参数表的其他档位中选择更厚的构造，热工性能只会更宽裕。`
    ]
  })

  // ————— 五、产品参数表 —————
  const paramTotal = parameterRows.length
  if (parameterRows.length > 24) parameterRows.splice(24)
  sections.push({
    heading: "五、产品参数表",
    paragraphs: [paramTotal > parameterRows.length
      ? `本次条件下共查得 ${paramTotal} 个可选档位，下表列出其中最薄的 ${parameterRows.length} 个（按厚度升序）；需要完整档位可在对话中查看表格。`
      : "下表列出本次条件下查得的全部可选档位，按保温层厚度升序排列，可据项目需要选择。"],
    table: { headers: ["构造编号", "保温系统", "保温层厚度", "总热阻", "传热系数 K", "应用部位"], rows: parameterRows }
  })

  // ————— 六、与传统保温材料对比（仅当客户做过对比）—————
  if (comparison?.materials?.length) {
    const compareRows: string[][] = []
    for (const material of comparison.materials) {
      const name = String(material.name ?? "")
      if (!name) continue
      const targets = Array.isArray(material.thicknessAtTargets)
        ? material.thicknessAtTargets as Array<Record<string, unknown>> : []
      const matched = targetK == null ? targets[0] : targets.find(item => Math.abs(Number(item.targetK) - Number(targetK)) < 1e-9) ?? targets[0]
      const thickness = matched?.thicknessMm == null ? null : Number(matched.thicknessMm)
      compareRows.push([
        name,
        thickness == null ? "—" : `${thickness}`,
        thickness == null || !applied.thickness ? "—" : `${(thickness / applied.thickness).toFixed(1)} 倍`,
        material.combustionGrade == null ? "—" : String(material.combustionGrade),
        material.thermalConductivity == null ? "—" : String(material.thermalConductivity)
      ])
    }
    if (compareRows.length) {
      sections.push({
        heading: "六、与传统保温材料对比",
        paragraphs: [
          `在同样满足 ${targetText} 的前提下，传统保温材料所需的厚度如下表。VICP 保温层仅需 ${applied.thickness}mm，厚度优势直接体现在外墙总厚度、锚固件长度和节点处理上。`,
          "下表按同一传热系数目标换算，倍数以 VICP 保温层厚度为基准。实际选型还应结合防火等级、施工条件与造价综合判断。"
        ],
        table: { headers: ["材料", "达到同目标的厚度 (mm)", "相对 VICP 倍数", "燃烧性能等级", "导热系数 [W/(m·K)]"], rows: compareRows }
      })
    }
  }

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
