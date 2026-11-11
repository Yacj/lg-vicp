import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { groupTimelineByDay } from '@/lib/workbench'
import {
  ACTIVITY_DOT_CLASS,
  activityDescription,
  type ActivityFeedProps,
} from './activity-kind'
import { PanelPlaceholder, PanelSkeleton } from './panel-state'

/**
 * 竖线断点与圆点中心严格重合，不靠目测：
 * 内容 `pt-1.5`(6) + 标题行 `leading-5`/2(10) = 16px；
 * 圆点 `mt-3`(12) + `size-2`/2(4) = 16px。所以断点用 16px（`top-4` / `h-4`）。
 */
const RAIL_CLASS = {
  first: 'top-4 bottom-0',
  last: 'top-0 h-4',
  middle: 'inset-y-0',
  only: 'hidden',
} as const

type RailPosition = keyof typeof RAIL_CLASS

function railPosition(index: number, total: number): RailPosition {
  if (total <= 1) {
    return 'only'
  }
  if (index === 0) {
    return 'first'
  }
  if (index === total - 1) {
    return 'last'
  }
  return 'middle'
}

/** 时间轴视图：按本地日历日分组，时间列在左，竖线串起同一组的动态 */
export function ActivityDayFeed({
  rows,
  loading = false,
  unavailable = false,
  onOpen,
}: ActivityFeedProps) {
  const groups = useMemo(() => groupTimelineByDay(rows), [rows])

  if (loading) {
    return (
      <div className='flex h-(--workbench-feed-height) flex-col'>
        <PanelSkeleton />
      </div>
    )
  }

  if (groups.length === 0) {
    return (
      <div className='flex h-(--workbench-feed-height) flex-col'>
        <PanelPlaceholder
          message={
            unavailable
              ? '当前账号没有项目、报告或审计日志的查看权限'
              : '创建项目、生成报告或产生系统操作后，这里会出现动态'
          }
        />
      </div>
    )
  }

  return (
    <div
      className='h-(--workbench-feed-height) overflow-y-auto overscroll-contain pe-1'
      data-slot='activity-day-feed'
    >
      {groups.map((group) => (
        <section aria-labelledby={`activity-day-${group.key}`} key={group.key}>
          <h3
            className='sticky top-0 z-10 flex items-center gap-2 bg-card py-2 text-xs leading-5 text-muted-foreground'
            id={`activity-day-${group.key}`}
          >
            <span className='font-medium text-foreground'>{group.label}</span>
            <span className='ms-auto tabular-nums'>{group.rows.length} 条</span>
          </h3>
          <ol className='min-w-0'>
            {group.rows.map((row, index) => {
              const content = (
                <>
                  <span className='block truncate text-sm leading-5 font-medium text-foreground'>
                    {row.title}
                  </span>
                  <span className='mt-0.5 block truncate text-xs leading-5 text-muted-foreground'>
                    {activityDescription(row)}
                  </span>
                </>
              )

              return (
                <li className='flex min-w-0 gap-3' key={row.id}>
                  <span className='w-10 shrink-0 pt-1.5 text-end text-xs leading-5 text-fg-tertiary tabular-nums'>
                    {row.clockText}
                  </span>
                  <span className='relative flex w-2 shrink-0 justify-center'>
                    <span
                      aria-hidden
                      className={cn(
                        'absolute inset-x-0 mx-auto w-px bg-input',
                        RAIL_CLASS[railPosition(index, group.rows.length)]
                      )}
                    />
                    <span
                      className={cn(
                        'relative mt-3 size-2 rounded-full',
                        ACTIVITY_DOT_CLASS[row.kind]
                      )}
                    />
                  </span>
                  {row.clickable && row.route ? (
                    <button
                      className='min-w-0 flex-1 rounded-md px-2 pt-1.5 pb-2 text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40'
                      title={`${row.kindLabel} · ${row.timeText}`}
                      type='button'
                      onClick={() => onOpen(row.route as string)}
                    >
                      {content}
                    </button>
                  ) : (
                    <div
                      className='min-w-0 flex-1 px-2 pt-1.5 pb-2'
                      title={`${row.kindLabel} · ${row.timeText}`}
                    >
                      {content}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}
