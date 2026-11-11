import assert from 'node:assert/strict'
import { test } from 'node:test'
import { referenceFixture } from '../test/fixtures/referencePage'
import { customerPageWarnings } from './referenceAnnotations'

test('识别诊断按实际构造和档位合并为具体资料说明，不抹去数值疑点或未知业务备注', () => {
  const model = referenceFixture().renderModel!
  model.warnings = [
    '第1组构造的基层材料或厚度尚未核验，请核对同组材料行',
    ...model.constructions[0]!.options.map((_, i) => `第1组构造第${i + 1}档仅有材料层/芯层热阻，产品整体热阻未核验，不作自动热工同步`),
    '原表190mm厚度与另一份资料不同，尚无修订依据。',
    '请勿用这条资料判断防火等级。',
    '资料原标页码4；本次按原图核验印刷页码22。',
  ]
  const before = JSON.stringify(model), notes = customerPageWarnings(model)
  assert.equal(notes.filter(note => note.includes('整板热阻比较')).length, 1)
  assert.ok(notes.some(note => note.includes('基层材料或厚度')))
  assert.ok(notes.includes(model.warnings[model.warnings.length - 3]!))
  assert.ok(notes.includes('请勿用这条资料判断防火等级。'))
  for (const text of ['未核验', '自动热工同步', '资料原标页码']) assert.ok(!notes.join().includes(text), text)
  assert.equal(JSON.stringify(model), before)
})
test('缺失防水数字的提示保留真实问题，字段填null的内部过程不显示；没有问题不虚构提示', () => {
  const model = referenceFixture().renderModel!
  model.warnings = ['构造标签中的防水等级书写不完整，缺失等级数字，waterproofGrade已填null。']
  assert.deepEqual(customerPageWarnings(model), ['原图中的防水等级数字不完整，无法确定具体等级。'])
  delete model.warnings
  assert.deepEqual(customerPageWarnings(model), [])
  assert.deepEqual(customerPageWarnings(undefined), [])
})
