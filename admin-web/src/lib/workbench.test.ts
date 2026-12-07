import type { WorkbenchActivity, WorkbenchOverview } from '@/types/workbench'
import { describe, expect, it } from 'vitest'
import {
  buildMetricViews,
  buildTimeline,
  describeUnavailable,
  formatClockText,
  formatCompactNumber,
  formatDayGroupLabel,
  formatDayKey,
  formatPercent,
  formatRelativeTime,
  formatTodayLabel,
  greetingOf,
  groupTimelineByActor,
  groupTimelineByDay,
  shareOfMax,
  TIMELINE_SYSTEM_ACTOR_LABEL,
  TIMELINE_UNKNOWN_ACTOR_KEY,
  TIMELINE_UNKNOWN_ACTOR_LABEL,
  TIMELINE_UNKNOWN_DAY_LABEL,
} from './workbench'

function overview(extra: Partial<WorkbenchOverview> = {}): WorkbenchOverview {
  return {
    generatedAt: '2026-11-01T05:00:00.000Z',
    metrics: {
      ai: {
        conversations: 128,
        conversations7d: 12,
        tokensInput: 1_234_567,
        tokensOutput: 234_567,
      },
      projects: { department: 3, private: 8, public: 5, total: 16 },
      reports: { failed: 2, pendingReview: 4, total: 40 },
    },
    permissions: [],
    recent: { items: [] },
    scope: { label: '平台', mode: 'PLATFORM' },
    unavailable: [],
    ...extra,
  }
}

describe('formatCompactNumber', () => {
  it('keeps thousands separators under 10k', () => {
    expect(formatCompactNumber(1234)).toBe('1,234')
  })

  it('uses 万 and 亿 buckets', () => {
    expect(formatCompactNumber(12345)).toBe('1.2万')
    expect(formatCompactNumber(1234567)).toBe('123.5万')
    expect(formatCompactNumber(123456789)).toBe('1.23亿')
  })

  it('treats invalid input as zero', () => {
    expect(formatCompactNumber(Number.NaN)).toBe('0')
  })
})

