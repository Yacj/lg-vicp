/**
 * 网站采集的纯展示/转换逻辑：不依赖 React，便于单测。
 */
import { endOfDay, format, startOfDay } from 'date-fns'
import type {
  SiteCollectionFrequency,
  SiteReviewStatus,
  SiteTaskStatus,
} from '@/types/collection'

/** 只允许项目 Badge 已有的语义变体，避免自己拼颜色 */
export type BadgeTone =
  'secondary' | 'info' | 'success' | 'warning' | 'destructive-soft'

export const siteFrequencyLabels: Record<SiteCollectionFrequency, string> = {
  DAILY: '每天',
  WEEKLY: '每周',
  MANUAL: '仅手动',
}

export const siteFrequencyOptions: Array<{
  label: string
  value: SiteCollectionFrequency
}> = [
  { label: siteFrequencyLabels.DAILY, value: 'DAILY' },
  { label: siteFrequencyLabels.WEEKLY, value: 'WEEKLY' },
  { label: siteFrequencyLabels.MANUAL, value: 'MANUAL' },
]

export const siteTaskStatusMeta: Record<
  SiteTaskStatus,
  { label: string; tone: BadgeTone }
> = {
  PENDING: { label: '排队中', tone: 'secondary' },
  RUNNING: { label: '采集中', tone: 'info' },
  WAITING_CONFIRM: { label: '待确认', tone: 'warning' },
  COMPLETED: { label: '已完成', tone: 'success' },
  PARTIAL: { label: '部分成功', tone: 'warning' },
  FAILED: { label: '失败', tone: 'destructive-soft' },
  CANCELLED: { label: '已取消', tone: 'secondary' },
}

export const siteReviewStatusMeta: Record<
  SiteReviewStatus,
  { label: string; tone: BadgeTone }
> = {
  UNREVIEWED: { label: '未审核', tone: 'warning' },
  REVIEWED: { label: '已审核', tone: 'success' },
  REJECTED: { label: '已驳回', tone: 'destructive-soft' },
}

/** 与后端 `INFLIGHT = ['PENDING','RUNNING']` 对齐 */
const INFLIGHT_STATUSES: readonly SiteTaskStatus[] = ['PENDING', 'RUNNING']

export function isSiteTaskInflight(
  status: SiteTaskStatus | null | undefined
): boolean {
  return status ? INFLIGHT_STATUSES.includes(status) : false
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return format(date, 'yyyy-MM-dd HH:mm')
}

/** 记录筛选的时间区间 → 后端 `from` / `to`（左闭右闭，作用在采集时间） */
export function toCollectedRangeParams(
  range: { from: Date; to: Date } | null
): { from?: string; to?: string } {
  if (!range) return {}
  return {
    from: startOfDay(range.from).toISOString(),
    to: endOfDay(range.to).toISOString(),
  }
}

export interface SkillDraft {
  keywords: string[]
  /** 标注词：不参与过滤，只在命中时写进记录标签 */
  labelKeywords?: string[]
  includePatterns: string[]
  ignorePatterns: string[]
  /** 分页地址模板，必须含 {page}；空表示不翻页 */
  paginationTemplate?: string | null
  /** 共抓多少页（含第 1 页），空表示按后端默认 3 页 */
  maxListPages?: number | null
  /** 正文容器，#id 或 .class */
  contentHint?: string | null
}

/**
 * 生成 skills 原文。
 *
 * 后端 `parseCollectionSkill` 支持行内声明（`关键词：A、B`、`分页：/list?p={page}`），
 * 这里按同一格式输出，保证「界面填的值」与「后端解析结果」一致。
 */
export function buildSkillMarkdown(draft: SkillDraft): string {
  const lines: string[] = []
  const keywords = draft.keywords.map((item) => item.trim()).filter(Boolean)
  const labels = (draft.labelKeywords ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
  const includes = draft.includePatterns
    .map((item) => item.trim())
    .filter(Boolean)
  const ignores = draft.ignorePatterns
    .map((item) => item.trim())
    .filter(Boolean)
  if (keywords.length > 0) lines.push(`关键词：${keywords.join('、')}`)
  if (labels.length > 0) lines.push(`标注：${labels.join('、')}`)
  if (includes.length > 0) lines.push(`抓取：${includes.join('、')}`)
  if (ignores.length > 0) lines.push(`忽略：${ignores.join('、')}`)

  const pagination = draft.paginationTemplate?.trim() ?? ''
  if (pagination) {
    lines.push(`分页：${pagination}`)
    if (draft.maxListPages && draft.maxListPages > 1) {
      lines.push(`页数：${draft.maxListPages}`)
    }
  }
  const contentHint = draft.contentHint?.trim() ?? ''
  if (contentHint) lines.push(`正文：${contentHint}`)
  return lines.join('\n')
}

function splitSkillTokens(value: string): string[] {
  return value
    .split(/[、,，;；|]+|\s{2,}/)
    .map((item) => item.replace(/^\s*(?:[-*+]|\d+[.)])\s*/, '').trim())
    .filter((item) => item.length > 0 && item.length <= 120)
}

