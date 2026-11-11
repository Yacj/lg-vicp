/**
 * 后端菜单协议类型。
 *
 * 字段来源：`backend/src/db/menu-seed-tree.ts` 与 `/api/v1/auth/b/getRouters` 返回结构。
 * 这里只描述网络契约，不含任何框架或组件引用，便于纯函数测试。
 */

export type BackendMenuType = 'BUTTON' | 'DIRECTORY' | 'MENU'

export interface BackendMenuNode {
  id: string
  parentId: string | null
  menuType: BackendMenuType
  name: string
  routePath: string | null
  component: string | null
  icon: string | null
  sortOrder: number
  isExternal: boolean
  visible: boolean
  permissionCode: string | null
  children: BackendMenuNode[]
}

/** `getRouters` 的响应体：菜单树 + 后端下发的按钮权限码 */
export interface RouterMenuResult {
  routers: BackendMenuNode[]
  permissions: string[]
}

export type MenuNavigationTarget =
  { kind: 'internal'; path: string } | { kind: 'external'; href: string }

/** 侧栏投影结果：目录无 target，菜单叶子有 target */
export interface SidebarMenuItem {
  id: string
  title: string
  path: string | null
  target: MenuNavigationTarget | null
  icon: string | null
  type: Exclude<BackendMenuType, 'BUTTON'>
  /** 页面组件 key；目录、外链、纯重定向为 null。用于判断页面是否已迁移 */
  componentKey: string | null
  children: SidebarMenuItem[]
}

export type MenuProjectionIssueReason =
  | 'DUPLICATE_PATH'
  | 'DUPLICATE_ROUTE_NAME'
  | 'INVALID_EXTERNAL_URL'
  | 'INVALID_PATH'
  | 'MISSING_COMPONENT'
  | 'MISSING_PATH'
  | 'UNKNOWN_COMPONENT'

export interface MenuProjectionIssue {
  menuId: string
  menuName: string
  component: string | null
  reason: MenuProjectionIssueReason
}

/**
 * 投影出的路由记录。`componentKey` 是本地白名单 key，不是可执行路径；
 * 由路由适配层用显式 map 解析为 React 组件，未命中的 key 直接丢弃。
 */
export interface ProjectedRoute {
  path: string
  name: string
  componentKey: string | null
  redirectTo: string | null
  redirectSearch: Record<string, string> | null
  meta: {
    title: string
    permissions: string[]
    hidden: boolean
  }
}

export interface MenuProjection {
  buttonPermissions: string[]
  issues: MenuProjectionIssue[]
  routes: ProjectedRoute[]
  sidebarMenus: SidebarMenuItem[]
}
