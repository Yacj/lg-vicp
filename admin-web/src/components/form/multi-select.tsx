import { useMemo, useState } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

export interface MultiSelectOption {
  value: string
  label: string
  /** 分组名：同一份选项来自两套数据时（如产品管理 + 图集知识库），用分组标题隔开 */
  group?: string
  disabled?: boolean
}

export interface MultiSelectProps {
  options: readonly MultiSelectOption[]
  value: readonly string[]
  onChange: (next: string[]) => void
  placeholder?: string
  /** 最多可选数量（含已选） */
  max?: number
  disabled?: boolean
  emptyText?: string
  loading?: boolean
}

/**
 * 多选下拉：触发按钮显示已选标签，浮层内提供搜索与勾选。
 * 选中的值即便不在 options 里也保留展示，避免资料超出一页时被悄悄丢掉。
 */
export function MultiSelect({
  options,
  value,
  onChange,
  placeholder = '请选择',
  max,
  disabled,
  emptyText = '暂无可选项',
  loading,
}: MultiSelectProps) {
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')

  const selected = useMemo(() => {
    const labelOf = new Map(options.map((option) => [option.value, option.label]))
    return value.map((item) => ({
      label: labelOf.get(item) ?? item,
      value: item,
    }))
  }, [options, value])

  const filtered = useMemo(() => {
    const target = keyword.trim().toLocaleLowerCase()
    if (!target) {
      return options
    }
    return options.filter((option) =>
      option.label.toLocaleLowerCase().includes(target)
    )
  }, [keyword, options])

  const reachedMax = max !== undefined && value.length >= max

  /** 按 group 聚拢，保持后端返回的顺序；没有 group 的选项归到同一组 */
  const grouped = useMemo(() => {
    const groups: Array<{ name?: string, items: MultiSelectOption[] }> = []
    for (const option of filtered) {
      const existing = groups.find((group) => group.name === option.group)
      if (existing) {
        existing.items.push(option)
      } else {
        groups.push({ name: option.group, items: [option] })
      }
    }
    return groups
  }, [filtered])

  const renderOption = (option: MultiSelectOption) => {
    const checked = value.includes(option.value)
    const optionDisabled = option.disabled || (!checked && reachedMax)
    return (
      <button
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm transition-colors',
          'hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50'
        )}
        disabled={optionDisabled}
        key={option.value}
        type='button'
        onClick={() => toggle(option.value)}
      >
        <Checkbox checked={checked} tabIndex={-1} />
        <span className='min-w-0 flex-1 truncate'>{option.label}</span>
        {checked && <Check className='size-3.5 text-primary' />}
      </button>
    )
  }

  const toggle = (item: string) => {
    if (value.includes(item)) {
      onChange(value.filter((current) => current !== item))
      return
    }
    if (reachedMax) {
      return
    }
    onChange([...value, item])
  }

  return (
    <div className='grid gap-2'>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button
              className='h-auto min-h-8 w-full justify-between py-1.5'
              disabled={disabled}
              type='button'
              variant='outline'
            />
          }
        >
          <span className='flex min-w-0 flex-wrap items-center gap-1.5'>
            {selected.length === 0 ? (
              <span className='text-muted-foreground'>{placeholder}</span>
            ) : (
              selected.map((item) => (
                <span
                  className='inline-flex max-w-full items-center gap-1 rounded-sm bg-fill px-1.5 py-0.5 text-xs text-foreground'
                  key={item.value}
                  title={item.label}
                >
                  <span className='whitespace-normal break-all'>{item.label}</span>
                  <button
                    aria-label={`移除 ${item.label}`}
                    className='shrink-0 text-muted-foreground hover:text-foreground'
                    type='button'
                    onClick={(event) => {
                      event.stopPropagation()
                      toggle(item.value)
                    }}
                  >
                    <X className='size-3' />
                  </button>
                </span>
              ))
            )}
          </span>
          <ChevronDown className='shrink-0 text-muted-foreground' />
        </PopoverTrigger>
        <PopoverContent align='start' className='min-w-(--anchor-width) p-0'>
          <div className='border-b border-split p-2'>
            <Input
              className='w-full'
              placeholder='搜索'
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>
          <div className='max-h-56 overflow-y-auto p-1'>
            {loading ? (
              <p className='px-2 py-6 text-center text-sm text-muted-foreground'>
                加载中
              </p>
            ) : filtered.length === 0 ? (
              <p className='px-2 py-6 text-center text-sm text-muted-foreground'>
                {emptyText}
              </p>
            ) : grouped.length > 1 ? (
              grouped.map((group) => (
                <div key={group.name ?? '__flat'}>
                  {group.name && (
                    <p className='px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground'>
                      {group.name}
                    </p>
                  )}
                  {group.items.map(renderOption)}
                </div>
              ))
            ) : (
              grouped[0]?.items.map(renderOption)
            )}
          </div>
        </PopoverContent>
      </Popover>
      {max !== undefined && (
        <p className='text-xs text-muted-foreground'>
          已选 {value.length} / 最多 {max} 项
        </p>
      )}
    </div>
  )
}
