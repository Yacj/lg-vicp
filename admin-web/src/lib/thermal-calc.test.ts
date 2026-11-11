import { describe, expect, it } from 'vitest'
import type { ThermalCalcRecord } from '@/types/thermal'
import {
  formatThermalNumber,
  layersResistanceSum,
  thermalCalcComplianceLabel,
  thermalCalcEvidence,
  thermalCalcEvidenceRefText,
  thermalCalcLayerRows,
  thermalCalcProductResistanceHint,
  thermalCalcProductResistanceLabel,
  thermalCalcReferenceVerification,
  thermalCalcResultSummary,
  thermalCalcThicknessLabel,
  thermalCalcVerificationConsistent,
} from './thermal-calc'

function record(extra: Partial<ThermalCalcRecord> = {}): ThermalCalcRecord {
  return {
    createdAt: '2026-06-01T00:00:00.000Z',
    createdById: null,
    formulas: {},
    id: 'rec-1',
    input: { thicknessMm: 25 },
    layers: [],
    limitVersion: null,
    mode: 'EQUIVALENT',
    parameters: [],
    projectId: null,
    requestId: null,
    result: {},
    rule: null,
    ruleId: null,
    ruleVersion: null,
    standard: null,
    standardLimitId: null,
    steps: [],
    ...extra,
  }
}

describe('formatThermalNumber', () => {
  it('keeps 8 decimals without trailing zeros', () => {
    expect(formatThermalNumber(4.3068221)).toBe('4.3068221')
    expect(formatThermalNumber(0.035)).toBe('0.035')
    expect(formatThermalNumber(3)).toBe('3')
    expect(formatThermalNumber(null)).toBe('—')
  })
})

describe('thermalCalcResultSummary', () => {
  it('reads the snapshot and prefers rounded values', () => {
    const summary = thermalCalcResultSummary(
      record({
        result: {
          compliant: true,
          kValue: 0.43211111,
          kValueRounded: 0.432,
          limitKValue: 0.45,
          productResistance: 1.2345678,
          productResistanceRounded: 1.235,
          totalResistance: 1.5,
          totalResistanceRounded: 1.5,
        },
        rule: { code: 'RULE-1', name: '整体当量法', usage: '外墙' },
        standard: { basisName: 'GB 55015', clauseRef: '3.1.2' },
      })
    )
    expect(summary.kValue).toBe(0.432)
    expect(summary.productResistance).toBe(1.235)
    expect(summary.limitKValue).toBe(0.45)
    expect(summary.compliant).toBe(true)
    expect(summary.ruleCode).toBe('RULE-1')
    expect(summary.standardClause).toBe('3.1.2')
    expect(summary.candidateCount).toBe(0)
  })

  it('falls back to the first candidate for reference-table snapshots', () => {
    const summary = thermalCalcResultSummary(
      record({
        mode: 'REFERENCE_TABLE',
        result: {
          candidates: [
            {
              compliant: false,
              kValueRounded: 0.51,
              productThermalResistance: 1.1,
              thicknessMm: 30,
              totalThermalResistance: 1.4,
            },
          ],
        },
      })
    )
    expect(summary.kValue).toBe(0.51)
    expect(summary.productResistance).toBe(1.1)
    expect(summary.totalResistance).toBe(1.4)
    // 输入厚度优先于命中行厚度
    expect(summary.thicknessMm).toBe(25)
    expect(summary.compliant).toBe(false)
    expect(summary.candidateCount).toBe(1)
  })

  it('counts product layers and sums thickness from snapshot', () => {
    const summary = thermalCalcResultSummary(
      record({
        layers: [
          { layerOrder: 1, layerType: 'BASE_LAYER', thicknessM: 0.2 },
          { layerOrder: 2, layerType: 'PRODUCT_LAYER', thicknessM: 0.01 },
          { layerOrder: 3, layerType: 'PRODUCT_LAYER', thicknessM: 0.015 },
          { layerOrder: 4, layerType: 'PRODUCT_LAYER', thicknessM: 0.01 },
        ],
      })
    )
    expect(summary.productLayerCount).toBe(3)
    expect(summary.totalThicknessMm).toBe(235)
    expect(summary.productThicknessMm).toBe(35)
  })
})

describe('thermalCalcLayerRows', () => {
  it('maps resistance by step key, not by array index', () => {
    const rows = thermalCalcLayerRows(
      record({
        layers: [
          { layerOrder: 1, layerName: '基层墙体', layerType: 'BASE_LAYER', thicknessM: 0.2 },
          { layerOrder: 2, layerName: '保温层', layerType: 'PRODUCT_LAYER', thicknessM: 0.025 },
        ],
        steps: [
          // 只给产品层步骤（整体当量法 key 为 product_N），第 2 层不能被第 1 层的 R 顶替
          { key: 'product_2', value: 0.8 },
          { key: 'total', value: 1.2 },
        ],
      })
    )
    expect(rows.map((row) => row.order)).toEqual([1, 2])
    expect(rows[0]?.rValue).toBeNull()
    expect(rows[1]?.rValue).toBe(0.8)
    expect(rows[1]?.thicknessMm).toBe(25)
    expect(rows[0]?.layerTypeLabel).toBe('基层')
  })

  it('sorts layers by layerOrder and keeps unknown type raw', () => {
    const rows = thermalCalcLayerRows(
      record({
        layers: [
          { layerName: 'B', layerOrder: 2, layerType: 'OTHER_KIND' },
          { layerName: 'A', layerOrder: 1, layerType: 'FIXING_LAYER' },
        ],
      })
    )
    expect(rows.map((row) => row.name)).toEqual(['A', 'B'])
    expect(rows[1]?.layerTypeLabel).toBe('OTHER_KIND')
  })
})

