import type { AiSourceRef } from '@/api/types'
import { isUserFacingStatusText } from './aiAgentUi'

export interface ProcessingStep {
  key: string
  message: string
  status: 'active' | 'done' | 'error' | 'stopped'
  sources?: Array<{ title: string, pageLabel?: string }>
}

export interface ProcessingClock {
  processingStartedAt?: number
  processingFinishedAt?: number
}

/** 从本次请求开始计时，在首段正式回答或终止时冻结；不把整段输出耗时当作思考时长。 */
export function finishProcessingClock(clock: ProcessingClock, now = Date.now()) {
  if (Number.isFinite(clock.processingStartedAt) && clock.processingFinishedAt == null)
    clock.processingFinishedAt = Math.max(clock.processingStartedAt!, now)
}

export function processingSeconds(clock: ProcessingClock, now = Date.now()) {
  if (!Number.isFinite(clock.processingStartedAt))
    return null
  const end = clock.processingFinishedAt ?? now
  return Math.ceil(Math.max(0, end - clock.processingStartedAt!) / 1000)
}

export function processingTitle(active: boolean, seconds: number | null, status?: string) {
  const duration = seconds == null ? '' : `（${seconds}秒）`
  if (active)
    return `思考中${duration}`
  if (status === 'STOPPED')
    return `思考已停止${duration}`
  if (status === 'FAILED')
    return `思考未完成${duration}`
  return `已思考${duration}`
}

/** 将实际阶段合并为简短说明，资料只提书名；数值和结论仍在正式回答中展示。 */
export function processingNarrative(steps: ProcessingStep[], active: boolean) {
  const descriptions: Record<string, string> = {
    'images': '查看上传图片中的信息',
    'products': '查阅现有产品资料',
    'parameters': '核对所问参数及其来源',
    'knowledge': '检索知识库中的相关内容',
    'references': '查询相关参考做法并核对条件',
    'comparison': '查阅现有的对比依据',
    'calculation': '核对本次计算的条件',
    'calculation_read': '核对上次的计算记录',
    'tool:search_knowledge': '检索知识库中的相关内容',
    'tool:get_product_data': '查阅现有产品资料',
    'tool:thermal_calculate': '核对本次计算的条件',
    'tool:compare_products': '查阅现有的对比依据',
    'tool:compare_solutions': '核对参考做法之间的差异',
  }
  const done = [...new Set(steps.filter(step => step.status === 'done').map(step => descriptions[step.key]).filter(Boolean))]
  const running = [...new Set(steps.filter(step => step.status === 'active').map(step => descriptions[step.key]).filter(Boolean))]
  const understood = steps.some(step => step.key === 'understanding' && step.status === 'done')
  const interrupted = steps.some(step => step.status === 'error' || step.status === 'stopped')
  const paragraphs: string[] = []
  /**
   * 思考链要展示这次到底做了什么，而不是「我已梳理这次提问的重点」这种套话。
   * 后端每一步完成时都带着真实内容（查了什么条件、筛出几个档位、为什么这么筛），
   * 这里按执行顺序原样铺开；只有后端没给具体说明的步骤才退回通用短语。
   */
  const detailed = steps
    .filter(step => step.status === 'done' && step.message?.trim() && step.key !== 'understanding')
    .map(step => step.message!.trim())
  const detailedUnique = [...new Set(detailed)]
  if (detailedUnique.length) {
    paragraphs.push(...detailedUnique)
    // 后端没给说明的那几步，合并成一句补在后面
    const describedKeys = new Set(steps.filter(step => step.status === 'done' && step.message?.trim()).map(step => step.key))
    const silent = [...new Set(steps
      .filter(step => step.status === 'done' && !describedKeys.has(step.key) && step.key !== 'understanding')
      .map(step => descriptions[step.key]).filter(Boolean))]
    if (silent.length)
      paragraphs.push(`另外还${silent.join('、')}。`)
  }
  else if (done.length)
    paragraphs.push(`已${done.join('、')}。`)
  else if (understood)
    paragraphs.push(active ? '正在确认这次需要查找和核对的信息。' : '')
  else if (active)
    paragraphs.push('正在确认这次需要查找和核对的信息。')
  if (active && running.length)
    paragraphs.push(`目前正在${running.join('、')}。`)
  // 仅根据实际 SSE 调用记录/后端计算阶段展示能力，不读取模型推理或入参。
  const toolLabels: Record<string, string> = {
    'tool:search_knowledge': '知识库检索',
    'tool:get_product_data': '产品资料查询',
    'tool:thermal_calculate': '热工计算',
    'calculation': '热工计算',
    'calculation_read': '计算记录核对',
    'tool:compare_products': '产品参数对比',
    'tool:compare_solutions': '参考方案对比',
    'tool:get_report_types': '报告类型查询',
    'tool:generate_report_draft': '方案报告生成',
    'tool:generate_report': '方案报告生成',
  }
  const tools = [...new Set(steps.filter(step => step.status === 'done').map(step => toolLabels[step.key]).filter(Boolean))]
  if (tools.length)
    paragraphs.push(`本次使用了${tools.join('、')}服务。具体结果或还缺少的条件见下方回答。`)
  const activeTools = [...new Set(steps.filter(step => step.status === 'active').map(step => toolLabels[step.key]).filter(Boolean))]
  if (active && activeTools.length)
    paragraphs.push(`正在使用${activeTools.join('、')}服务处理你的请求。`)
  const titles = [...new Set(steps.flatMap(step => step.sources || []).map(source => source.title))]
  if (titles.length) {
    paragraphs.push(`本次查阅了${titles.slice(0, 3).map(title => `《${title}》`).join('、')}${titles.length > 3 ? '等资料' : '中的相关记录'}。${active ? '正在结合这些信息整理回答。' : interrupted ? '' : '整理后的内容见下方。'}`)
  }
  else if (!active && !interrupted && !paragraphs.length) {
    paragraphs.push('已完成这次问题的整理，回答见下方。')
  }
  if (interrupted)
    paragraphs.push(steps.some(step => step.status === 'stopped') ? '这次处理已停止。' : '本次处理有未完成的部分。')
  return paragraphs
}

