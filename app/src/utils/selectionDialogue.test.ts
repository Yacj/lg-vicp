import type { SelectionTaskView } from '@/api/selection-types'
import { currentSelectionAsk, parseSelectionReply, selectionQuestion } from './selectionDialogue.ts'

let failed = 0
let passed = 0

function assert(condition: unknown, name: string) {
  if (condition) {
    passed += 1
    console.log(`ok  ${name}`)
    return
  }
  failed += 1
  console.error(`FAIL  ${name}`)
}

function task(partial: Partial<SelectionTaskView> & Pick<SelectionTaskView, 'progress' | 'parts'>): SelectionTaskView {
  return {
    taskId: 't',
    conversationId: 'c',
    projectId: null,
    revision: 1,
    status: 'EDITING',
    regionCode: null,
    regionName: null,
    regionResolution: null,
    buildingType: null,
    comparisonRequested: false,
    activePartId: null,
    confirmedSnapshotId: null,
    ...partial,
  }
}

const open = { comparisonDecided: false }

assert(selectionQuestion(null, open) === '你的项目在哪个城市？民用还是公共建筑？', '缺城市和建筑类型时一起问')

const cityReply = parseSelectionReply(null, '杭州办公楼', open)
assert(cityReply.type === 'searchCity' && cityReply.keyword === '杭州' && cityReply.buildingType === 'PUBLIC', '杭州办公楼拆成城市和公共建筑')

const parent = parseSelectionReply(null, '民用建筑', open)
assert(parent.type === 'clarify', '民用建筑不直接当成居住')

const wall = task({
  regionResolution: 'RESOLVED',
  buildingType: 'PUBLIC',
  parts: [{
    partId: 'wall',
    applicationPart: 'EXTERNAL_WALL',
    systemScope: ['s1'],
    targetK: null,
    targetKComparator: null,
    targetKSource: null,
    targetKNeedsRecheck: false,
    calculationMode: null,
    readiness: 'INCOMPLETE',
    invalidReason: null,
    solutionStateId: null,
  }],
  progress: {
    currentStep: 3,
    canEnterStep4: false,
    canConfirm: false,
    blockedPartIds: [],
    nextMissingFields: [{ step: 3, field: 'targetK', partId: 'wall', blocking: true, reason: '' }],
  },
})

assert(currentSelectionAsk(wall, open).kind === 'targetK', '缺传热系数时停在这一问')
const bare = parseSelectionReply(wall, '0.30', open)
assert(bare.type === 'clarify' && bare.text.includes('是不是传热系数'), '没写明指标时先确认是不是传热系数')
const kReply = parseSelectionReply(wall, '传热系数0.30', open)
assert(
  kReply.type === 'patch'
  && kReply.patch.parts?.[0]?.targetK === 0.3
  && kReply.patch.parts[0].targetKComparator === 'LTE',
  '写明传热系数且没写比较符时按小于等于',
)
const strict = parseSelectionReply(wall, '传热阻低于0.25', open)
assert(strict.type === 'patch' && strict.patch.parts?.[0]?.targetKComparator === 'LT', '低于才是严格小于')
assert(parseSelectionReply(wall, '屋面 0.2', open).type === 'clarify', '问墙体时不收下屋面的数')
assert(parseSelectionReply(wall, '好的', open).type === 'clarify', '没有传热系数不能继续')

const ready = task({
  regionResolution: 'RESOLVED',
  regionName: '杭州',
  buildingType: 'PUBLIC',
  parts: [],
  progress: {
    currentStep: 4,
    canEnterStep4: true,
    canConfirm: true,
    blockedPartIds: [],
    nextMissingFields: [{ step: 5, field: 'confirm', reason: '', blocking: false }],
  },
})
assert(currentSelectionAsk(ready, open).kind === 'comparison', '生成前先问要不要对比')
const compare = parseSelectionReply(ready, '要对比', open)
assert(compare.type === 'patch' && compare.patch.comparisonRequested === true, '要对比会写进任务')
assert(parseSelectionReply(ready, '生成方案', { comparisonDecided: true }).type === 'confirm', '生成方案走对话确认')
assert(selectionQuestion(ready, { comparisonDecided: true }).includes('生成方案'), '确认话术是生成方案')

if (failed > 0) {
  console.error(`${failed} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`${passed} passed`)
