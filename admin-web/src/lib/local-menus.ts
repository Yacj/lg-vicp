/**
 * 前端自有菜单：后端 `menu-seed-tree.ts` 明确「不入库」的静态页面入口。
 *
 * 只允许收录**真实存在**的本地路由（当前只有静态首页 `/` 工作台）；
 * 不在这里补造后端菜单、权限码或页面，避免绕过菜单授权体系。
 *
 * 形态说明：用一个匿名目录包住本地项，`toNavGroups` 会把它渲染成一个
 * 无标题分组，工作台因此排在所有后端分组之前。
 */
import type { SidebarMenuItem } from '@/types/menu'

/** 工作台组件 key：登记在组件白名单里，保证侧栏项可点击 */
export const WORKBENCH_COMPONENT_KEY = 'local/workbench'

const WORKBENCH_ITEM: SidebarMenuItem = {
  children: [],
  componentKey: WORKBENCH_COMPONENT_KEY,
  icon: 'home',
  id: 'local-workbench',
  path: '/',
  target: { kind: 'internal', path: '/' },
  title: '工作台',
  type: 'MENU',
}

export const LOCAL_MENU_GROUP: SidebarMenuItem = {
  children: [WORKBENCH_ITEM],
  componentKey: null,
  icon: null,
  id: 'local-root',
  path: null,
  target: null,
  title: '',
  type: 'DIRECTORY',
}
