import { createElement, useMemo, useState } from 'react'
import { Check, X } from 'lucide-react'
import {
  MENU_ICON_OPTIONS,
  resolveMenuIcon,
  searchMenuIcons,
} from '@/components/layout/menu-icons'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

export interface MenuIconPickerProps {
  value: string | null
  onChange: (value: string | null) => void
  disabled?: boolean
}

/**
 * 菜单图标选择：数据来自统一的 lucide 目录，写入 `lucide:Name`。
 * 存量 `tdesign:*` 值也能显示为对应图标（由 resolveMenuIcon 归一）。
 */
export function MenuIconPicker({
  value,
  onChange,
  disabled,
}: MenuIconPickerProps) {
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')

  const options = useMemo(() => searchMenuIcons(keyword), [keyword])

  return (
    <div className='flex items-center gap-2'>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          render={
            <Button
              className='w-full justify-start'
              disabled={disabled}
              type='button'
              variant='outline'
            />
          }
        >
          {createElement(resolveMenuIcon(value, null), {
            className: 'text-muted-foreground',
          })}
          <span className='truncate'>{value || '选择图标'}</span>
        </PopoverTrigger>
        <PopoverContent align='start' className='w-96 p-3'>
          <Input
            className='mb-2 w-full'
            placeholder='搜索图标名称或关键字'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <div className='grid max-h-64 grid-cols-8 gap-1 overflow-y-auto'>
            {options.map((option) => {
              const active = option.value === value
              return (
                <button
                  key={option.value}
                  aria-label={option.label}
                  className={cn(
                    'flex size-9 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                    active && 'border-primary/40 bg-primary/10 text-primary'
                  )}
                  title={option.label}
                  type='button'
                  onClick={() => {
                    onChange(option.value)
                    setOpen(false)
                  }}
                >
                  {createElement(resolveMenuIcon(option.value, null), {
                    className: 'size-4',
                  })}
                </button>
              )
            })}
            {options.length === 0 && (
              <p className='col-span-8 py-6 text-center text-sm text-muted-foreground'>
                没有匹配的图标
              </p>
            )}
          </div>
          <div className='mt-2 flex items-center justify-between border-t border-split pt-2'>
            <span className='text-xs text-fg-tertiary'>
              共 {MENU_ICON_OPTIONS.length} 个可选图标
            </span>
            <Button
              size='sm'
              type='button'
              variant='link'
              onClick={() => {
                onChange(null)
                setOpen(false)
              }}
            >
              <X />
              清除
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {value ? (
        <Button
          disabled={disabled}
          size='icon'
          type='button'
          variant='ghost'
          aria-label='清除图标'
          onClick={() => onChange(null)}
        >
          <X />
        </Button>
      ) : (
        <span className='flex size-8 items-center justify-center text-muted-foreground'>
          <Check className='size-4 opacity-0' />
        </span>
      )}
    </div>
  )
}
