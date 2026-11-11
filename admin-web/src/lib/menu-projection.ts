/**
 * 后端菜单投影：`getRouters` 的菜单树 → 路由记录 + 侧栏树 + 按钮权限码。
 *
 * 纯函数，不引用 React / TanStack Router。`componentKey` 只是本地白名单 key，
 * 由路由适配层显式解析；未进入白名单的菜单一律丢弃并记入 `issues`，绝不拼路径执行。
 *
 * 与旧 B 端实现的差异（已确认）：
 * - 不再使用前端隐藏前缀表与菜单标题覆盖表，隐藏与命名完全由后端 `visible` / `name` 决定；
 * - 不再把「系统管理」等目录强行置底，顺序完全按后端 `sortOrder`；
 * - 空目录（没有任何可导航后代）直接剪掉，避免侧栏出现点不开的分组。
 */
import type {
  BackendMenuNode,
  MenuProjection,
  MenuProjectionIssue,
  MenuProjectionIssueReason,
  MenuNavigationTarget,
  ProjectedRoute,
  SidebarMenuItem,
} from '@/types/menu'
import { LEGACY_PATH_REDIRECTS, type LegacyRedirect } from './menu-redirects'

const COMPONENT_FILE_SUFFIX = '.vue'
const COMPONENT_PATH_PREFIXES = [
  '@/views/',
  '@src/views/',
  'src/views/',
] as const

/**
 * 历史组件 key → 当前视图 key。
 * 后端 seed 里 `/ai` 仍下发 `ai/index`，实际页面是 AI 运营调试台。
 */
export const COMPONENT_KEY_ALIASES: Readonly<Record<string, string>> =
  Object.freeze({
    'ai/index': 'ai-ops/debug/index',
  })

export interface ProjectMenuOptions {
  /**
   * 本地组件白名单 key。传入时未命中的菜单会产生 UNKNOWN_COMPONENT 并被丢弃；
   * 未传入时不做白名单校验（阶段 1 页面尚未创建），但仍会规范化 key。
   */
  knownComponents?: ReadonlySet<string>
  /** 已由静态路由承载的路径，避免动态投影重复注册 */
  staticOwnedPaths?: ReadonlySet<string>
  /** 覆盖默认重定向表，主要供测试注入 */
  legacyRedirects?: Readonly<Record<string, LegacyRedirect>>
}

export function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) {
    return false
  }
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname)
    )
  } catch {
    return false
  }
}

export function isInternalRoutePath(
  value: string | null | undefined
): value is string {
  return Boolean(value && value.startsWith('/') && !value.startsWith('//'))
}

export function deriveMenuRouteName(menuId: string): string {
  return `Dynamic_${menuId.replace(/\W/g, '_')}`
}

/** 规范化后端下发的 component 值；返回 null 表示形态非法（协议、绝对路径、`..` 等） */
export function normalizeComponentKey(
  value: string | null | undefined
): string | null {
  const input = value?.trim().replace(/\\/g, '/') ?? ''
  if (
    !input ||
    input.includes('\u0000') ||
    /^[a-z][a-z\d+.-]*:\/\//i.test(input) ||
    input.startsWith('//')
  ) {
    return null
  }

  const prefix = COMPONENT_PATH_PREFIXES.find((item) => input.startsWith(item))
  const candidate = prefix ? input.slice(prefix.length) : input
  const segments = candidate.split('/')
  if (
    candidate.startsWith('/') ||
    candidate.endsWith('/') ||
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
  ) {
    return null
  }

  const key = candidate.endsWith(COMPONENT_FILE_SUFFIX)
    ? candidate.slice(0, -COMPONENT_FILE_SUFFIX.length)
    : candidate
  return COMPONENT_KEY_ALIASES[key] ?? key
}

function compareMenus(a: BackendMenuNode, b: BackendMenuNode): number {
  return (
    a.sortOrder - b.sortOrder ||
    a.name.localeCompare(b.name, 'zh-Hans-CN') ||
    a.id.localeCompare(b.id)
  )
}

function sortTree(nodes: readonly BackendMenuNode[]): BackendMenuNode[] {
  return [...nodes].sort(compareMenus).map((node) => ({
    ...node,
    children: sortTree(node.children),
  }))
}

function targetForInternalPath(path: string): MenuNavigationTarget {
  return { kind: 'internal', path }
}

function targetForExternalPath(href: string): MenuNavigationTarget {
  return { kind: 'external', href }
}

function createIssue(
  node: BackendMenuNode,
  reason: MenuProjectionIssueReason
): MenuProjectionIssue {
  return {
    component: node.component,
    menuId: node.id,
    menuName: node.name,
    reason,
  }
}

