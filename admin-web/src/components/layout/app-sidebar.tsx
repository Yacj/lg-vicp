import { useMemo } from 'react'
import { useMenuStore } from '@/stores/menu-store'
import { useLayout } from '@/context/layout-provider'
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarRail,
} from '@/components/ui/sidebar'
import { AppTitle } from './app-title'
import { NavGroup } from './nav-group'
import { LOCAL_MENU_GROUP } from '@/lib/local-menus'
import { toNavGroups } from './sidebar-menus'

/**
 * 侧栏完全由后端菜单投影驱动：顺序、层级、名称、显隐都以后端为准。
 * 未登记组件的菜单仍显示但置灰，避免点进 404。
 */
export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const menus = useMenuStore((state) => state.projection?.sidebarMenus)

  // 本地菜单排在后端菜单之前：工作台这类静态首页不入库，但仍要在侧栏可见
  const groups = useMemo(
    () => toNavGroups([LOCAL_MENU_GROUP, ...(menus ?? [])]),
    [menus]
  )

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      {/* 顶栏是 h-13。inset/floating 的侧栏容器另有 p-2，负边距把标题拉回与折叠按钮同一中线。 */}
      <SidebarHeader className='h-13 shrink-0 justify-center px-2 py-0 group-data-[variant=inset]:-mt-2 group-data-[variant=floating]:-mt-2'>
        <AppTitle />
      </SidebarHeader>
      <SidebarContent>
        {groups.map((group) => (
          <NavGroup key={group.title} {...group} />
        ))}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
