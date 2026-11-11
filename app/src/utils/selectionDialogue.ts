import type { SelectionBuildingType, SelectionComparator, SelectionPartCode, SelectionTaskPatchBody, SelectionTaskView } from '@/api/selection-types'

export interface SelectionDialogueFlags {
  comparisonDecided: boolean
  systems?: Array<{ id: string, name: string }>
}

export type SelectionDialogueAsk =
  | { kind: 'cityType', needCity: boolean, needType: boolean }
  | { kind: 'system' }
  | { kind: 'targetK', partId: string, applicationPart: SelectionPartCode }
  | { kind: 'calculationMode', partId: string, applicationPart: SelectionPartCode }
  | { kind: 'comparison' }
  | { kind: 'recommend' }
  | { kind: 'confirm' }

export type SelectionDialogueReply =
  | { type: 'ignore' }
  | { type: 'clarify', text: string }
  | { type: 'searchCity', keyword: string, buildingType?: SelectionBuildingType }
  | { type: 'patch', patch: Omit<SelectionTaskPatchBody, 'expectedRevision'>, comparisonDecided?: boolean }
  | { type: 'confirm' }

const CITY_AND_TYPE = '你的项目在哪个城市？民用还是公共建筑？'
const CITY_ONLY = '你的项目在哪个城市？'
const TYPE_ONLY = '这个项目是民用还是公共建筑？'

export function selectionDialoguePartName(part: SelectionPartCode) {
  return part === 'ROOF' ? '屋面' : '墙体'
}

export function currentSelectionAsk(task: SelectionTaskView | null, flags: SelectionDialogueFlags): SelectionDialogueAsk {
  if (!task)
    return { kind: 'cityType', needCity: true, needType: true }
  const missing = task.progress.nextMissingFields
  const needCity = missing.some(item => item.field === 'region' && item.blocking !== false)
  const needType = missing.some(item => item.field === 'buildingType')
  if (needCity || needType)
    return { kind: 'cityType', needCity, needType }

  const system = missing.find(item => item.field === 'applicationPart' || item.field === 'systemScope')
  if (system)
    return { kind: 'system' }

  const target = missing.find(item => item.field === 'targetK' && item.partId)
  if (target?.partId) {
    const part = task.parts.find(item => item.partId === target.partId)
    return { kind: 'targetK', partId: target.partId, applicationPart: part?.applicationPart ?? 'EXTERNAL_WALL' }
  }

  const mode = missing.find(item => item.field === 'calculationMode' && item.partId)
  if (mode?.partId) {
    const part = task.parts.find(item => item.partId === mode.partId)
    return { kind: 'calculationMode', partId: mode.partId, applicationPart: part?.applicationPart ?? 'EXTERNAL_WALL' }
  }

  const comparisonOpen = !flags.comparisonDecided && !task.comparisonRequested
  if (comparisonOpen && (task.progress.currentStep >= 4 || task.progress.canConfirm))
    return { kind: 'comparison' }

  if (missing.some(item => item.field === 'candidateDecision'))
    return { kind: 'recommend' }
  if (task.progress.canConfirm)
    return { kind: 'confirm' }
  return { kind: 'cityType', needCity: true, needType: true }
}

export function selectionQuestion(task: SelectionTaskView | null, flags: SelectionDialogueFlags) {
  const ask = currentSelectionAsk(task, flags)
  if (ask.kind === 'cityType') {
    if (ask.needCity && ask.needType)
      return CITY_AND_TYPE
    return ask.needCity ? CITY_ONLY : TYPE_ONLY
  }
  if (ask.kind === 'system')
    return '要设计什么系统？可以多选。有指定的体系就点选确认；没有的话，用已发布里最接近的，再确认一次。'
  if (ask.kind === 'targetK')
    return `${selectionDialoguePartName(ask.applicationPart)}要求的传热系数是多少？按小于等于来推荐。没有传热系数，这一步走不了。`
  if (ask.kind === 'calculationMode')
    return `${selectionDialoguePartName(ask.applicationPart)}的导热系数，按分层计算还是当量计算？`
  if (ask.kind === 'comparison')
    return '要不要出一份和传统保温材料的对比，看优劣？要的话会放进方案报告里。'
  if (ask.kind === 'recommend')
    return '多个型号按知识库优先推荐来选，数字越大越优先。推荐厚度按体系分开，每个体系有自己的最低厚度。请点下面要采用的型号。'
  return task?.comparisonRequested
    ? '可以生成方案了。回复「生成方案」，对比会写进报告里。'
    : '可以生成方案了。回复「生成方案」。'
}

