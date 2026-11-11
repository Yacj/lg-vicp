import { format } from 'date-fns'

/**
 * 表格里的时间列：日期与时间分两行，避免窄列被右侧粘性操作列裁掉。
 */
export function DateTimeCell({ value }: { value: string | null | undefined }) {
  if (!value) {
    return <span className='text-sm text-muted-foreground'>—</span>
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return <span className='text-sm text-muted-foreground'>—</span>
  }
  return (
    <div className='text-sm leading-5 text-muted-foreground tabular-nums'>
      <p>{format(date, 'yyyy-MM-dd')}</p>
      <p className='text-xs text-fg-tertiary'>{format(date, 'HH:mm')}</p>
    </div>
  )
}
