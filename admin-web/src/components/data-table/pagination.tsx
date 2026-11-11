import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn, getPageNumbers } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type DataTablePaginationProps = {
  /** 总条数（服务端分页传后端 total，客户端分页传到过滤后的行数） */
  total: number
  /** 当前页，从 1 开始 */
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  pageSizeOptions?: number[]
  /** 请求中：禁用交互，避免连点 */
  isFetching?: boolean
  className?: string
  /** 左侧总条数文案，缺省为「共 N 条」；卡片列表用它换成「共 N 条采集记录」 */
  totalText?: (total: number) => ReactNode
}

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50, 100]

/**
 * 分页条：AntD 布局——左侧总条数，右侧每页条数、页码、跳页。
 */
export function DataTablePagination({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  isFetching = false,
  className,
  totalText,
}: DataTablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(Math.max(1, page), totalPages)
  const pageNumbers = getPageNumbers(currentPage, totalPages)
  const disabled = isFetching

  const goTo = (next: number) => {
    const target = Math.min(Math.max(1, next), totalPages)
    if (target !== currentPage) {
      onPageChange(target)
    }
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground',
        className
      )}
    >
      <span className='tabular-nums'>{totalText ? totalText(total) : `共 ${total} 条`}</span>

      <div className='flex flex-wrap items-center gap-2'>
        {onPageSizeChange && (
          <Select
            items={pageSizeOptions.map((size) => ({
              label: `${size} 条/页`,
              value: String(size),
            }))}
            value={String(pageSize)}
            onValueChange={(value) => {
              if (value == null) return
              onPageSizeChange(Number(value))
            }}
          >
            <SelectTrigger className='h-8 w-27' aria-label='每页条数'>
              <SelectValue placeholder={`${pageSize} 条/页`} />
            </SelectTrigger>
            <SelectContent side='top'>
              {pageSizeOptions.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size} 条/页
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Button
          variant='outline'
          size='icon'
          onClick={() => goTo(currentPage - 1)}
          disabled={disabled || currentPage <= 1}
        >
          <span className='sr-only'>上一页</span>
          <ChevronLeft />
        </Button>

        {pageNumbers.map((pageNumber, index) => (
          <span key={`${pageNumber}-${index}`} className='flex items-center'>
            {pageNumber === '...' ? (
              <span className='px-1'>...</span>
            ) : (
              <Button
                variant={currentPage === pageNumber ? 'default' : 'outline'}
                size='icon'
                onClick={() => goTo(pageNumber as number)}
                disabled={disabled}
              >
                <span className='sr-only'>第 {pageNumber} 页</span>
                <span aria-hidden='true' className='tabular-nums'>
                  {pageNumber}
                </span>
              </Button>
            )}
          </span>
        ))}

        <Button
          variant='outline'
          size='icon'
          onClick={() => goTo(currentPage + 1)}
          disabled={disabled || currentPage >= totalPages}
        >
          <span className='sr-only'>下一页</span>
          <ChevronRight />
        </Button>

        <span className='ms-2 hidden items-center gap-1.5 sm:flex'>
          跳至
          <Input
            type='number'
            min={1}
            max={totalPages}
            defaultValue={currentPage}
            key={`${currentPage}-${totalPages}`}
            aria-label='跳至页码'
            className='h-8 w-14 px-2 text-center'
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              const next = Number(event.currentTarget.value)
              if (Number.isFinite(next)) goTo(next)
            }}
          />
          页
        </span>
      </div>
    </div>
  )
}