/**
 * 从 skills 原文里读回结构化草稿，用于编辑回填。
 *
 * 只认行内写法 `关键词：A、B` 与 `## 关键词` 段落，与后端 `parseCollectionSkill` 口径一致；
 * 解析不到时返回空数组，界面显示「未配置」，不猜测内容。
 */
export function readSkillDraft(markdown: string): SkillDraft {
  const text = (markdown ?? '').replace(/\r\n?/g, '\n')
  const keywords: string[] = []
  const labelKeywords: string[] = []
  const includePatterns: string[] = []
  const ignorePatterns: string[] = []
  let paginationTemplate: string | null = null
  let maxListPages: number | null = null
  let contentHint: string | null = null
  let section:
    | 'keywords'
    | 'labelKeywords'
    | 'includePatterns'
    | 'ignorePatterns'
    | 'pagination'
    | 'pageCount'
    | 'content'
    | null = null

  const push = (
    key: 'keywords' | 'labelKeywords' | 'includePatterns' | 'ignorePatterns',
    value: string
  ) => {
    const target =
      key === 'keywords'
        ? keywords
        : key === 'labelKeywords'
          ? labelKeywords
          : key === 'includePatterns'
            ? includePatterns
            : ignorePatterns
    target.push(...splitSkillTokens(value))
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue

    // Markdown 标题必须有空格分隔，否则 `#crgg` 这类正文容器会被误当成标题
    const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1]
    if (heading) {
      if (/(关键词|关键字|keyword)/i.test(heading)) section = 'keywords'
      else if (/(标注|标签|annotation|labels?)/i.test(heading))
        section = 'labelKeywords'
      else if (/(忽略|排除|不抓|不要|ignore|exclude|skip)/i.test(heading)) {
        section = 'ignorePatterns'
      } else if (/(分页|翻页|pagination)/i.test(heading)) {
        section = 'pagination'
      } else if (/(页数|翻页数|最多页数)/i.test(heading)) {
        section = 'pageCount'
      } else if (/(正文|正文容器|内容容器)/i.test(heading)) {
        section = 'content'
      } else if (/(抓取|页面范围|采集范围|范围|pages?|scope)/i.test(heading)) {
        section = 'includePatterns'
      } else section = null
      continue
    }

    const inline = /^([^：:]{2,20})[：:]\s*(.+)$/.exec(line)
    if (inline) {
      const label = inline[1] ?? ''
      const values = (inline[2] ?? '').trim()
      if (/(关键词|关键字|keyword)/i.test(label)) {
        push('keywords', values)
        section = null
        continue
      }
      if (/(标注|标签|annotation|labels?)/i.test(label)) {
        push('labelKeywords', values)
        section = null
        continue
      }
      if (/(忽略|排除|不抓|不要|ignore|exclude|skip)/i.test(label)) {
        push('ignorePatterns', values)
        section = null
        continue
      }
      if (/(分页|翻页|pagination)/i.test(label)) {
        paginationTemplate = values || null
        section = null
        continue
      }
      if (/(页数|翻页数|最多页数)/i.test(label)) {
        const parsed = Number.parseInt(values, 10)
        maxListPages = Number.isFinite(parsed) ? parsed : null
        section = null
        continue
      }
      if (/(正文|正文容器|内容容器)/i.test(label)) {
        contentHint = values || null
        section = null
        continue
      }
      if (/(抓取|页面范围|采集范围|范围|pages?|scope)/i.test(label)) {
        push('includePatterns', values)
        section = null
        continue
      }
    }

    if (section === 'pagination') {
      if (!paginationTemplate) paginationTemplate = line
      continue
    }
    if (section === 'pageCount') {
      const parsed = Number.parseInt(line, 10)
      if (Number.isFinite(parsed)) maxListPages = parsed
      continue
    }
    if (section === 'content') {
      if (!contentHint) contentHint = line
      continue
    }
    if (section) push(section, line)
  }

  return {
    keywords: [...new Set(keywords)].slice(0, 40),
    labelKeywords: [...new Set(labelKeywords)].slice(0, 40),
    includePatterns: [...new Set(includePatterns)].slice(0, 40),
    ignorePatterns: [...new Set(ignorePatterns)].slice(0, 40),
    paginationTemplate,
    maxListPages,
    contentHint,
  }
}

export function readSkillKeywords(markdown: string): string[] {
  return readSkillDraft(markdown).keywords
}

