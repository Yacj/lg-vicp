import { useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import { groupTimelineByActor, type TimelineActorGroup } from '@/lib/workbench'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { activityDescription, type ActivityFeedProps } from './activity-kind'
import { PanelPlaceholder, PanelSkeleton } from './panel-state'

function ActorHeader({ group }: { group: TimelineActorGroup }) {
  return (
    <>
      <Avatar className='size-7'>
        <AvatarFallback className='bg-primary/10 text-xs font-medium text-primary'>
          {group.initial}
        </AvatarFallback>
      </Avatar>
      <span className='min-w-0 flex-1'>
        <span className='flex min-w-0 items-center gap-2'>
          <span className='truncate text-sm leading-5 font-medium text-foreground'>
            {group.name}
          </span>
          <Badge className='tabular-nums' variant='secondary'>
            {group.total}
          </Badge>
        </span>
        <span className='mt-0.5 block truncate text-xs leading-5 text-muted-foreground'>
          {group.latestKindLabel} · {group.latestText}
        </span>
      </span>
      <span className='shrink-0 text-xs text-fg-tertiary tabular-nums'>
        {group.latestTimeText}
      </span>
    </>
  )
}

/**
 * 按人视图：同一操作人的动态聚合成一行，最近动作与条数在组头上直接可读。
 * 多条可展开明细（相对时间保留，因为按人分组会跨天）；单条直接展示，不做无意义展开。
 */
export function ActivityActorFeed({
  rows,
  loading = false,
  unavailable = false,
  onOpen,
}: ActivityFeedProps) {
  const groups = useMemo(() => groupTimelineByActor(rows), [rows])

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
      data-slot='activity-actor-feed'
    >
      {groups.map((group) => {
        if (group.total === 1 && group.rows.length === 1) {
          const row = group.rows[0]
          if (!row) {
            return null
          }
          return row.clickable && row.route ? (
            <button
              className='flex w-full min-w-0 items-center gap-3 rounded-md px-1 py-2 text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40'
              key={group.key}
              title={`${row.kindLabel} · ${row.timeText}`}
              type='button'
              onClick={() => onOpen(row.route as string)}
            >
              <ActorHeader group={group} />
            </button>
          ) : (
            <div
              className='flex min-w-0 items-center gap-3 px-1 py-2'
              key={group.key}
              title={`${row.kindLabel} · ${row.timeText}`}
            >
              <ActorHeader group={group} />
            </div>
          )
        }

        return (
          <Collapsible key={group.key}>
            <CollapsibleTrigger className='group flex w-full min-w-0 items-center gap-3 rounded-md px-1 py-2 text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40'>
              <ActorHeader group={group} />
              <ChevronDown className='size-4 shrink-0 text-fg-tertiary transition-transform duration-(--motion-duration-fast) group-data-panel-open:rotate-180' />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className='grid min-w-0 gap-0.5 ps-10 pb-2'>
                {group.rows.map((row) => (
                  <li
                    className='flex min-w-0 items-baseline gap-2 text-xs leading-5'
                    key={row.id}
                  >
                    <span className='w-20 shrink-0 text-fg-tertiary tabular-nums'>
                      {row.timeText}
                    </span>
                    {row.clickable && row.route ? (
                      <button
                        className='min-w-0 flex-1 truncate rounded-sm text-start text-foreground transition-colors outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/40'
                        title={activityDescription(row)}
                        type='button'
                        onClick={() => onOpen(row.route as string)}
                      >
                        {row.title}
                      </button>
                    ) : (
                      <span
                        className='min-w-0 flex-1 truncate text-foreground'
                        title={activityDescription(row)}
                      >
                        {row.title}
                      </span>
                    )}
                    <span className='shrink-0 text-fg-tertiary'>
                      {row.kindLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </div>
  )
}