/** 隐藏菜单配置异常时静默跳过：不污染 issues，等前端补齐后随菜单数据自动生效 */
function reportIssue(
  node: BackendMenuNode,
  issues: MenuProjectionIssue[],
  reason: MenuProjectionIssueReason
): void {
  if (node.visible) {
    issues.push(createIssue(node, reason))
  }
}

interface ProjectContext {
  buttonPermissions: Set<string>
  issues: MenuProjectionIssue[]
  legacyRedirects: Readonly<Record<string, LegacyRedirect>>
  knownComponents?: ReadonlySet<string>
  routeNames: Map<string, string>
  routePaths: Map<string, string>
  routes: ProjectedRoute[]
  staticOwnedPaths: ReadonlySet<string>
}

function projectNode(
  node: BackendMenuNode,
  context: ProjectContext
): SidebarMenuItem | null {
  if (node.menuType === 'BUTTON') {
    if (node.permissionCode) {
      context.buttonPermissions.add(node.permissionCode)
    }
    return null
  }

  // 子节点先递归：隐藏子菜单仍注册路由（待办 / 详情 / 旧链接直达），只是不进侧栏
  const children = node.children
    .map((child) => projectNode(child, context))
    .filter((child): child is SidebarMenuItem => child !== null)

  if (node.menuType === 'DIRECTORY') {
    if (!node.visible) {
      return null
    }
    if (
      node.isExternal ||
      (node.routePath && !isInternalRoutePath(node.routePath))
    ) {
      reportIssue(node, context.issues, 'INVALID_PATH')
      return children.length > 0
        ? {
            children,
            componentKey: null,
            icon: node.icon,
            id: node.id,
            path: null,
            target: null,
            title: node.name,
            type: 'DIRECTORY',
          }
        : null
    }
    // 空目录不占侧栏：点不开的分组只会干扰导航
    if (children.length === 0) {
      return null
    }
    return {
      children,
      componentKey: null,
      icon: node.icon,
      id: node.id,
      path: node.routePath,
      target: null,
      title: node.name,
      type: 'DIRECTORY',
    }
  }

  if (node.isExternal) {
    if (!isHttpUrl(node.routePath)) {
      reportIssue(node, context.issues, 'INVALID_EXTERNAL_URL')
      return null
    }
    return {
      children,
      componentKey: null,
      icon: node.icon,
      id: node.id,
      path: null,
      target: targetForExternalPath(node.routePath),
      title: node.name,
      type: 'MENU',
    }
  }

  if (!isInternalRoutePath(node.routePath)) {
    reportIssue(
      node,
      context.issues,
      node.routePath ? 'INVALID_PATH' : 'MISSING_PATH'
    )
    return null
  }
  const routePath = node.routePath

  // 旧链接兼容：注册重定向路由，侧栏直接指向新入口
  const redirect = context.legacyRedirects[routePath]
  if (redirect) {
    const owner = context.routePaths.get(routePath)
    if (owner) {
      reportIssue(node, context.issues, 'DUPLICATE_PATH')
      return null
    }
    context.routePaths.set(routePath, node.id)
    if (!context.staticOwnedPaths.has(routePath)) {
      context.routes.push({
        componentKey: null,
        meta: { hidden: !node.visible, permissions: [], title: node.name },
        name: deriveMenuRouteName(node.id),
        path: routePath,
        redirectSearch: redirect.search ?? null,
        redirectTo: redirect.to,
      })
    }
    if (!node.visible) {
      return null
    }
    return {
      children,
      componentKey: null,
      icon: node.icon,
      id: node.id,
      path: redirect.to,
      target: targetForInternalPath(redirect.to),
      title: node.name,
      type: 'MENU',
    }
  }

  if (!node.component) {
    reportIssue(node, context.issues, 'MISSING_COMPONENT')
    return null
  }

  const componentKey = normalizeComponentKey(node.component)
  if (!componentKey) {
    reportIssue(node, context.issues, 'UNKNOWN_COMPONENT')
    return null
  }
  if (context.knownComponents && !context.knownComponents.has(componentKey)) {
    reportIssue(node, context.issues, 'UNKNOWN_COMPONENT')
    return null
  }

  // 静态路由已承载同路径页面：复用静态路由，不重复注册
  if (context.staticOwnedPaths.has(routePath)) {
    if (!node.visible) {
      return null
    }
    return {
      children,
      componentKey,
      icon: node.icon,
      id: node.id,
      path: routePath,
      target: targetForInternalPath(routePath),
      title: node.name,
      type: 'MENU',
    }
  }

  const pathOwner = context.routePaths.get(routePath)
  if (pathOwner) {
    reportIssue(node, context.issues, 'DUPLICATE_PATH')
    return null
  }

  const routeName = deriveMenuRouteName(node.id)
  const nameOwner = context.routeNames.get(routeName)
  if (nameOwner) {
    reportIssue(node, context.issues, 'DUPLICATE_ROUTE_NAME')
    return null
  }

  context.routePaths.set(routePath, node.id)
  context.routeNames.set(routeName, node.id)
  context.routes.push({
    componentKey,
    meta: {
      hidden: !node.visible,
      permissions: node.permissionCode ? [node.permissionCode] : [],
      title: node.name,
    },
    name: routeName,
    path: routePath,
    redirectSearch: null,
    redirectTo: null,
  })

  if (!node.visible) {
    return null
  }

  return {
    children,
    componentKey,
    icon: node.icon,
    id: node.id,
    path: routePath,
    target: targetForInternalPath(routePath),
    title: node.name,
    type: 'MENU',
  }
}