/** 下次自动采集的说明：仅手动时说明不会自动跑，不伪造时间 */
export function describeNextRun(
  frequency: SiteCollectionFrequency | null | undefined,
  nextRunAt: string | null | undefined
): string {
  const value = frequency ?? 'MANUAL'
  if (value === 'MANUAL') return '仅手动触发'
  if (!nextRunAt) return `${siteFrequencyLabels[value]}（等待首次执行）`
  return `${siteFrequencyLabels[value]} · 下次 ${formatDateTime(nextRunAt)}`
}

/** 从 URL 里取展示用域名，解析失败时原样返回 */
export function readHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/** 正文/摘要按命中关键词切段，供高亮渲染 */
export interface KeywordSegment {
  text: string
  hit: boolean
}

export function splitByKeywords(
  input: string,
  keywords: readonly string[]
): KeywordSegment[] {
  const valid = keywords.map((item) => item.trim()).filter(Boolean)
  if (!input || valid.length === 0) return [{ text: input, hit: false }]
  const pattern = new RegExp(
    `(${valid.map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi'
  )
  const lowered = new Set(valid.map((item) => item.toLowerCase()))
  return input
    .split(pattern)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, hit: lowered.has(part.toLowerCase()) }))
}

/** 每个关键词在这段文本里出现的次数，用于「命中关键词」明细 */
export function countKeywordHits(
  input: string,
  keywords: readonly string[]
): Array<{ keyword: string; count: number }> {
  const text = (input ?? '').toLowerCase()
  return keywords
    .map((keyword) => {
      const target = keyword.trim().toLowerCase()
      if (!target) return { keyword, count: 0 }
      let count = 0
      let cursor = text.indexOf(target)
      while (cursor >= 0) {
        count += 1
        cursor = text.indexOf(target, cursor + target.length)
      }
      return { keyword, count }
    })
    .filter((item) => item.count > 0)
}

/** 正文里的页脚 / 控件类噪声文本，没有阅读价值 */
const ARTICLE_CHROME =
  /^(原文链接|打印本页|打印|关闭窗口|关闭本页|返回顶部|【?字体[:：]|字号|扫一扫|分享到|浏览次数|网站地图)/

/** 正文开头常有「公告时间：2026-10-30」这类元信息，上方字段已经展示，正文里不再重复 */
const ARTICLE_META =
  /^(公告时间|发布时间|发布日期|信息发布时间|信息来源)[:：][\s\S]{0,40}$/

/** 归一化：去掉空白并统一全角/半角括号，用于比对「正文里的标题行」 */
function normalizeHeading(text: string): string {
  return text
    .replace(/\s+/g, '')
    .replace(/[〔（(【[]/g, '(')
    .replace(/[〕）)】\]]/g, ')')
}

function isSameHeading(block: string, title: string): boolean {
  const a = normalizeHeading(block)
  const b = normalizeHeading(title)
  if (!a || !b) return false
  if (a === b) return true
  if (a.length < 8 || b.length < 8) return false

  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (!longer.startsWith(shorter)) return false
  // 正文里的标题常比采集标题多一段文号（（鸠自然资规告字〔2026〕26号）），
  // 只认「后面紧跟括号文号」这种形态，避免把正文段落误判成标题行
  const rest = longer.slice(shorter.length)
  return rest.length > 0 && rest.length <= 40 && /^[(（【[]/.test(rest)
}

/**
 * 把采集到的正文切成段落。
 *
 * 后端存的是「块级元素拼成的纯文本」：站点面包屑、标题、正文、页脚控件都在同一串里，
 * 直接按纯文本渲染会糊成一坨。这里丢掉标题之前的面包屑、重复标题行与页脚控件，
 * 剩下的按段落交给界面渲染。
 */
export function toArticleBlocks(text: string, title: string): string[] {
  const blocks = (text ?? '')
    .split(/\n+/)
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter(Boolean)

  const titleIndex = blocks.findIndex((block) => isSameHeading(block, title))
  const body = titleIndex >= 0 ? blocks.slice(titleIndex + 1) : blocks

  return body.filter(
    (block) => !ARTICLE_CHROME.test(block) && !ARTICLE_META.test(block)
  )
}

/** 百分比编码的地址（guid 里全是 %E4%B8…）解码后再展示，否则完全没法读 */
export function readableUrl(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * 最近一次采集时间。
 *
 * 数据源上的 `lastRunAt` 只在运行**结束**时更新，运行中读它就会停在上一次的时间，
 * 和顶部状态条（按运行记录的 startedAt 算）对不上。这里取两者中较新的那个。
 */
export function latestRunMoment(task: {
  lastRunAt: string | null
  latestRun?: { startedAt?: string | null } | null
}): string | null {
  const started = task.latestRun?.startedAt ?? null
  if (!started) return task.lastRunAt
  if (!task.lastRunAt) return started
  return new Date(started) > new Date(task.lastRunAt) ? started : task.lastRunAt
}
