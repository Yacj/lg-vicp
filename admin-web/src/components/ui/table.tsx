import * as React from 'react'
import { cn } from '@/lib/utils'
import { useScrollRestore } from '@/hooks/use-page-state'

/**
 * 表格容器：横向与纵向滚动都落在这一层，表头 `sticky top-0` 才有正确参照。
 * `containerClassName` 用于业务页传入 `max-h-(--table-max-height) overflow-y-auto`。
 * `scrollRestoreKey` 由列表页传入唯一键，用于返回该页时还原纵向滚动位置（会话内有效）。
 */
function Table({
  className,
  containerClassName,
  fixed = false,
  scrollRestoreKey,
  ...props
}: React.ComponentProps<'table'> & {
  containerClassName?: string
  /** 固定列宽布局：需要各列显式给宽度时开启，否则用 auto */
  fixed?: boolean
  /** 会话内还原纵向滚动位置的键；传了才记录/恢复，弹窗里的表格不要传 */
  scrollRestoreKey?: string
}) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  useScrollRestore(scrollRestoreKey, containerRef)

  return (
    <div
      ref={containerRef}
      data-slot='table-container'
      className={cn('relative w-full overflow-x-auto', containerClassName)}
    >
      <table
        data-slot='table'
        className={cn(
          'w-full border-separate border-spacing-0 caption-bottom bg-card text-table',
          fixed && 'table-fixed',
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return (
    <thead
      data-slot='table-header'
      className={cn('bg-table-header [&_tr]:hover:bg-transparent', className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot='table-body'
      className={cn('[&_tr:last-child_td]:border-0', className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot='table-footer'
      className={cn(
        'border-t border-split bg-muted font-medium [&>tr]:last:border-b-0',
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot='table-row'
      className={cn(
        'group/row transition-colors duration-(--motion-duration) hover:bg-table-row-hover data-[state=selected]:bg-table-row-selected',
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot='table-head'
      className={cn(
        'sticky top-0 z-20 h-(--table-header-height) border-b border-split bg-table-header px-(--table-cell-px) text-start align-middle font-semibold whitespace-nowrap text-foreground *:[[role=checkbox]]:translate-y-0.5',
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot='table-cell'
      className={cn(
        'h-(--table-row-height) border-b border-split px-(--table-cell-px) py-0 align-middle whitespace-nowrap *:[[role=checkbox]]:translate-y-0.5',
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<'caption'>) {
  return (
    <caption
      data-slot='table-caption'
      className={cn('mt-4 text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
