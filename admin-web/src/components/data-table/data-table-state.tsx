import { AlertCircle, Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { TableCell, TableRow } from '@/components/ui/table'

/**
 * 骨架行：按列分格渲染，行高与真实行一致，加载完成时不会跳动。
 */
export function DataTableSkeleton({
  columnCount,
  rows = 6,
}: {
  columnCount: number
  rows?: number
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <TableRow key={rowIndex} className='hover:bg-transparent'>
          {Array.from({ length: columnCount }).map((__, cellIndex) => (
            <TableCell key={cellIndex}>
              <Skeleton
                className={cn('h-4', cellIndex === 0 ? 'w-3/5' : 'w-3/4')}
              />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

type DataTableStateProps = {
  variant: 'empty' | 'error'
  colSpan: number
  title?: string
  description?: string
  onRetry?: () => void
}

/**
 * 空态 / 错误态：占据固定高度（与 6 行等高），保持分页条位置稳定。
 */
export function DataTableState({
  variant,
  colSpan,
  title,
  description,
  onRetry,
}: DataTableStateProps) {
  const isError = variant === 'error'
  const Icon = isError ? AlertCircle : Inbox

  return (
    <TableRow className='hover:bg-transparent'>
      <TableCell colSpan={colSpan} className='h-(--table-state-height)'>
        <div className='flex flex-col items-center justify-center gap-2 text-center'>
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
            <p className='text-xs leading-5 text-fg-tertiary'>{description}</p>
          ) : null}
          {isError && onRetry ? (
            <Button variant='outline' size='sm' onClick={onRetry}>
              重试
            </Button>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  )
}
