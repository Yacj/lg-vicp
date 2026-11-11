import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  SquareMenu,
} from 'lucide-react'
import { menuTypeLabels, type MenuOption } from '@/lib/system-menu'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

/** 根节点占位值：表单里用空字符串表示「没有上级」 */
export const PARENT_ROOT_VALUE = '__root__'

type Row =
  | { kind: 'root'; id: string; key: string }
  | { kind: 'option'; key: string; option: MenuOption }

export interface MenuParentPickerProps {
  id?: string
  value: string
  options: readonly MenuOption[]
  disabled?: boolean
  invalid?: boolean
  onChange: (value: string) => void
}

/**
 * 上级菜单树形选择器。
 *
 * 后端菜单本身是树，扁平的「目录 · 名称」下拉看不出从属关系；
 * 这里按 depth 缩进、可展开收起、支持按名称/路径搜索，选中后触发器展示完整路径。
 * 禁止选中项由 `options` 预先排除（编辑时排除自身与子树），组件不再二次判断。
 */
export function MenuParentPicker({
  disabled,
  id,
  invalid,
  onChange,
  options,
  value,
}: MenuParentPickerProps) {
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [activeIndex, setActiveIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const selected = useMemo(
    () => options.find((option) => option.id === value) ?? null,
    [options, value]
  )

  /** 搜索命中项 + 其全部祖先；未搜索时返回 null 表示不做过滤 */
  const searchAllowed = useMemo(() => {
    const term = keyword.trim().toLowerCase()
    if (!term) {
      return null
    }
    const hitIds = new Set(
      options
        .filter(
          (option) =>
            option.name.toLowerCase().includes(term) ||
            option.path.toLowerCase().includes(term) ||
            menuTypeLabels[option.menuType].includes(term)
        )
        .map((option) => option.id)
    )
    const allowed = new Set<string>()
    const stack: string[] = []
    for (const option of options) {
      stack.length = option.depth
      if (hitIds.has(option.id)) {
        allowed.add(option.id)
        for (const ancestorId of stack) {
          allowed.add(ancestorId)
        }
      }
      stack[option.depth] = option.id
    }
    return allowed
  }, [keyword, options])

  const visibleOptions = useMemo(() => {
    if (searchAllowed) {
      return options.filter((option) => searchAllowed.has(option.id))
    }
    const stack: string[] = []
    return options.filter((option) => {
      stack.length = option.depth
      const hidden = stack.some((parentId) => collapsed.has(parentId))
      stack[option.depth] = option.id
      return !hidden
    })
  }, [collapsed, options, searchAllowed])

  const rows = useMemo<Row[]>(
    () => [
      { id: PARENT_ROOT_VALUE, key: '__root__', kind: 'root' },
      ...visibleOptions.map((option) => ({
        key: option.id,
        kind: 'option' as const,
        option,
      })),
    ],
    [visibleOptions]
  )

  /** 打开时清空搜索、展开全部，并把高亮落到当前选中项 */
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setKeyword('')
      setCollapsed(new Set())
      // rows 第一项是「无（根节点）」，所以选项序号要 +1
      setActiveIndex(
        Math.max(0, options.findIndex((item) => item.id === value) + 1)
      )
    }
    setOpen(next)
  }

  useEffect(() => {
    if (!open) {
      return
    }
    const node = listRef.current?.querySelector('[data-active="true"]')
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open])

  const commit = (next: string) => {
    onChange(next)
    setOpen(false)
  }

  const toggleCollapsed = (optionId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(optionId)) {
        next.delete(optionId)
      } else {
        next.add(optionId)
      }
      return next
    })
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(rows.length - 1, index + 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(0, index - 1))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const row = rows[activeIndex]
      if (!row) {
        return
      }
      commit(row.kind === 'root' ? '' : row.option.id)
      return
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const row = rows[activeIndex]
      if (!row || row.kind !== 'option' || !row.option.hasChildren) {
        return
      }
      event.preventDefault()
      const isCollapsed = collapsed.has(row.option.id)
      if (event.key === 'ArrowRight' && isCollapsed) {
        toggleCollapsed(row.option.id)
      }
      if (event.key === 'ArrowLeft' && !isCollapsed) {
        toggleCollapsed(row.option.id)
      }
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            aria-invalid={invalid || undefined}
            className={cn(
              'flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-2 text-sm shadow-none transition-[border-color,box-shadow] outline-none',
              'hover:border-ring/60 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'aria-invalid:border-destructive aria-invalid:ring-destructive/20',
              'dark:bg-fill dark:hover:bg-fill-strong'
            )}
            disabled={disabled}
            id={id}
            type='button'
          />
        }
      >
        <span className='flex min-w-0 flex-1 items-center gap-2 text-start'>
          {selected ? (
            <>
              <MenuTypeIcon menuType={selected.menuType} />
              <span className='truncate' title={selected.path}>
                {selected.path}
              </span>
            </>
          ) : (
            <>
              <Folder className='size-4 shrink-0 text-muted-foreground' />
              <span className='text-muted-foreground'>无（根节点）</span>
            </>
          )}
        </span>
        <ChevronDown className='size-4 shrink-0 opacity-50' />
      </PopoverTrigger>

      <PopoverContent
        align='start'
        className='w-(--anchor-width) min-w-72 p-0'
        sideOffset={4}
      >
        <div className='border-b border-split p-2'>
          <Input
            autoFocus
            className='h-7'
            placeholder='搜索名称或路径'
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={handleKeyDown}
          />
        </div>

        <div
          aria-label='上级菜单'
          className='max-h-72 overflow-y-auto p-1'
          ref={listRef}
          role='listbox'
        >
          {rows.map((row, index) => {
            const active = index === activeIndex
            if (row.kind === 'root') {
              const isSelected = value === ''
              return (
                <div
                  aria-selected={isSelected}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm',
                    active && 'bg-accent',
                    isSelected && 'text-primary'
                  )}
                  data-active={active}
                  key={row.key}
                  role='option'
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => commit('')}
                >
                  <Folder className='size-4 shrink-0 text-muted-foreground' />
                  <span className='flex-1 truncate text-muted-foreground'>
                    无（根节点）
                  </span>
                  {isSelected ? <Check className='size-4' /> : null}
                </div>
              )
            }

            const option = row.option
            const isSelected = option.id === value
            const isCollapsed = collapsed.has(option.id)
            return (
              <div
                aria-selected={isSelected}
                className={cn(
                  'flex cursor-pointer items-center gap-1.5 rounded-sm py-1.5 pe-2 text-sm',
                  active && 'bg-accent',
                  isSelected && 'text-primary'
                )}
                data-active={active}
                key={row.key}
                role='option'
                style={{ paddingInlineStart: 8 + option.depth * 16 }}
                title={option.path}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => commit(option.id)}
              >
                {option.hasChildren ? (
                  <button
                    aria-label={isCollapsed ? '展开子级' : '收起子级'}
                    className='flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-fill hover:text-foreground'
                    tabIndex={-1}
                    type='button'
                    onClick={(event) => {
                      event.stopPropagation()
                      toggleCollapsed(option.id)
                    }}
                  >
                    <ChevronRight
                      className={cn(
                        'size-3.5 transition-transform',
                        !isCollapsed && 'rotate-90'
                      )}
                    />
                  </button>
                ) : (
                  <span className='size-4 shrink-0' />
                )}
                <MenuTypeIcon menuType={option.menuType} />
                <span className='truncate'>{option.name}</span>
                <span className='ms-auto ps-2 text-xs text-muted-foreground'>
                  {menuTypeLabels[option.menuType]}
                </span>
                {isSelected ? <Check className='size-4 shrink-0' /> : null}
              </div>
            )
          })}

          {visibleOptions.length === 0 && keyword.trim() ? (
            <p className='px-2 py-6 text-center text-sm text-muted-foreground'>
              没有匹配的菜单
            </p>
          ) : null}
        </div>

        <div className='border-t border-split px-3 py-1.5 text-xs text-muted-foreground'>
          共 {options.length} 个可选上级 · 方向键选择，回车确认
        </div>
      </PopoverContent>
    </Popover>
  )
}

function MenuTypeIcon({ menuType }: { menuType: MenuOption['menuType'] }) {
  return menuType === 'DIRECTORY' ? (
    <Folder className='size-4 shrink-0 text-muted-foreground' />
  ) : (
    <SquareMenu className='size-4 shrink-0 text-muted-foreground' />
  )
}
