import { useState } from 'react'
import { AlertCircle, ChevronDown, Loader2, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  formatDateTime,
  isSiteTaskInflight,
  siteTaskStatusMeta,
} from '@/lib/collection'
import { PageCard } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { SiteTaskListItem } from '@/types/collection'

type SiteRunStatusProps = {
  tasks: SiteTaskListItem[]
  isPending: boolean
  isError: boolean
  onRetry: () => void
  onOpenSources: () => void
}

/**
 * 采集状态区：启用数量、正在采集的进度、最近一次结果。
 * 只陈述后端可核对的事实（运行状态与计数），不承诺「新增 N 条」这类无法验证的数字。
 */
export function SiteRunStatus({
  tasks,
  isPending,
  isError,
  onRetry,
  onOpenSources,
}: SiteRunStatusProps) {
  const [expanded, setExpanded] = useState(false)

  const enabledTasks = tasks.filter((task) => task.enabled)
  const inflightTasks = enabledTasks.filter((task) =>
    isSiteTaskInflight(task.latestTaskStatus)
  )
  const lastRuns = tasks
    .filter((task) => task.latestRun)
    .sort((a, b) => {
      const left = a.latestRun?.startedAt ?? ''
      const right = b.latestRun?.startedAt ?? ''
      return right.localeCompare(left)
    })
  const lastRun = lastRuns[0]?.latestRun ?? null
  const failures = tasks
    .filter((task) => task.latestRun?.status === 'FAILED')
    .map((task) => ({
      id: task.id,
      name: task.name,
      message: task.latestRun?.errorMessage ?? '未返回失败原因',
    }))

  return (
    <PageCard className='flex flex-col gap-2 p-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex min-w-0 flex-wrap items-center gap-2 text-sm'>
          {isPending ? (
            <>
              <Skeleton className='h-4 w-40' />
              <Skeleton className='h-4 w-24' />
            </>
          ) : isError ? (
            <>
              <AlertCircle className='size-4 text-destructive' />
              <span className='text-destructive'>采集状态获取失败</span>
              <Button size='sm' variant='outline' onClick={onRetry}>
                重试
              </Button>
            </>
          ) : enabledTasks.length === 0 ? (
            <>
              <AlertCircle className='size-4 text-warning' />
              <span className='text-foreground'>还没有启用的数据源</span>
              <Button size='sm' variant='outline' onClick={onOpenSources}>
                去配置数据源
              </Button>
            </>
          ) : inflightTasks.length > 0 ? (
            <>
              <Loader2 className='size-4 animate-spin text-primary' />
              <span className='text-foreground'>
                正在采集{' '}
                <span className='tabular-nums'>
                  {inflightTasks.length}/{enabledTasks.length}
                </span>{' '}
                个数据源
              </span>
              <span className='text-muted-foreground'>
                采集结束后列表自动刷新
              </span>
            </>
          ) : lastRun ? (
            <>
              <Badge
                dot
                variant={siteTaskStatusMeta[lastRun.status].tone}
              >
                {siteTaskStatusMeta[lastRun.status].label}
              </Badge>
              <span className='text-foreground'>
                最近一次采集 {formatDateTime(lastRun.startedAt)}
              </span>
              <span className='text-muted-foreground tabular-nums'>
                发现 {lastRun.discoveredCount} · 成功 {lastRun.successCount} ·
                失败 {lastRun.failedCount} · 去重 {lastRun.duplicateCount}
              </span>
            </>
          ) : (
            <>
              <RefreshCw className='size-4 text-fg-tertiary' />
              <span className='text-muted-foreground'>
                尚未执行过采集，点「立即采集」开始
              </span>
            </>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-3 text-xs text-muted-foreground'>
          <span className='tabular-nums'>
            共 {tasks.length} 个数据源 · 已启用 {enabledTasks.length}
          </span>
          {failures.length > 0 ? (
            <Button
              className='h-auto p-0 text-xs'
              size='inline'
              variant='link'
              onClick={() => setExpanded((prev) => !prev)}
            >
              查看失败原因
              <ChevronDown
                className={cn(
                  'size-3 transition-transform',
                  expanded && 'rotate-180'
                )}
              />
            </Button>
          ) : null}
        </div>
      </div>

      {expanded && failures.length > 0 ? (
        <ul className='flex flex-col gap-1 border-t border-split pt-2 text-xs text-destructive'>
          {failures.map((item) => (
            <li className='truncate' key={item.id}>
              {item.name}：{item.message}
            </li>
          ))}
        </ul>
      ) : null}
    </PageCard>
  )
}
