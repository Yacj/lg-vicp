import React from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, ChevronRight, Laptop, Moon, Sun } from 'lucide-react'
import { useMenuStore } from '@/stores/menu-store'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { toNavGroups } from './layout/sidebar-menus'
import type { NavCollapsible, NavItem, NavLink } from './layout/types'
import { ScrollArea } from './ui/scroll-area'

function isCollapsible(item: NavItem): item is NavCollapsible {
  return Array.isArray(item.items)
}

/** 搜索面板只列可点击叶子，嵌套分组拍平；未迁移页面不进结果 */
function flattenLeaves(items: NavItem[]): NavLink[] {
  return items.flatMap<NavLink>((item) => {
    if (isCollapsible(item)) {
      return flattenLeaves(item.items)
    }
    return item.disabled ? [] : [item]
  })
}

export function CommandMenu() {
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { open, setOpen } = useSearch()
  const menus = useMenuStore((state) => state.projection?.sidebarMenus)

  const groups = React.useMemo(
    () =>
      toNavGroups(menus ?? [])
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => !item.disabled),
        }))
        .filter((group) => group.items.length > 0),
    [menus]
  )

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen]
  )

  const goTo = (url: string, external?: boolean) => {
    if (external) {
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    navigate({ to: url })
  }

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <CommandInput placeholder='搜索菜单或命令…' />
      <CommandList>
        <ScrollArea className='h-72 pe-1'>
          <CommandEmpty>没有匹配结果</CommandEmpty>
          {groups.map((group) => (
            <CommandGroup key={group.title} heading={group.title}>
              {group.items.map((navItem, index) => {
                if (!isCollapsible(navItem)) {
                  return (
                    <CommandItem
                      key={`${navItem.url}-${index}`}
                      value={navItem.title}
                      onSelect={() =>
                        runCommand(() =>
                          goTo(String(navItem.url), navItem.external)
                        )
                      }
                    >
                      <div className='flex size-4 items-center justify-center'>
                        <ArrowRight className='size-2 text-muted-foreground/80' />
                      </div>
                      {navItem.title}
                    </CommandItem>
                  )
                }

                return flattenLeaves(navItem.items).map((subItem, subIndex) => (
                  <CommandItem
                    key={`${navItem.title}-${subIndex}`}
                    value={`${navItem.title}-${subItem.title}`}
                    onSelect={() =>
                      runCommand(() =>
                        goTo(String(subItem.url), subItem.external)
                      )
                    }
                  >
                    <div className='flex size-4 items-center justify-center'>
                      <ArrowRight className='size-2 text-muted-foreground/80' />
                    </div>
                    {navItem.title} <ChevronRight /> {subItem.title}
                  </CommandItem>
                ))
              })}
            </CommandGroup>
          ))}
          <CommandSeparator />
          <CommandGroup heading='主题'>
            <CommandItem onSelect={() => runCommand(() => setTheme('light'))}>
              <Sun /> <span>浅色</span>
            </CommandItem>
            <CommandItem onSelect={() => runCommand(() => setTheme('dark'))}>
              <Moon className='scale-90' />
              <span>深色</span>
            </CommandItem>
            <CommandItem onSelect={() => runCommand(() => setTheme('system'))}>
              <Laptop />
              <span>跟随系统</span>
            </CommandItem>
          </CommandGroup>
        </ScrollArea>
      </CommandList>
    </CommandDialog>
  )
}