export function selectionKnownLine(task: SelectionTaskView | null) {
  if (!task)
    return ''
  const bits: string[] = []
  if (task.regionResolution === 'RESOLVED' && (task.regionName || task.regionCode))
    bits.push(task.regionName || task.regionCode || '')
  if (task.buildingType === 'RESIDENTIAL')
    bits.push('民用')
  if (task.buildingType === 'PUBLIC')
    bits.push('公共建筑')
  for (const part of task.parts) {
    if (part.targetK == null)
      continue
    const sign = part.targetKComparator === 'LT' ? '<' : '≤'
    bits.push(`${selectionDialoguePartName(part.applicationPart)} ${sign}${part.targetK}`)
  }
  if (task.comparisonRequested)
    bits.push('需要和传统材料对比')
  return bits.filter(Boolean).join(' · ')
}

export function parseSelectionReply(task: SelectionTaskView | null, text: string, flags: SelectionDialogueFlags): SelectionDialogueReply {
  const ask = currentSelectionAsk(task, flags)
  const content = text.trim()
  if (!content)
    return { type: 'ignore' }

  if (ask.kind === 'cityType')
    return parseCityType(content, ask.needCity, ask.needType)
  if (ask.kind === 'system')
    return parseSystem(content, flags.systems ?? [])
  if (ask.kind === 'targetK')
    return parseTargetK(content, ask)
  if (ask.kind === 'calculationMode')
    return parseMode(content, ask)
  if (ask.kind === 'comparison')
    return parseComparison(content)
  if (ask.kind === 'confirm')
    return /生成方案|出方案|确认生成|生成报告/.test(content) ? { type: 'confirm' } : { type: 'ignore' }
  return { type: 'ignore' }
}

function parseCityType(text: string, needCity: boolean, needType: boolean): SelectionDialogueReply {
  const building = extractBuildingType(text)
  if (building === 'CONFLICT')
    return { type: 'clarify', text: '民用和公共建筑只能定一个。这个项目是哪一种？' }
  const buildingType = building === 'RESIDENTIAL' || building === 'PUBLIC' ? building : undefined
  const keyword = needCity ? cityKeyword(text) : null
  if (needCity && keyword)
    return { type: 'searchCity', keyword, ...(buildingType ? { buildingType } : {}) }
  if (needType && buildingType && !needCity)
    return { type: 'patch', patch: { buildingType } }
  if (building === 'PARENT')
    return { type: 'clarify', text: '民用建筑还要再分一下：是居住，还是公共建筑？' }
  if (needCity)
    return { type: 'clarify', text: needType ? CITY_AND_TYPE : CITY_ONLY }
  return { type: 'clarify', text: TYPE_ONLY }
}

function parseSystem(text: string, systems: Array<{ id: string, name: string }>): SelectionDialogueReply {
  const parts = mentionedParts(text)
  const named = systems.filter(item => item.name && text.includes(item.name))
  const wantsNearest = /你推荐|最接近|没有特定|没指定|随便|都可以/.test(text)
  if (named.length === 0 && wantsNearest) {
    if (systems.length === 1) {
      return systemPatch(parts.length ? parts : ['EXTERNAL_WALL'], [systems[0].id])
    }
    return { type: 'clarify', text: '已发布体系不止一个，请在上面点选要设计的系统。' }
  }
  if (named.length > 0)
    return systemPatch(parts.length ? parts : ['EXTERNAL_WALL'], named.map(item => item.id))
  if (parts.length > 0)
    return { type: 'patch', patch: { parts: parts.map(applicationPart => ({ applicationPart })) } }
  return { type: 'ignore' }
}

function systemPatch(parts: SelectionPartCode[], systemScope: string[]): SelectionDialogueReply {
  return {
    type: 'patch',
    patch: { parts: parts.map(applicationPart => ({ applicationPart, systemScope })) },
  }
}

