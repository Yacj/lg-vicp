/**
 * 工作台视图投影（纯函数，无副作用）。
 *
 * 渲染铁律：
 * 1. `null` = 未提供（无权限 / 该分区取数失败）→ 不渲染，绝不当 0；
 * 2. `0` = 真实零 → 如实渲染；
 * 3. 路由不可达的条目保留数据但禁止点击，避免跳到 403/404。
 */
import type {
  WorkbenchActivity,
  WorkbenchActivityKind,
  WorkbenchOverview,
} from '@/types/workbench'

/** 后端 unavailable 分区 key → 用户可读名称 */
const UNAVAILABLE_LABELS: Record<string, string> = {
  'metrics.ai': 'AI 使用统计',
  'metrics.projects': '项目统计',
  'metrics.reports': '报告统计',
  'recent.projects': '最近项目',
  'recent.reports': '最近报告',
  'recent.activities': '最近操作',
  'insights.aiUsage': 'AI 使用趋势',
  'insights.searchHeat': '知识检索热度',
  'insights.thermal': '热工计算分布',
}

/** 未知 key 原样展示，便于排障而不是静默丢弃 */
export function describeUnavailable(keys: readonly string[]): string[] {
  return keys.map((key) => UNAVAILABLE_LABELS[key] ?? key)
}

function withThousands(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function trimZero(value: number, digits: number): string {
  return value
    .toFixed(digits)
    .replace(/\.0+$/, '')
    .replace(/(\.\d*[1-9])0+$/, '$1')
}

/** 紧凑数字：1234 → 1,234；12345 → 1.2万；123456789 → 1.23亿 */
export function formatCompactNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0
  const abs = Math.abs(safe)
  if (abs < 10_000) {
    return withThousands(safe)
  }
  if (abs < 100_000_000) {
    return `${trimZero(safe / 10_000, 1)}万`
  }
  return `${trimZero(safe / 100_000_000, 2)}亿`
}

/** 0~1 比例转百分比；null 表示无可统计样本 */
export function formatPercent(rate: number | null, digits = 1): string | null {
  if (rate === null || !Number.isFinite(rate)) {
    return null
  }
  return `${(rate * 100).toFixed(digits).replace(/\.0$/, '')}%`
}

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