describe('formatPercent', () => {
  it('formats ratios and keeps null for missing samples', () => {
    expect(formatPercent(0.256)).toBe('25.6%')
    expect(formatPercent(0.3)).toBe('30%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(null)).toBeNull()
  })
})

describe('formatRelativeTime', () => {
  const now = new Date('2026-11-01T10:00:00')

  it('covers within-day buckets', () => {
    expect(formatRelativeTime('2026-11-01T09:59:30', now)).toBe('刚刚')
    expect(formatRelativeTime('2026-11-01T09:40:00', now)).toBe('20 分钟前')
    expect(formatRelativeTime('2026-11-01T07:00:00', now)).toBe('3 小时前')
  })

  it('falls back to dates across days', () => {
    expect(formatRelativeTime('2026-10-31T08:05:00', now)).toBe('昨天 08:05')
    expect(formatRelativeTime('2026-10-29T21:30:00', now)).toBe('10-29 21:30')
  })

  it('returns empty text for invalid values', () => {
    expect(formatRelativeTime('not-a-date', now)).toBe('')
  })
})

describe('buildMetricViews', () => {
  const canNavigate = (path: string) => path === '/project'

  it('skips partitions the backend did not provide', () => {
    const views = buildMetricViews(
      overview({
        metrics: {
          ai: null,
          projects: { department: 0, private: 0, public: 0, total: 0 },
          reports: null,
        },
      }),
      canNavigate
    )
    expect(views.map((view) => view.id)).toEqual(['projects'])
    // 真实 0 要如实展示，不能当加载中
    expect(views[0]?.value).toBe('0')
  })

  it('marks unreachable routes as not clickable but keeps the data', () => {
    const views = buildMetricViews(overview(), canNavigate)
    expect(views.map((view) => view.id)).toEqual([
      'ai',
      'tokens',
      'projects',
      'reports',
    ])
    expect(views.find((view) => view.id === 'projects')?.clickable).toBe(true)
    expect(views.find((view) => view.id === 'ai')?.clickable).toBe(false)
    expect(views.find((view) => view.id === 'tokens')?.path).toBe('/ai-ops/usage')
    expect(views.find((view) => view.id === 'reports')?.path).toBe(
      '/reports/center'
    )
  })

  it('flags failed reports with the error tone', () => {
    const views = buildMetricViews(overview(), canNavigate)
    expect(views.find((view) => view.id === 'reports')?.tone).toBe('error')
  })

  it('returns nothing before the first response', () => {
    expect(buildMetricViews(null, canNavigate)).toEqual([])
  })
})

describe('buildTimeline', () => {
  const now = new Date('2026-11-01T10:00:00')
  const items = [
    {
      actorName: null,
      createdAt: '2026-11-01T09:30:00',
      id: 'a-1',
      kind: 'PROJECT' as const,
      route: '/project/p-1',
      subtitle: '公开',
      title: '杭州办公楼改造',
    },
    {
      actorName: '管理员',
      createdAt: '2026-10-30T09:30:00',
      id: 'a-2',
      kind: 'AUDIT' as const,
      route: '/system/user',
      subtitle: '修改用户',
      title: '更新账号',
    },
  ]

  it('composes subtitles and marks clickable rows', () => {
    const rows = buildTimeline(items, () => true, now)
    expect(rows[0]?.subtitle).toBe('公开')
    expect(rows[1]?.subtitle).toBe('管理员 · 修改用户')
    expect(rows.every((row) => row.clickable)).toBe(true)
    expect(rows[1]?.timeText).toBe('10-30 09:30')
  })

  it('keeps rows visible but not clickable when the route is unreachable', () => {
    const rows = buildTimeline(items, (path) => path === '/system/user', now)
    expect(rows[0]?.clickable).toBe(false)
    expect(rows[0]?.route).toBeNull()
    expect(rows[1]?.clickable).toBe(true)
  })

  it('treats a null source as an empty list', () => {
    expect(buildTimeline(null, () => true, now)).toEqual([])
  })
})

describe('helpers', () => {
  it('translates unavailable keys and keeps unknown ones', () => {
    expect(
      describeUnavailable(['metrics.ai', 'insights.thermal', 'metrics.unknown'])
    ).toEqual(['AI 使用统计', '热工计算分布', 'metrics.unknown'])
  })

  it('clamps shareOfMax into 0~1', () => {
    expect(shareOfMax(5, 10)).toBe(0.5)
    expect(shareOfMax(20, 10)).toBe(1)
    expect(shareOfMax(1, 0)).toBe(0)
  })

  it('renders greeting and today label', () => {
    expect(greetingOf(9)).toBe('上午好')
    expect(greetingOf(15)).toBe('下午好')
    expect(greetingOf(21)).toBe('晚上好')
    expect(formatTodayLabel(new Date('2026-11-01T09:00:00'))).toBe(
      '2026年11月1日 星期日'
    )
  })
})

describe('formatClockText', () => {
  it('pads hours and minutes', () => {
    expect(formatClockText('2026-11-01T09:05:00')).toBe('09:05')
    expect(formatClockText('2026-11-01T21:30:00')).toBe('21:30')
    expect(formatClockText(new Date('2026-11-01T08:00:00'))).toBe('08:00')
  })

  it('returns empty text for invalid values', () => {
    expect(formatClockText('not-a-date')).toBe('')
  })
})

describe('formatDayKey', () => {
  it('uses the local calendar day', () => {
    expect(formatDayKey('2026-11-01T00:05:00')).toBe('2026-11-01')
    expect(formatDayKey('2026-11-01T23:55:00')).toBe('2026-11-01')
    expect(formatDayKey('2026-10-31T23:55:00')).toBe('2026-10-31')
  })

  it('returns empty text for invalid values', () => {
    expect(formatDayKey('not-a-date')).toBe('')
  })
})

describe('formatDayGroupLabel', () => {
  const now = new Date('2026-11-01T10:00:00')

  it('labels today and yesterday', () => {
    expect(formatDayGroupLabel('2026-11-01', now)).toBe('今天')
    expect(formatDayGroupLabel('2026-10-31', now)).toBe('昨天')
  })

  it('uses MM-DD within the same year and keeps the year across years', () => {
    expect(formatDayGroupLabel('2026-10-29', now)).toBe('10-29')
    expect(formatDayGroupLabel('2025-12-31', now)).toBe('2025-12-31')
  })

  it('falls back to an unknown label', () => {
    expect(formatDayGroupLabel('', now)).toBe(TIMELINE_UNKNOWN_DAY_LABEL)
    expect(formatDayGroupLabel('unknown', now)).toBe(TIMELINE_UNKNOWN_DAY_LABEL)
  })
})

function activity(extra: Partial<WorkbenchActivity> = {}): WorkbenchActivity {
  return {
    actorName: null,
    createdAt: '2026-11-01T09:00:00',
    id: 'a-1',
    kind: 'PROJECT',
    route: '/project/p-1',
    subtitle: '公开',
    title: '杭州办公楼改造',
    ...extra,
  }
}

describe('buildTimeline time fields', () => {
  const now = new Date('2026-11-01T10:00:00')

  it('projects clock, day key and timestamp for grouping', () => {
    const [row] = buildTimeline([activity()], () => true, now)
    expect(row?.clockText).toBe('09:00')
    expect(row?.dayKey).toBe('2026-11-01')
    expect(row?.occurredAt).toBe(new Date('2026-11-01T09:00:00').getTime())
    // 相对时间保留给悬浮说明
    expect(row?.timeText).toBe('1 小时前')
  })

  it('marks invalid dates as unknown instead of dropping the row', () => {
    const [row] = buildTimeline(
      [activity({ createdAt: 'bad' })],
      () => true,
      now
    )
    expect(row?.occurredAt).toBeNull()
    expect(row?.clockText).toBe('')
    expect(row?.dayKey).toBe('')
    expect(row?.timeText).toBe('')
  })

  it('falls back for missing actor names', () => {
    const rows = buildTimeline(
      [
        activity(),
        activity({ id: 'a-2', kind: 'AUDIT' }),
        activity({ actorName: '  管理员 ', id: 'a-3', kind: 'AUDIT' }),
      ],
      () => true,
      now
    )
    expect(rows[0]?.actorKey).toBe(TIMELINE_UNKNOWN_ACTOR_KEY)
    expect(rows[0]?.actorName).toBe(TIMELINE_UNKNOWN_ACTOR_LABEL)
    // 审计日志缺操作人沿用「系统」口径
    expect(rows[1]?.actorName).toBe(TIMELINE_SYSTEM_ACTOR_LABEL)
    expect(rows[2]?.actorKey).toBe('管理员')
  })
})

describe('groupTimelineByDay', () => {
  const now = new Date('2026-11-01T10:00:00')

  function rowsOf(items: WorkbenchActivity[]) {
    return buildTimeline(items, () => true, now)
  }

  it('returns nothing for an empty list', () => {
    expect(groupTimelineByDay([], now)).toEqual([])
  })

  it('splits by day and keeps the incoming order inside each group', () => {
    const groups = groupTimelineByDay(
      rowsOf([
        activity({ createdAt: '2026-11-01T09:00:00', id: 'a-1' }),
        activity({ createdAt: '2026-11-01T08:00:00', id: 'a-2' }),
        activity({ createdAt: '2026-10-31T22:00:00', id: 'a-3' }),
      ]),
      now
    )
    expect(groups.map((group) => group.label)).toEqual(['今天', '昨天'])
    expect(groups[0]?.rows.map((row) => row.id)).toEqual(['a-1', 'a-2'])
  })

  it('keeps a single row in exactly one group', () => {
    const groups = groupTimelineByDay(rowsOf([activity()]), now)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.rows).toHaveLength(1)
  })

  it('puts invalid dates into a trailing unknown group', () => {
    const groups = groupTimelineByDay(
      rowsOf([
        activity({ createdAt: 'bad', id: 'a-1' }),
        activity({ createdAt: '2026-11-01T09:00:00', id: 'a-2' }),
      ]),
      now
    )
    expect(groups.map((group) => group.label)).toEqual([
      '今天',
      TIMELINE_UNKNOWN_DAY_LABEL,
    ])
    expect(groups[1]?.rows.map((row) => row.id)).toEqual(['a-1'])
  })
})