function parseTargetK(text: string, ask: { partId: string, applicationPart: SelectionPartCode }): SelectionDialogueReply {
  const other = ask.applicationPart === 'ROOF' ? /外墙|墙体/ : /屋面|屋顶/
  const own = ask.applicationPart === 'ROOF' ? /屋面|屋顶/ : /外墙|墙体/
  if (other.test(text) && !own.test(text)) {
    return { type: 'clarify', text: `这句说的是另一个部位。当前要的是${selectionDialoguePartName(ask.applicationPart)}的传热系数。` }
  }
  const reading = readTargetK(text)
  if (reading === 'conflict')
    return { type: 'clarify', text: '「小于」和「小于等于」不要写在一起。按小于等于来说一个数，例如 0.30。' }
  if (!reading)
    return { type: 'clarify', text: `您好，麻烦您提供一下${selectionDialoguePartName(ask.applicationPart)}的传热系数。` }
  if (!/传热阻|传热系数|热阻|导热系数/.test(text))
    return { type: 'clarify', text: `您说的这个${reading.value}，是不是传热系数？` }
  return {
    type: 'patch',
    patch: {
      parts: [{
        applicationPart: ask.applicationPart,
        targetK: reading.value,
        targetKComparator: reading.comparator,
        targetKSource: 'USER_INPUT',
      }],
    },
  }
}

function parseMode(text: string, ask: { applicationPart: SelectionPartCode }): SelectionDialogueReply {
  const equivalent = text.includes('当量')
  const layered = text.includes('分层')
  if (equivalent && layered)
    return { type: 'clarify', text: '当量计算和分层计算只能选一种。' }
  if (!equivalent && !layered)
    return { type: 'clarify', text: `${selectionDialoguePartName(ask.applicationPart)}的导热系数，回复「当量」或「分层」。` }
  return {
    type: 'patch',
    patch: {
      parts: [{
        applicationPart: ask.applicationPart,
        calculationMode: equivalent ? 'EQUIVALENT' : 'LAYERED',
      }],
    },
  }
}

function parseComparison(text: string): SelectionDialogueReply {
  if (/不要|不用|不需要|先不用|不做对比/.test(text))
    return { type: 'patch', patch: { comparisonRequested: false }, comparisonDecided: true }
  if (/要对比|需要对比|做对比|出对比|对比一下|要一份|可以/.test(text))
    return { type: 'patch', patch: { comparisonRequested: true }, comparisonDecided: true }
  return { type: 'clarify', text: '回复「要对比」或「不用对比」。要的话，和传统保温材料的优劣会放进报告。' }
}

function extractBuildingType(text: string): SelectionBuildingType | 'PARENT' | 'CONFLICT' | null {
  const withoutParent = text.replaceAll('民用建筑', '')
  const residential = /居住建筑|民用住宅|住宅|民居/.test(withoutParent) || withoutParent.includes('民用')
  const publicBuilding = /公共建筑|公共|办公楼|办公|商业/.test(text)
  if (residential && publicBuilding)
    return 'CONFLICT'
  if (residential)
    return 'RESIDENTIAL'
  if (publicBuilding)
    return 'PUBLIC'
  if (text.includes('民用建筑'))
    return 'PARENT'
  return null
}

function cityKeyword(text: string) {
  const segments = text.split(/[\s,，。！？、；;]+/).map(item => item.trim()).filter(Boolean)
  for (const segment of segments) {
    let rest = segment
      .replace(/我的项目在|这个项目是|这个项目在|项目是|项目在/g, '')
      .replaceAll('民用建筑', '')
      .replace(/居住建筑|公共建筑|民用住宅|办公楼|商业建筑|住宅|民居|公共|民用|办公|商业/g, '')
    if (/外墙|屋面|屋顶|墙体|传热/.test(rest))
      continue
    rest = rest.replace(/[0-9.≤＜<>=]/g, '').replace(/[的了呢啊吧吗]/g, '')
    if (/^[\u4e00-\u9fa5]{2,8}$/.test(rest))
      return rest
  }
  return null
}

function mentionedParts(text: string): SelectionPartCode[] {
  const parts: SelectionPartCode[] = []
  if (/外墙|墙体/.test(text))
    parts.push('EXTERNAL_WALL')
  if (/屋面|屋顶/.test(text))
    parts.push('ROOF')
  return parts
}

function readTargetK(text: string): { value: number, comparator: SelectionComparator } | 'conflict' | null {
  const strictWord = text.includes('低于') || text.includes('严格小于') || (text.includes('小于') && !text.includes('小于等于'))
  const strictSign = /<(?!=)/.test(text)
  const inclusive = text.includes('不超过') || text.includes('不大于') || text.includes('小于等于') || text.includes('≤') || text.includes('<=')
  const strict = strictWord || strictSign
  if (strict && inclusive)
    return 'conflict'
  const numbers = [...text.matchAll(/\d+(?:\.\d+)?/g)].map(item => Number(item[0])).filter(value => value > 0)
  const unique = [...new Set(numbers)]
  if (unique.length !== 1)
    return null
  return { value: unique[0], comparator: strict ? 'LT' : 'LTE' }
}
