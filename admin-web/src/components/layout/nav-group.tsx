import { type ReactNode } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { Badge } from '../ui/badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import {
  type NavCollapsible,
  type NavItem,
  type NavLink,
  type NavGroup as NavGroupProps,
} from './types'

/** Base UI Collapsible 面板的展开/收起动画，替代原先依赖 Radix 尺寸变量的自定义 CSS */
const collapsiblePanelClassName = [
  'h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-300 ease-out',
  'data-[starting-style]:h-0 data-[ending-style]:h-0',
].join(' ')

export function NavGroup({ title, items }: NavGroupProps) {
  const { state, isMobile } = useSidebar()
  const href = useLocation({ select: (location) => location.href })
  return (
    <SidebarGroup>
      {title ? <SidebarGroupLabel>{title}</SidebarGroupLabel> : null}
      <SidebarMenu>
        {items.map((item) => {
          const key = `${item.title}-${item.url ?? ''}`

          if (!item.items)
            return <SidebarMenuLink key={key} item={item} href={href} />

          if (state === 'collapsed' && !isMobile)
            return (
              <SidebarMenuCollapsedDropdown key={key} item={item} href={href} />
            )

          return <SidebarMenuCollapsible key={key} item={item} href={href} />
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function NavBadge({ children }: { children: ReactNode }) {
  return <Badge className='rounded-full px-1 py-0 text-xs'>{children}</Badge>
}

function SidebarMenuLink({ item, href }: { item: NavLink; href: string }) {
  const { setOpenMobile } = useSidebar()

  const content = (
    <>
      {item.icon && <item.icon />}
      <span>{item.title}</span>
      {item.badge && <NavBadge>{item.badge}</NavBadge>}
    </>
  )

  if (item.disabled) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton disabled tooltip={item.title}>
          {content}
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={checkIsActive(href, item)}
        tooltip={item.title}
        render={
          item.external ? (
            <a href={String(item.url)} target='_blank' rel='noreferrer' />
          ) : (
            <Link to={item.url} onClick={() => setOpenMobile(false)} />
          )
        }
      >
        {content}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/**
 * 二级及以下菜单。后端存在三级结构（知识中心 → 标准规范 → 标准文件），
 * 这里按需递归，避免把第三级压平成同级造成语义丢失。
 */
function NavSubList({ items, href }: { items: NavItem[]; href: string }) {
  const { setOpenMobile } = useSidebar()

  return (
    <SidebarMenuSub>
      {items.map((item) => {
        if (item.items) {
          return (
            <SidebarMenuItem key={`${item.title}-group`}>
              <Collapsible
                defaultOpen={checkIsActive(href, item, true)}
                className='group/nested'
                render={<div />}
              >
                <CollapsibleTrigger render={<SidebarMenuSubButton />}>
                  {item.icon && <item.icon />}
                  <span>{item.title}</span>
                  <ChevronRight className='ms-auto size-3 transition-transform duration-200 group-data-[open]/nested:rotate-90' />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <NavSubList items={item.items} href={href} />
                </CollapsibleContent>
              </Collapsible>
            </SidebarMenuItem>
          )
        }

        return (
          <SidebarMenuSubItem key={`${item.title}-${item.url}`}>
            <SidebarMenuSubButton
              isActive={!item.disabled && checkIsActive(href, item)}
              aria-disabled={item.disabled}
              render={
                item.disabled ? (
                  <span className='opacity-50' />
                ) : item.external ? (
                  <a href={String(item.url)} target='_blank' rel='noreferrer' />
                ) : (
                  <Link to={item.url} onClick={() => setOpenMobile(false)} />
                )
              }
            >
              {item.icon && <item.icon />}
              <span>{item.title}</span>
              {item.badge && <NavBadge>{item.badge}</NavBadge>}
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
        )
      })}
    </SidebarMenuSub>
  )
}

function SidebarMenuCollapsible({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  return (
    <Collapsible
      defaultOpen={checkIsActive(href, item, true)}
      className='group/collapsible'
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger render={<SidebarMenuButton tooltip={item.title} />}>
        {item.icon && <item.icon />}
        <span>{item.title}</span>
        {item.badge && <NavBadge>{item.badge}</NavBadge>}
        <ChevronRight className='ms-auto transition-transform duration-200 group-data-[open]/collapsible:rotate-90 rtl:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent className={collapsiblePanelClassName}>
        <NavSubList items={item.items} href={href} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** 折叠态下拉只展示叶子，嵌套分组拍平，避免下拉里再套弹出层 */
function flattenNavLinks(items: NavItem[]): NavLink[] {
  return items.flatMap<NavLink>((item) =>
    item.items ? flattenNavLinks(item.items) : [item]
  )
}

function SidebarMenuCollapsedDropdown({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarMenuButton
              tooltip={item.title}
              isActive={checkIsActive(href, item)}
              className='group/popup'
            />
          }
        >
          {item.icon && <item.icon />}
          <span>{item.title}</span>
          {item.badge && <NavBadge>{item.badge}</NavBadge>}
          <ChevronRight className='ms-auto transition-transform duration-200 group-data-[popup-open]/popup:rotate-90' />
        </DropdownMenuTrigger>
        <DropdownMenuContent side='right' align='start' sideOffset={4}>
          <DropdownMenuLabel>
            {item.title} {item.badge ? `(${item.badge})` : ''}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {flattenNavLinks(item.items).map((sub) => (
            <DropdownMenuItem
              key={`${sub.title}-${sub.url}`}
              disabled={sub.disabled}
              render={
                <Link
                  to={sub.url}
                  className={`${checkIsActive(href, sub) ? 'bg-secondary' : ''}`}
                />
              }
            >
              {sub.icon && <sub.icon />}
              <span className='max-w-52 text-wrap'>{sub.title}</span>
              {sub.badge && (
                <span className='ms-auto text-xs'>{sub.badge}</span>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  )
}

function checkIsActive(href: string, item: NavItem, mainNav = false) {
  return (
    href === item.url || // /endpoint?search=param
    (item.url !== undefined && href.split('?')[0] === item.url) || // endpoint
    !!item.items?.filter((i) => i.url === href).length || // if child nav is active
    (mainNav &&
      href.split('/')[1] !== '' &&
      typeof item.url === 'string' &&
      href.split('/')[1] === item.url.split('/')[1])
  )
}