describe('groupTimelineByActor', () => {
  const now = new Date('2026-11-01T10:00:00')

  function rowsOf(items: WorkbenchActivity[]) {
    return buildTimeline(items, () => true, now)
  }

  it('returns nothing for an empty list', () => {
    expect(groupTimelineByActor([])).toEqual([])
  })

  it('merges rows per actor and counts them', () => {
    const groups = groupTimelineByActor(
      rowsOf([
        activity({
          actorName: '张伟',
          createdAt: '2026-11-01T09:50:00',
          id: 'b-1',
          kind: 'AUDIT',
        }),
        activity({
          actorName: '张伟',
          createdAt: '2026-11-01T09:10:00',
          id: 'b-2',
          kind: 'AUDIT',
        }),
      ])
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]?.total).toBe(2)
    expect(groups[0]?.initial).toBe('张')
    expect(groups[0]?.rows.map((row) => row.id)).toEqual(['b-1', 'b-2'])
  })

  it('summarizes the latest activity of each actor', () => {
    const [group] = groupTimelineByActor(
      rowsOf([
        activity({
          actorName: '张伟',
          createdAt: '2026-11-01T09:10:00',
          id: 'b-1',
          kind: 'AUDIT',
          title: '修改菜单',
        }),
        activity({
          actorName: '张伟',
          createdAt: '2026-11-01T09:50:00',
          id: 'b-2',
          kind: 'AUDIT',
          title: '删除用户',
        }),
      ])
    )
    expect(group?.latestText).toBe('删除用户')
    expect(group?.latestKindLabel).toBe('操作')
    expect(group?.latestTimeText).toBe('10 分钟前')
    expect(group?.latestAt).toBe(new Date('2026-11-01T09:50:00').getTime())
  })

  it('orders groups by latest activity with unknown times last', () => {
    const groups = groupTimelineByActor(
      rowsOf([
        activity({
          actorName: '李娜',
          createdAt: '2026-11-01T08:00:00',
          id: 'c-1',
          kind: 'AUDIT',
        }),
        activity({
          actorName: '张伟',
          createdAt: '2026-11-01T09:30:00',
          id: 'c-2',
          kind: 'AUDIT',
        }),
        activity({
          actorName: '王强',
          createdAt: 'bad',
          id: 'c-3',
          kind: 'AUDIT',
        }),
      ])
    )
    expect(groups.map((group) => group.name)).toEqual(['张伟', '李娜', '王强'])
    expect(groups[2]?.latestAt).toBeNull()
    // 时间全无效时回落到首条，组头不留空描述
    expect(groups[2]?.latestText).toBe('杭州办公楼改造')
  })

  it('keeps unattributed project rows apart from the system bucket', () => {
    const groups = groupTimelineByActor(
      rowsOf([
        activity({ createdAt: '2026-11-01T09:00:00', id: 'd-1' }),
        activity({
          createdAt: '2026-11-01T08:00:00',
          id: 'd-2',
          kind: 'AUDIT',
        }),
      ])
    )
    expect(groups.map((group) => group.name)).toEqual([
      TIMELINE_UNKNOWN_ACTOR_LABEL,
      TIMELINE_SYSTEM_ACTOR_LABEL,
    ])
  })
})
