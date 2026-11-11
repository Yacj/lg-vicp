import { type Column } from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  EyeOff,
  MoreHorizontal,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type DataTableColumnHeaderProps<TData, TValue> =
  React.HTMLAttributes<HTMLDivElement> & {
    column: Column<TData, TValue>
    title: string
  }

/**
 * 表头：点击标题直接切换升序/降序/取消（AntD 行为），
 * 右侧图标按钮承载「隐藏列」等低频操作，平时隐藏。
 */
export function DataTableColumnHeader<TData, TValue>({
  column,
  title,
  className,
}: DataTableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return <div className={cn(className)}>{title}</div>
  }

  const sorted = column.getIsSorted()

  return (
    <div className={cn('group/header flex items-center gap-0.5', className)}>
      <Button
        variant='ghost'
        size='sm'
        className='-ms-2 h-7 gap-1 px-2 font-semibold'
        onClick={column.getToggleSortingHandler()}
      >
        <span>{title}</span>
        {sorted === 'desc' ? (
          <ArrowDown className='size-3.5 text-primary' />
        ) : sorted === 'asc' ? (
          <ArrowUp className='size-3.5 text-primary' />
        ) : (
          <ArrowUpDown className='size-3.5 opacity-0 transition-opacity duration-(--motion-duration-fast) group-hover/header:opacity-40' />
        )}
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='ghost'
              size='icon'
              className='size-6 opacity-0 transition-opacity duration-(--motion-duration-fast) group-hover/header:opacity-100 data-[popup-open]:opacity-100'
            />
          }
        >
          <MoreHorizontal className='size-3.5' />
          <span className='sr-only'>列设置</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='start'>
          <DropdownMenuItem onClick={() => column.toggleSorting(false)}>
            <ArrowUp className='size-3.5 text-muted-foreground' />
            升序
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => column.toggleSorting(true)}>
            <ArrowDown className='size-3.5 text-muted-foreground' />
            降序
          </DropdownMenuItem>
          {sorted && (
            <DropdownMenuItem onClick={() => column.clearSorting()}>
              <ArrowUpDown className='size-3.5 text-muted-foreground' />
              取消排序
            </DropdownMenuItem>
          )}
          {column.getCanHide() && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => column.toggleVisibility(false)}>
                <EyeOff className='size-3.5 text-muted-foreground' />
                隐藏列
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
