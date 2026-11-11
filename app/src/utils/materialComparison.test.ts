import { strict as assert } from 'node:assert'
import { parseMaterialComparison } from './materialComparison.ts'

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

console.log('materialComparison: 全部通过')
