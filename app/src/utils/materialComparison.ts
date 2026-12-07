import type { MaterialComparisonPayload, MaterialComparisonRow, MaterialComparisonThickness } from '@/api/material-comparison-types'

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function parseThickness(raw: unknown): MaterialComparisonThickness | null {
  if (!raw || typeof raw !== 'object')
    return null
  const item = raw as Record<string, unknown>
  const targetK = asNumber(item.targetK)
  if (targetK == null || targetK <= 0)
    return null
  const reason = item.reason === 'NO_LAMBDA' || item.reason === 'RESISTANCE_NOT_ENOUGH' ? item.reason : 'OK'
  return { targetK, thicknessMm: asNumber(item.thicknessMm), reason }
}

function parseRow(raw: unknown): MaterialComparisonRow | null {
  if (!raw || typeof raw !== 'object')
    return null
  const item = raw as Record<string, unknown>
  const name = asText(item.name)
  if (!name)
    return null
  const thickness = Array.isArray(item.thicknessAtTargets)
    ? item.thicknessAtTargets.map(parseThickness).filter((entry): entry is MaterialComparisonThickness => Boolean(entry))
    : []
  return {
    materialId: asText(item.materialId) ?? name,
    name,
    level: asText(item.level),
    /**
     * 同标准厚度比（「7~5 倍」）必须带上：不带的话表格「级别」那一行会退回显示
     * level（≤0.040），实时生成与历史回看就是两张不一样的表。
     */
    thicknessRatioVsVicp: asText(item.thicknessRatioVsVicp),
    combustionGrade: asText(item.combustionGrade),
    thermalConductivity: asNumber(item.thermalConductivity),
    correctionFactor: asNumber(item.correctionFactor),
    thicknessOptionsMm: Array.isArray(item.thicknessOptionsMm)
      ? item.thicknessOptionsMm.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      : [],
    thicknessAtTargets: thickness,
  }
}

/**
 * 校验并收敛后端下发的对比数据。
 * 没有对照材料或没有目标档位时不返回——避免渲染出一张只有 VICP 一列的空表。
 */
function parseVicp(raw: unknown) {
  const vicpRaw = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  const vicpThickness = vicpRaw ? asNumber(vicpRaw.thicknessMm) : null
  if (!vicpRaw || vicpThickness == null)
    return null
  return {
    name: asText(vicpRaw.name) ?? 'VICP',
    thicknessMm: vicpThickness,
    kValue: asNumber(vicpRaw.kValue) ?? 0,
    lambda: asNumber(vicpRaw.lambda),
    correctionFactor: asNumber(vicpRaw.correctionFactor),
    combustionGrade: asText(vicpRaw.combustionGrade),
    /**
     * VICP 各目标 K 下的所需厚度也要带上。
     * 丢了这一段，K≤0.25/0.20/0.15 三行会变成「—」，
     * 而历史记录走的是原始 metadata，三行显示「需 18mm / 23mm / 30mm」——同一张表两个样子。
     */
    thicknessAtTargets: Array.isArray(vicpRaw.thicknessAtTargets)
      ? vicpRaw.thicknessAtTargets.map(parseThickness).filter((entry): entry is MaterialComparisonThickness => Boolean(entry))
      : undefined,
  }
}

function parseMaterials(raw: unknown) {
  return Array.isArray(raw)
    ? raw.map(parseRow).filter((row): row is MaterialComparisonRow => Boolean(row))
    : []
}

function parseNotes(raw: unknown) {
  return Array.isArray(raw) ? raw.map(asText).filter((note): note is string => Boolean(note)) : []
}

function parseCore(raw: unknown): MaterialComparisonPayload | null {
  if (!raw || typeof raw !== 'object')
    return null
  const data = raw as Record<string, unknown>
  const targetK = asNumber(data.targetK)
  if (targetK == null || targetK <= 0)
    return null
  const materials = parseMaterials(data.materials)
  if (!materials.length)
    return null
  const targets = Array.isArray(data.targets)
    ? data.targets.map(asNumber).filter((value): value is number => value != null && value > 0)
    : []
  return {
    targetK,
    fixedResistance: asNumber(data.fixedResistance) ?? 0,
    targets: targets.length ? targets : materials[0]!.thicknessAtTargets.map(item => item.targetK),
    vicp: parseVicp(data.vicp),
    materials,
    notes: parseNotes(data.notes),
  }
}

export function parseMaterialComparison(raw: unknown): MaterialComparisonPayload | null {
  const core = parseCore(raw)
  if (!core)
    return null
  /**
   * 多套体系：后端把每套的完整对比放在 variants 里。
   * 漏掉它，客户选了两套也只会看到第一套——而且没有任何提示。
   */
  const variantList = Array.isArray((raw as Record<string, unknown>).variants)
    ? (raw as Record<string, unknown>).variants as unknown[]
    : []
  const variants = variantList
    .map(item => parseCore({ ...(item as Record<string, unknown>), targetK: core.targetK, targets: core.targets }))
    .filter((item): item is MaterialComparisonPayload => Boolean(item?.vicp))
    .map(item => ({
      vicp: item.vicp!,
      fixedResistance: item.fixedResistance,
      fixedResistanceBasis: (item as { fixedResistanceBasis?: 'FROM_CANDIDATE' | 'SURFACE_PLUS_SUBSTRATE' | 'SURFACE_ONLY' | null }).fixedResistanceBasis ?? null,
      materials: item.materials,
      notes: item.notes,
    }))
  return variants.length ? { ...core, variants } : core
}

/**
 * 渲染用：有 variants 就一张表一套体系，没有就返回原来那张。
 * 材料列必须跟着各自的基准热阻走，所以这里不合并成一张多列表。
 */
export function materialComparisonCards(comparison: MaterialComparisonPayload): MaterialComparisonPayload[] {
  const variants = comparison.variants ?? []
  if (variants.length <= 1)
    return [comparison]
  return variants.map(variant => ({ ...comparison, ...variant, variants: undefined }))
}

/**
 * 多张表下方只写一次的备注。
 *
 * 「该档位未单列其他层热阻…固定热阻 0.150」这句每套体系都不同，
 * 逐表重复整段话很吵；固定热阻已经标在每张表上方，这里只留一句指路 + 通用口径。
 */
export function materialComparisonSharedNotes(cards: MaterialComparisonPayload[]): string[] {
  const all = cards.flatMap(card => card.notes)
  const hasResistanceNote = all.some(note => note.startsWith('仅对比保温层厚度'))
  const generic = [...new Set(all.filter(note => !note.startsWith('仅对比保温层厚度')))]
  return hasResistanceNote
    ? ['仅对比保温层厚度：每套体系的基准固定热阻不同，见对应表格上方标注。', ...generic]
    : generic
}
