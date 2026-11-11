/**
 * 后端菜单树 → 侧栏导航数据。
 *
 * 纯映射，不依赖 React 状态：
 * - 目录转成可折叠分组，子项为空的分组直接丢弃；
 * - 菜单叶子按 `componentKey` 是否已登记决定是否可点击；
 * - 外链转成 `external`，由渲染层用 <a> 处理。
 */
import type { SidebarMenuItem } from '@/types/menu'
import { Circle, Folder } from 'lucide-react'
import { hasMenuComponent } from '@/lib/component-registry'
import { resolveMenuIcon } from './menu-icons'
import type { NavGroup, NavItem } from './types'

function toNavItems(
  items: readonly SidebarMenuItem[],
  isEnabled: (componentKey: string | null) => boolean
): NavItem[] {
  return items.flatMap<NavItem>((item) => {
    const path =
      item.path ?? (item.target?.kind === 'internal' ? item.target.path : null)
    const icon = resolveMenuIcon(
      item.icon,
      path,
      item.type === 'DIRECTORY' ? Folder : Circle
    )

    if (item.type === 'DIRECTORY') {
      const children = toNavItems(item.children, isEnabled)
      return children.length > 0
        ? [{ icon, items: children, title: item.title }]
        : []
    }

    if (item.target?.kind === 'external') {
      return [
        { external: true, icon, title: item.title, url: item.target.href },
      ]
    }

    if (!path) {
      return []
    }

    return [
      {
        disabled: !isEnabled(item.componentKey),
        icon,
        title: item.title,
        url: path,
      },
    ]
  })
}

/**
 * 分组标题取一级菜单名；一级菜单本身是页面时（如「项目管理」），
 * 单独成组，仍可点击。
 */
export function toNavGroups(
  menus: readonly SidebarMenuItem[],
  isEnabled: (componentKey: string | null) => boolean = hasMenuComponent
): NavGroup[] {
  return menus.flatMap<NavGroup>((menu) => {
    if (menu.type === 'MENU') {
      return [{ items: toNavItems([menu], isEnabled), title: menu.title }]
    }
    const items = toNavItems(menu.children, isEnabled)
    return items.length > 0 ? [{ items, title: menu.title }] : []
  })
}