describe('layersResistanceSum', () => {
  it('sums only layer/product steps and ignores other steps', () => {
    expect(
      layersResistanceSum(
        record({
          steps: [
            { key: 'layer_1', value: 0.11 },
            { key: 'product_2', rounded: 0.82, value: 0.81999 },
            { key: 'surface', value: 0.15 },
            { key: 'total', value: 4.9 },
          ],
        })
      )
    ).toBeCloseTo(0.92999, 5)
  })

  it('returns null when no layer step exists', () => {
    expect(layersResistanceSum(record({ steps: [{ key: 'total', value: 1 }] }))).toBeNull()
  })
})

describe('labels and hints', () => {
  it('labels thickness per mode and layer count', () => {
    expect(
      thermalCalcThicknessLabel({ ...thermalCalcResultSummary(record()), mode: 'LAYERED', productLayerCount: 1 })
    ).toBe('芯材厚度')
    expect(
      thermalCalcThicknessLabel({ ...thermalCalcResultSummary(record()), mode: 'EQUIVALENT', productLayerCount: 1 })
    ).toBe('产品厚度')
    expect(
      thermalCalcThicknessLabel({ ...thermalCalcResultSummary(record()), productLayerCount: 3 })
    ).toBe('产品总厚度（3 个子层）')
  })

  it('marks the product resistance scope only when it is partial', () => {
    const summary = thermalCalcResultSummary(
      record({ result: { productResistanceRounded: 4.8, productResistanceScope: 'PRODUCT_LAYER_ROWS_ONLY' } })
    )
    expect(thermalCalcProductResistanceLabel(summary)).toBe('产品层热阻 R（仅产品层行）')
    expect(thermalCalcProductResistanceHint(summary)).toContain('不等于产品整体热阻')
    expect(thermalCalcProductResistanceLabel({ ...summary, productResistanceScope: null })).toBe(
      '产品层热阻 R'
    )
    expect(thermalCalcProductResistanceHint({ ...summary, productResistanceScope: null })).toBeNull()
  })

  it('translates excel sheet refs and compliance states', () => {
    expect(thermalCalcEvidenceRefText('Sheet1')).toBe('工作表 1')
    expect(thermalCalcEvidenceRefText('3.3.1')).toBe('3.3.1')
    expect(thermalCalcEvidenceRefText(null)).toBeNull()
    expect(thermalCalcComplianceLabel(true)).toBe('满足要求')
    expect(thermalCalcComplianceLabel(false)).toBe('不满足要求')
    expect(thermalCalcComplianceLabel(null)).toBe('未判定（缺少地区限值）')
  })
})

describe('evidence', () => {
  it('prefers candidate evidence over rule/standard', () => {
    const evidence = thermalCalcEvidence(
      record({
        limitVersion: 2,
        result: {
          candidates: [
            {
              evidenceLevel: 'A',
              evidenceRef: 'Sheet2',
              evidenceSource: 'DB11/891',
            },
          ],
        },
        rule: { code: 'R-1', evidenceRef: 'rule-pdf', evidenceSource: '规则文件', version: 3 },
        standard: { basisName: 'GB 55015', clauseRef: '3.1.2', version: 4 },
      })
    )
    expect(evidence.source).toBe('DB11/891')
    expect(evidence.ref).toBe('Sheet2')
    expect(evidence.level).toBe('A')
    expect(evidence.ruleVersion).toBe(3)
    expect(evidence.limitVersion).toBe(4)
  })
})

describe('reference verification', () => {
  const verificationRecord = record({
    mode: 'REFERENCE_TABLE',
    result: {
      verification: {
        compare: {
          kValueDelta: 0.0002,
          kValueDeltaPercent: 0.05,
          referenceKValue: 0.4321,
          referenceProductResistance: 1.2,
          referenceTotalResistance: 1.5,
        },
        kValue: 0.4319,
        mode: 'EQUIVALENT',
        productResistance: 1.2,
        thicknessBasis: 'PRODUCT_TOTAL',
        totalResistance: 1.5,
      },
    },
  })

  it('reads the verification snapshot and tolerates tiny K deltas', () => {
    const verification = thermalCalcReferenceVerification(verificationRecord)
    expect(verification?.modeLabel).toBe('整体当量法（按产品总厚）')
    expect(verification?.thicknessBasis).toBe('PRODUCT_TOTAL')
    expect(verification).not.toBeNull()
    expect(thermalCalcVerificationConsistent(verification!)).toBe(true)
  })

  it('flags larger deltas and missing compare data', () => {
    const verification = thermalCalcReferenceVerification(
      record({
        result: {
          verification: {
            compare: { kValueDelta: 0.02, referenceKValue: 0.43 },
            mode: 'LAYERED',
          },
        },
      })
    )
    expect(thermalCalcVerificationConsistent(verification!)).toBe(false)
    expect(thermalCalcReferenceVerification(record())).toBeNull()
  })
})
