import { RotateCcw, Search } from 'lucide-react'
import { DateRangePicker } from '@/components/date-range-picker'
import { PageCard } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { SiteTaskListItem } from '@/types/collection'
import type { SiteFilterValue } from './site-filter-value'

type SiteFilterBarProps = {
  value: SiteFilterValue
  tasks: SiteTaskListItem[]
  onChange: (next: SiteFilterValue) => void
  onSearch: () => void
  onReset: () => void
  isSearching?: boolean
}

/** 采集结果的筛选：时间区间 / 数据源 / 关键词 */
export function SiteFilterBar({
  value,
  tasks,
  onChange,
  onSearch,
  onReset,
  isSearching = false,
}: SiteFilterBarProps) {
  const sourceItems = [
    { label: '全部数据源', value: 'all' },
    ...tasks.map((task) => ({ label: task.name, value: task.id })),
  ]

  return (
    <PageCard className='flex flex-wrap items-end gap-3 p-4'>
      <div className='grid gap-1.5'>
        <span className='text-sm leading-5 font-medium'>采集时间</span>
        <DateRangePicker
          className='w-72'
          value={value.range}
          onChange={(range) => onChange({ ...value, range })}
        />
      </div>

      <div className='grid gap-1.5'>
        <span className='text-sm leading-5 font-medium'>数据源</span>
        <Select
          items={sourceItems}
          value={value.sourceId || 'all'}
          onValueChange={(next) => {
            if (next == null) return
            onChange({ ...value, sourceId: next === 'all' ? '' : next })
          }}
        >
          <SelectTrigger aria-label='数据源' className='w-56'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sourceItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='grid gap-1.5'>
        <span className='text-sm leading-5 font-medium'>关键词</span>
        <Input
          aria-label='关键词'
          className='w-64'
          placeholder='搜索标题、网址或摘要'
          value={value.keyword}
          onChange={(event) =>
            onChange({ ...value, keyword: event.target.value })
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSearch()
          }}
        />
      </div>

      <Button disabled={isSearching} onClick={onSearch}>
        <Search />
        查询
      </Button>
      <Button variant='outline' onClick={onReset}>
        <RotateCcw />
        重置
      </Button>
    </PageCard>
  )
}
