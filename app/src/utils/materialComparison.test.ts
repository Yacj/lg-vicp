import { strict as assert } from 'node:assert'
import { materialComparisonCards, materialComparisonSharedNotes, parseMaterialComparison } from './materialComparison.ts'

const payload = {
  targetK: 0.45,
  fixedResistance: 0.2516,
  targets: [0.45, 0.4, 0.35, 0.3],
  vicp: { name: 'I型VICP薄抹灰外保温系统', thicknessMm: 15, kValue: 0.369, lambda: null, correctionFactor: null, combustionGrade: null },
  materials: [
    {
      materialId: 'm1',
      name: 'EPS板',
      level: 'I',
      combustionGrade: 'B1',
      thermalConductivity: 0.039,
      correctionFactor: 1.1,
      thicknessOptionsMm: [20, 30, 50],
      thicknessAtTargets: [
        { targetK: 0.45, thicknessMm: 89, reason: 'OK' },
        { targetK: 0.3, thicknessMm: null, reason: 'RESISTANCE_NOT_ENOUGH' },
      ],
    },
  ],
  notes: ['仅对比保温层厚度'],
}

// 1) 正常解析
const parsed = parseMaterialComparison(payload)
assert.ok(parsed, '正常数据应解析成功')
assert.equal(parsed!.targetK, 0.45)
assert.equal(parsed!.materials[0]!.name, 'EPS板')
assert.deepEqual(parsed!.materials[0]!.thicknessOptionsMm, [20, 30, 50])
assert.equal(parsed!.materials[0]!.thicknessAtTargets[1]!.reason, 'RESISTANCE_NOT_ENOUGH')

// 2) 没有对照材料时返回 null：不能渲染只有 VICP 一列的"对比表"
assert.equal(parseMaterialComparison({ targetK: 0.45, materials: [] }), null, '没有传统材料应返回 null')

// 3) 目标 K 无效时返回 null
assert.equal(parseMaterialComparison({ targetK: 0, materials: payload.materials }), null, '目标 K 为 0 应返回 null')

// 4) 缺名的材料行被丢弃，其余保留
const partial = parseMaterialComparison({
  targetK: 0.45,
  targets: [0.45],
  materials: [{ name: '' }, payload.materials[0]],
})
assert.equal(partial!.materials.length, 1, '缺名材料行应被丢弃')

// 5) 目标档位缺失时从材料行回填
const fallback = parseMaterialComparison({ ...payload, targets: [] })
assert.deepEqual(fallback!.targets, [0.45, 0.3], '目标档位应回填自材料行')

// 6) VICP 缺厚度时不给假列
const noVicp = parseMaterialComparison({ ...payload, vicp: { name: 'VICP' } })
assert.equal(noVicp!.vicp, null, 'VICP 缺厚度应为 null')

// 7) 实时推送与历史回看必须同一张表：厚度比与 VICP 各目标厚度不能被解析丢掉
const full = parseMaterialComparison({
  targetK: 0.3,
  fixedResistance: 0.15,
  targets: [0.3, 0.25, 0.2],
  vicp: {
    name: 'I型VICP薄抹灰外保温系统',
    thicknessMm: 15,
    kValue: 0.282,
    lambda: 0.005,
    correctionFactor: 1,
    combustionGrade: 'A2',
    thicknessAtTargets: [
      { targetK: 0.3, thicknessMm: 15, reason: 'OK' },
      { targetK: 0.25, thicknessMm: 18, reason: 'OK' },
      { targetK: 0.2, thicknessMm: 23, reason: 'OK' },
    ],
  },
  materials: [{
    materialId: 'm-rock',
    name: '岩棉板',
    level: '≤0.040',
    thicknessRatioVsVicp: '7~5 倍',
    combustionGrade: 'A2',
    thermalConductivity: 0.04,
    correctionFactor: 1,
    thicknessOptionsMm: [],
    thicknessAtTargets: [{ targetK: 0.3, thicknessMm: 128, reason: 'OK' }],
  }],
})
assert.equal(full!.materials[0]!.thicknessRatioVsVicp, '7~5 倍', '厚度比要保留，否则「级别」行会显示成 λ 等级')
assert.equal(full!.vicp!.thicknessAtTargets?.[1]?.thicknessMm, 18, 'VICP 各目标厚度要保留，否则更严档位显示「—」')

// 8) 多套体系：variants 要保留，并渲染成多张表
const rowFor = (name: string, mm: number) => ({
  materialId: name, name, level: null, combustionGrade: 'A2', thermalConductivity: 0.04,
  correctionFactor: 1, thicknessOptionsMm: [], thicknessAtTargets: [{ targetK: 0.35, thicknessMm: mm, reason: 'OK' }],
})
const multi = parseMaterialComparison({
  ...payload,
  targetK: 0.35,
  variants: [
    { vicp: { name: 'I型超低能耗', thicknessMm: 60, kValue: 0.12 }, fixedResistance: 0.3, materials: [rowFor('岩棉板', 90)], notes: [] },
    { vicp: { name: 'Ⅱ型超低能耗', thicknessMm: 60, kValue: 0.19 }, fixedResistance: 1.2, materials: [rowFor('岩棉板', 120)], notes: [] },
  ],
})
assert.equal(multi!.variants?.length, 2, '两套体系的对比都要保留')
const cards = materialComparisonCards(multi!)
assert.equal(cards.length, 2, '两套体系应渲染两张表')
assert.equal(cards[1]!.vicp!.name, 'Ⅱ型超低能耗')
assert.equal(cards[1]!.materials[0]!.thicknessAtTargets[0]!.thicknessMm, 120, '第二张表要用自己的材料厚度')

// 9) 多表模式下共用备注只留一份：固定热阻那句每套都不同，改成「见表格上方」，通用口径去重
const notesCards = [
  { ...cards[0]!, fixedResistance: 0.15, notes: ['仅对比保温层厚度：该档位未单列其他层热阻、基层墙体未登记，固定热阻仅计内外表面换热阻，固定热阻 0.150 (m²·K)/W。', '传统材料厚度为按同一目标 K 反算的等效厚度，向上取整到 1mm；实际工程尚需按产品标准与构造做法复核。'] },
  { ...cards[1]!, fixedResistance: 0.16, notes: ['仅对比保温层厚度：该档位未单列其他层热阻、基层墙体未登记，固定热阻仅计内外表面换热阻，固定热阻 0.160 (m²·K)/W。', '传统材料厚度为按同一目标 K 反算的等效厚度，向上取整到 1mm；实际工程尚需按产品标准与构造做法复核。'] },
]
const shared = materialComparisonSharedNotes(notesCards)
assert.equal(shared.length, 2, '两套体系重复的备注应折成两条，而不是四条')
assert.ok(shared[0]!.includes('见对应表格上方'), '固定热阻改由每张表上方标注')
assert.ok(!shared[0]!.includes('0.150') && !shared[0]!.includes('0.160'), '不要把某一套的数值当成通用结论')
assert.ok(shared[1]!.includes('向上取整到 1mm'))

console.log('materialComparison: 全部通过')
