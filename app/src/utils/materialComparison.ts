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
export function parseMaterialComparison(raw: unknown): MaterialComparisonPayload | null {
  if (!raw || typeof raw !== 'object')
    return null
  const data = raw as Record<string, unknown>
  const targetK = asNumber(data.targetK)
  if (targetK == null || targetK <= 0)
    return null
  const materials = Array.isArray(data.materials)
    ? data.materials.map(parseRow).filter((row): row is MaterialComparisonRow => Boolean(row))
    : []
  if (!materials.length)
    return null
  const targets = Array.isArray(data.targets)
    ? data.targets.map(asNumber).filter((value): value is number => value != null && value > 0)
    : []
  const vicpRaw = data.vicp && typeof data.vicp === 'object' ? data.vicp as Record<string, unknown> : null
  const vicpThickness = vicpRaw ? asNumber(vicpRaw.thicknessMm) : null
  return {
    targetK,
    fixedResistance: asNumber(data.fixedResistance) ?? 0,
    targets: targets.length ? targets : materials[0]!.thicknessAtTargets.map(item => item.targetK),
    vicp: vicpRaw && vicpThickness != null
      ? {
          name: asText(vicpRaw.name) ?? 'VICP',
          thicknessMm: vicpThickness,
          kValue: asNumber(vicpRaw.kValue) ?? 0,
          lambda: asNumber(vicpRaw.lambda),
          correctionFactor: asNumber(vicpRaw.correctionFactor),
          combustionGrade: asText(vicpRaw.combustionGrade),
        }
      : null,
    materials,
    notes: Array.isArray(data.notes) ? data.notes.map(asText).filter((note): note is string => Boolean(note)) : [],
  }
}
