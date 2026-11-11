import { useState } from 'react'
import type { DateRange } from 'react-day-picker'
import { format } from 'date-fns'
import { CalendarIcon, X } from 'lucide-react'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface DateRangeValue {
  from: Date
  to: Date
}

type DateRangePickerProps = {
  value: DateRangeValue | null
  onChange: (next: DateRangeValue | null) => void
  placeholder?: string
  className?: string
  disabled?: boolean
}

/**
 * 日期区间选择：只在起止都选好后回调，避免半选状态被当成查询条件发出去。
 * 中文展示口径 `yyyy-MM-dd`，清空单独一个按钮（不嵌套在触发按钮里）。
 */
export function DateRangePicker({
  value,
  onChange,
  placeholder = '开始日期 ~ 结束日期',
  className,
  disabled = false,
}: DateRangePickerProps) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  /** 只点了起点时的暂存值，不进业务状态 */
  const [pending, setPending] = useState<DateRange | undefined>(undefined)

  const selected: DateRange | undefined =
    pending ?? (value ? { from: value.from, to: value.to } : undefined)

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setPending(undefined)
  }

  const handleSelect = (range: DateRange | undefined) => {
    if (!range?.from) {
      setPending(undefined)
      onChange(null)
      return
    }
    if (!range.to) {
      setPending(range)
      return
    }
    setPending(undefined)
    onChange({ from: range.from, to: range.to })
    setOpen(false)
  }

  const label = value
    ? `${format(value.from, 'yyyy-MM-dd')} ~ ${format(value.to, 'yyyy-MM-dd')}`
    : placeholder

  return (
    <div className={cn('flex items-center gap-1', className)}>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button
              data-empty={!value}
              className='w-full justify-start text-start font-normal data-[empty=true]:text-muted-foreground'
              variant='outline'
            />
          }
        >
          <CalendarIcon className='size-4 opacity-50' />
          <span className='truncate'>{label}</span>
        </PopoverTrigger>
        <PopoverContent align='start' className='w-auto p-0'>
          <Calendar
            captionLayout='dropdown'
            mode='range'
            numberOfMonths={isMobile ? 1 : 2}
            selected={selected}
            disabled={{ after: new Date() }}
            onSelect={handleSelect}
          />
        </PopoverContent>
      </Popover>
      {value ? (
        <Button
          aria-label='清除时间范围'
          disabled={disabled}
          size='icon'
          variant='ghost'
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      ) : null}
    </div>
  )
}