export function projectMenuTree(
  nodes: readonly BackendMenuNode[],
  options: ProjectMenuOptions = {}
): MenuProjection {
  const context: ProjectContext = {
    buttonPermissions: new Set<string>(),
    issues: [],
    knownComponents: options.knownComponents,
    legacyRedirects: options.legacyRedirects ?? LEGACY_PATH_REDIRECTS,
    routeNames: new Map<string, string>(),
    routePaths: new Map<string, string>(),
    routes: [],
    staticOwnedPaths: options.staticOwnedPaths ?? new Set<string>(),
  }

  const sidebarMenus = sortTree(nodes)
    .map((node) => projectNode(node, context))
    .filter((node): node is SidebarMenuItem => node !== null)

  return {
    buttonPermissions: [...context.buttonPermissions],
    issues: context.issues,
    routes: context.routes,
    sidebarMenus,
  }
}

export function flattenMenuItems(
  menus: readonly SidebarMenuItem[]
): SidebarMenuItem[] {
  return menus.flatMap((item) => [item, ...flattenMenuItems(item.children)])
}

export function firstNavigableTarget(
  item: SidebarMenuItem
): MenuNavigationTarget | null {
  if (item.target) {
    return item.target
  }
  for (const child of item.children) {
    const childTarget = firstNavigableTarget(child)
    if (childTarget) {
      return childTarget
    }
  }
  return null
}

export function firstNavigablePath(item: SidebarMenuItem): string | null {
  const target = firstNavigableTarget(item)
  return target?.kind === 'internal' ? target.path : null
}

/** 仅保留可点击的菜单叶子，用于多标签页与快捷入口 */
export function flattenNavigableMenus(
  menus: readonly SidebarMenuItem[]
): SidebarMenuItem[] {
  return menus.flatMap((item) => [
    ...(item.type === 'MENU' && firstNavigableTarget(item) ? [item] : []),
    ...flattenNavigableMenus(item.children),
  ])
}

/** 精确匹配优先于前缀；更长的路径优先于更短的前缀，避免 /reports 抢走 /reports/center */
function selfPathScore(itemPath: string | null, pathname: string): number {
  if (!itemPath) {
    return -1
  }
  if (pathname === itemPath) {
    return itemPath.length * 2 + 1
  }
  if (pathname.startsWith(`${itemPath}/`)) {
    return itemPath.length * 2
  }
  return -1
}

/** 路径所属的顶层菜单（侧栏高亮 / 二级导航数据源） */
export function findMenuGroup(
  menus: readonly SidebarMenuItem[],
  pathname: string
): SidebarMenuItem | null {
  let best: SidebarMenuItem | null = null
  let bestScore = -1
  for (const menu of menus) {
    let score = -1
    for (const item of flattenMenuItems([menu])) {
      const itemPath =
        item.target?.kind === 'internal' ? item.target.path : item.path
      score = Math.max(score, selfPathScore(itemPath, pathname))
    }
    if (score > bestScore) {
      bestScore = score
      best = menu
    }
  }
  return bestScore >= 0 ? best : null
}

/**
 * 从根到叶的菜单链（面包屑）。未命中返回空数组。
 * 注意按菜单树渲染，不按路径前缀推导：`/thermal/standard-limits` 挂在知识中心下，
 * 若按路径推导会错误地归到产品中心。
 */
export function findMenuPath(
  menus: readonly SidebarMenuItem[],
  pathname: string
): SidebarMenuItem[] {
  let bestChain: SidebarMenuItem[] = []
  let bestScore = -1

  for (const menu of menus) {
    const childChain = findMenuPath(menu.children, pathname)
    if (childChain.length > 0) {
      const score = selfPathScore(
        childChain[childChain.length - 1]?.path ?? null,
        pathname
      )
      if (score > bestScore) {
        bestScore = score
        bestChain = [menu, ...childChain]
      }
      continue
    }
    const score = selfPathScore(menu.path, pathname)
    if (score > bestScore) {
      bestScore = score
      bestChain = [menu]
    }
  }

  return bestChain
}