export function mergeProcessingSources(previous: ProcessingStep['sources'], sources: readonly Partial<AiSourceRef>[]) {
  const items = new Map<string, { title: string, pageLabel?: string }>()
  for (const source of [...(previous || []), ...sources]) {
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, 180) : ''
    if (!title)
      continue
    const pageLabel = typeof source.pageLabel === 'string' ? source.pageLabel.trim().slice(0, 40) : ''
    items.set(`${title}\u0000${pageLabel}`, { title, ...(pageLabel ? { pageLabel } : {}) })
  }
  return [...items.values()].slice(0, 12)
}

/** 后端真实阶段与来源的展示投影，不解析用户原话、不生成查询或工程结论。 */
export function updateProcessingStep(steps: ProcessingStep[], input: {
  key: string
  message: string
  status?: ProcessingStep['status']
  sources?: Array<{ title: string, pageLabel?: string }>
}) {
  if (!isUserFacingStatusText(input.message))
    return steps
  const existing = steps.find(item => item.key === input.key)
  const next: ProcessingStep = {
    key: input.key,
    message: input.message.slice(0, 220),
    status: input.status || 'active',
    ...(existing?.sources?.length || input.sources?.length
      ? { sources: mergeProcessingSources(existing?.sources, input.sources || []) }
      : {}),
  }
  return existing
    ? steps.map(item => item.key === next.key ? next : item)
    : [...steps.slice(-29), next]
}

export function finishProcessing(steps: ProcessingStep[], status: 'done' | 'error' | 'stopped') {
  return steps.map(item => item.status === 'active'
    ? {
        ...item,
        status,
        message: status === 'done' ? '本步处理完成' : status === 'stopped' ? '本步已停止' : '本步未完成',
      }
    : item)
}

export function processingSourceLabels(sources: ProcessingStep['sources']) {
  const books = new Map<string, string[]>()
  for (const source of sources || []) {
    const pages = books.get(source.title) || []
    if (source.pageLabel && !pages.includes(source.pageLabel))
      pages.push(source.pageLabel)
    books.set(source.title, pages)
  }
  return [...books].map(([title, pages]) => ({ title, pages: pages.length ? `${pages.slice(0, 6).join('、')}${pages.length > 6 ? '等' : ''}` : '' }))
}