function clockText(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toDate(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** 时钟时刻 HH:mm；无效时间返回空串 */
export function formatClockText(value: string | Date): string {
  const date = toDate(value)
  return date ? clockText(date) : ''
}

/**
 * 本地日历日键 YYYY-MM-DD（不做 UTC 换算）；无效时间返回空串。
 * 与 `formatRelativeTime` 同用本地日界，避免「23 小时前」跨天错位。
 */
export function formatDayKey(value: string | Date): string {
  const date = toDate(value)
  if (!date) {
    return ''
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 无有效时间的日期分组键（模块内使用） */
const TIMELINE_UNKNOWN_DAY_KEY = 'unknown'

/** 无有效时间的日期分组文案 */
export const TIMELINE_UNKNOWN_DAY_LABEL = '时间未知'

/**
 * 日期分组标题：今天 / 昨天 / MM-DD / YYYY-MM-DD（跨年补年份）/ 时间未知。
 * 只做字符串比较，不用 `new Date('YYYY-MM-DD')`（会被当成 UTC 解析）。
 */
export function formatDayGroupLabel(
  dayKey: string,
  now: Date = new Date()
): string {
  if (!dayKey || dayKey === TIMELINE_UNKNOWN_DAY_KEY) {
    return TIMELINE_UNKNOWN_DAY_LABEL
  }
  if (dayKey === formatDayKey(now)) {
    return '今天'
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (dayKey === formatDayKey(yesterday)) {
    return '昨天'
  }
  return dayKey.startsWith(`${now.getFullYear()}-`) ? dayKey.slice(5) : dayKey
}

/**
 * 相对时间：刚刚 / N 分钟前 / N 小时前 / 昨天 HH:mm / MM-DD HH:mm。
 * 跨天一律落到具体日期，避免「23 小时前」这种看不出是哪天的表述。
 */
export function formatRelativeTime(
  value: string | Date,
  now: Date = new Date()
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const diff = now.getTime() - date.getTime()
  if (diff < 60_000) {
    return '刚刚'
  }
  if (date.toDateString() === now.toDateString()) {
    return diff < 3_600_000
      ? `${Math.floor(diff / 60_000)} 分钟前`
      : `${Math.floor(diff / 3_600_000)} 小时前`
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) {
    return `昨天 ${clockText(date)}`
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clockText(date)}`
}

export type MetricTone = 'default' | 'warning' | 'error'

export interface MetricView {
  id: string
  label: string
  value: string
  secondaryText: string
  tone: MetricTone
  path: string
  /** 路由是否可达：不可达时只展示数据，不给点击 */
  clickable: boolean
  /** 悬浮说明（如 Token 口径） */
  hint?: string
}

/**
 * 四张固定指标：AI 对话总数 / 项目总数 / Token 消耗量 / 报告数量。
 * 该分区为 null（无权限或取数失败）直接跳过，不留 `--` 空壳。
 * 新路径以本仓库路由为准：项目 `/project`、报告 `/reports/center`。
 */
export function buildMetricViews(
  overview: WorkbenchOverview | null,
  canNavigate: (path: string) => boolean
): MetricView[] {
  if (!overview) {
    return []
  }
  const { metrics } = overview
  const views: MetricView[] = []
  const push = (view: Omit<MetricView, 'clickable'>): void => {
    views.push({ ...view, clickable: canNavigate(view.path) })
  }

  if (metrics.ai) {
    push({
      id: 'ai',
      label: 'AI 对话总数',
      value: formatCompactNumber(metrics.ai.conversations),
      secondaryText: `近 7 日 +${formatCompactNumber(metrics.ai.conversations7d)}`,
      tone: 'default',
      path: '/ai-ops/conversations',
    })
    push({
      id: 'tokens',
      label: 'Token 消耗量',
      value: formatCompactNumber(
        metrics.ai.tokensInput + metrics.ai.tokensOutput
      ),
      secondaryText: `输入 ${formatCompactNumber(metrics.ai.tokensInput)} · 输出 ${formatCompactNumber(metrics.ai.tokensOutput)}`,
      tone: 'default',
      path: '/ai-ops/conversations',
      hint: '累计统计主回答链路的输入与输出 Token；内部语义解析等辅助调用不计入，因此是真实消耗的下界。',
    })
  }

  if (metrics.projects) {
    push({
      id: 'projects',
      label: '项目总数',
      value: formatCompactNumber(metrics.projects.total),
      secondaryText: `公开 ${metrics.projects.public} · 部门 ${metrics.projects.department}`,
      tone: 'default',
      path: '/project',
    })
  }

  if (metrics.reports) {
    push({
      id: 'reports',
      label: '报告数量',
      value: formatCompactNumber(metrics.reports.total),
      secondaryText: `待审 ${metrics.reports.pendingReview} · 失败 ${metrics.reports.failed}`,
      tone: metrics.reports.failed > 0 ? 'error' : 'default',
      path: '/reports/center',
    })
  }

  return views
}

export const ACTIVITY_KIND_LABELS: Record<WorkbenchActivityKind, string> = {
  AUDIT: '操作',
  PROJECT: '项目',
  REPORT: '报告',
}

export interface TimelineRow {
  id: string
  kind: WorkbenchActivityKind
  kindLabel: string
  title: string
  subtitle: string
  /** 口语化相对时间，用作悬浮说明与按人视图的明细时间 */
  timeText: string
  /** 毫秒时间戳；无效时间为 null，用于排序与「时间未知」归组 */
  occurredAt: number | null
  /** 行内时刻 HH:mm；无效时间为空串 */
  clockText: string
  /** 本地日期键 YYYY-MM-DD；无效时间为空串 */
  dayKey: string
  /** 按人聚合键（已兜底，非空） */
  actorKey: string
  /** 操作人展示名（已兜底，非空） */
  actorName: string
  route: string | null
  clickable: boolean
}

/** 审计日志缺操作人时的口径，与 `activitySubtitle` 一致 */
export const TIMELINE_SYSTEM_ACTOR_LABEL = '系统'
/** 项目/报告缺操作人时的口径：不伪造成「系统」，单列一桶 */
export const TIMELINE_UNKNOWN_ACTOR_KEY = '__unknown__'
export const TIMELINE_UNKNOWN_ACTOR_LABEL = '未记录操作人'

function activitySubtitle(activity: WorkbenchActivity): string {
  const parts: string[] = []
  if (activity.kind === 'AUDIT') {
    parts.push(activity.actorName?.trim() || TIMELINE_SYSTEM_ACTOR_LABEL)
  }
  if (activity.subtitle?.trim()) {
    parts.push(activity.subtitle.trim())
  }
  return parts.join(' · ')
}

function actorOf(activity: WorkbenchActivity): { key: string; name: string } {
  const name = activity.actorName?.trim()
  if (name) {
    return { key: name, name }
  }
  return activity.kind === 'AUDIT'
    ? { key: TIMELINE_SYSTEM_ACTOR_LABEL, name: TIMELINE_SYSTEM_ACTOR_LABEL }
    : { key: TIMELINE_UNKNOWN_ACTOR_KEY, name: TIMELINE_UNKNOWN_ACTOR_LABEL }
}

export function buildTimeline(
  items: readonly WorkbenchActivity[] | null,
  canNavigate: (path: string) => boolean,
  now: Date = new Date()
): TimelineRow[] {
  return (items ?? []).map((activity) => {
    const route =
      activity.route && canNavigate(activity.route) ? activity.route : null
    const date = new Date(activity.createdAt)
    const valid = !Number.isNaN(date.getTime())
    const actor = actorOf(activity)
    return {
      actorKey: actor.key,
      actorName: actor.name,
      clickable: route !== null,
      clockText: formatClockText(activity.createdAt),
      dayKey: formatDayKey(activity.createdAt),
      id: activity.id,
      kind: activity.kind,
      kindLabel: ACTIVITY_KIND_LABELS[activity.kind],
      occurredAt: valid ? date.getTime() : null,
      route,
      subtitle: activitySubtitle(activity),
      timeText: formatRelativeTime(date, now),
      title: activity.title,
    }
  })
}

export interface TimelineDayGroup {
  /** YYYY-MM-DD 或 `unknown` */
  key: string
  /** 今天 / 昨天 / MM-DD / YYYY-MM-DD / 时间未知 */
  label: string
  rows: TimelineRow[]
}

/**
 * 按本地日历日分组：保持首次出现顺序（后端已按时间倒序下发，不重排），
 * 「时间未知」固定排最后。
 */
export function groupTimelineByDay(
  rows: readonly TimelineRow[],
  now: Date = new Date()
): TimelineDayGroup[] {
  const groups: TimelineDayGroup[] = []
  const index = new Map<string, TimelineDayGroup>()
  let unknown: TimelineDayGroup | null = null

  for (const row of rows) {
    const key = row.dayKey || TIMELINE_UNKNOWN_DAY_KEY
    let group = index.get(key)
    if (!group) {
      group = { key, label: formatDayGroupLabel(key, now), rows: [] }
      index.set(key, group)
      if (key === TIMELINE_UNKNOWN_DAY_KEY) {
        unknown = group
      } else {
        groups.push(group)
      }
    }
    group.rows.push(row)
  }

  return unknown ? [...groups, unknown] : groups
}

export interface TimelineActorGroup {
  key: string
  name: string
  /** 头像首字，兼容代理对 */
  initial: string
  total: number
  latestAt: number | null
  latestText: string
  latestKindLabel: string
  latestTimeText: string
  rows: TimelineRow[]
}

function initialOf(name: string): string {
  return Array.from(name.trim())[0] ?? '·'
}

/**
 * 按操作人聚合：组内保留输入顺序，组间按最近活动时间倒序，
 * 无有效时间的组排最后（`sort` 稳定，同时间保持首次出现顺序）。
 */
export function groupTimelineByActor(
  rows: readonly TimelineRow[]
): TimelineActorGroup[] {
  const groups: TimelineActorGroup[] = []
  const index = new Map<string, TimelineActorGroup>()

  for (const row of rows) {
    let group = index.get(row.actorKey)
    if (!group) {
      group = {
        initial: initialOf(row.actorName),
        key: row.actorKey,
        latestAt: null,
        latestKindLabel: '',
        latestText: '',
        latestTimeText: '',
        name: row.actorName,
        rows: [],
        total: 0,
      }
      index.set(row.actorKey, group)
      groups.push(group)
    }
    group.total += 1
    group.rows.push(row)
    if (
      row.occurredAt !== null &&
      (group.latestAt === null || row.occurredAt > group.latestAt)
    ) {
      group.latestAt = row.occurredAt
      group.latestKindLabel = row.kindLabel
      group.latestText = row.title
      group.latestTimeText = row.timeText
    }
  }

  /** 全组时间都无效时回落到首条，避免组头描述为空 */
  for (const group of groups) {
    const first = group.rows[0]
    if (!group.latestText && first) {
      group.latestKindLabel = first.kindLabel
      group.latestText = first.title
      group.latestTimeText = first.timeText
    }
  }

  return groups.sort((a, b) => {
    if (a.latestAt === null && b.latestAt === null) {
      return 0
    }
    if (a.latestAt === null) {
      return 1
    }
    if (b.latestAt === null) {
      return -1
    }
    return b.latestAt - a.latestAt
  })
}

/** 检索热度条形占比：按 Top 项最大值归一，缺失时返回 0 */
export function shareOfMax(count: number, max: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(max) || max <= 0) {
    return 0
  }
  return Math.max(0, Math.min(1, count / max))
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const

/** 工作台标题问候语 */
export function greetingOf(hour: number): string {
  if (hour < 12) {
    return '上午好'
  }
  if (hour < 18) {
    return '下午好'
  }
  return '晚上好'
}

/** 工作台标题日期：2026年11月1日 星期日 */
export function formatTodayLabel(date: Date = new Date()): string {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${WEEKDAY_NAMES[date.getDay()]}`
}
