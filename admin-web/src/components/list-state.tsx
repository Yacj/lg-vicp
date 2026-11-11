import { AlertCircle, Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * 卡片/自由布局列表的空态与错误态。
 *
 * `DataTableState` 的根节点是 `<tr>`，只能放进 `<tbody>`；卡片列表需要 `<div>` 根节点，
 * 直接复用会产出非法 HTML，所以这里独立一份，视觉规格与表格态一致。
 */
export function ListState({
  variant,
  title,
  description,
  onRetry,
  className,
}: {
  variant: 'empty' | 'error'
  title?: string
  description?: string
  onRetry?: () => void
  className?: string
}) {
  const isError = variant === 'error'
  const Icon = isError ? AlertCircle : Inbox

  return (
    <div
      className={cn(
        'flex min-h-40 flex-col items-center justify-center gap-2 px-4 py-10 text-center',
        className
      )}
    >
      <Icon
        className={cn(
          'size-8',
          isError ? 'text-destructive' : 'text-fg-tertiary'
        )}
      />
      <p
        className={cn(
          'text-sm leading-5',
          isError ? 'text-destructive' : 'text-foreground'
        )}
      >
        {title ?? (isError ? '加载失败' : '暂无数据')}
      </p>
      {description ? (
        <p className='max-w-lg text-xs leading-5 text-fg-tertiary'>
          {description}
        </p>
      ) : null}
      {isError && onRetry ? (
        <Button variant='outline' size='sm' onClick={onRetry}>
          重试
        </Button>
      ) : null}
    </div>
  )
}

/** 卡片骨架：高度对齐真实卡片，加载完成不跳动 */
export function ListSkeleton({
  rows = 3,
  className,
}: {
  rows?: number
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-3 p-4', className)}>
      {Array.from({ length: rows }).map((_, index) => (
        <div className='flex flex-col gap-2' key={index}>
          <Skeleton className='h-4 w-2/5' />
          <Skeleton className='h-4 w-4/5' />
          <Skeleton className='h-3 w-1/3' />
        </div>
      ))}
    </div>
  )
}
