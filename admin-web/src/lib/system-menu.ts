/**
 * 菜单管理纯函数：建树、过滤、展开、上级选项、表单规范化与提交前校验。
 *
 * 后端菜单表是平铺结构（`parentId` + `sortOrder`），页面按树展示；
 * 提交前先在前端做一次一致性校验，避免把「组件不在白名单」「外链不是 HTTP(S)」
 * 这类问题丢给后端。
 */
import type {
  SystemMenu,
  SystemMenuInput,
  SystemMenuTreeNode,
  SystemMenuType,
} from '@/types/system-org'
import { registeredComponentKeys } from '@/lib/component-registry'
import { normalizeComponentKey } from '@/lib/menu-projection'
import { canonicalizeMenuIcon } from '@/components/layout/menu-icons'

export interface MenuFormValues {
  /** '' 表示根节点 */
  parentId: string
  menuType: SystemMenuType
  name: string
  icon: string | null
  routePath: string
  component: string
  permissionCode: string
  sortOrder: string
  visible: boolean
  enabled: boolean
  isExternal: boolean
}

export interface MenuRow {
  node: SystemMenuTreeNode
  depth: number
  hasChildren: boolean
}

export interface MenuOption {
  id: string
  /** 兼容旧展示：「菜单类型 · 名称」 */
  label: string
  name: string
  menuType: SystemMenuType
  depth: number
  hasChildren: boolean
  /** 从根到自身的名称链，用于树形选择器展示 */
  path: string
}

export const menuTypeLabels: Record<SystemMenuType, string> = {
  BUTTON: '按钮',
  DIRECTORY: '目录',
  MENU: '菜单',
}

const KNOWN_COMPONENTS: ReadonlySet<string> = new Set(registeredComponentKeys)

export function menuComponentOptions(): readonly string[] {
  return registeredComponentKeys
}

function compareMenu(
  a: Pick<SystemMenu, 'sortOrder' | 'name' | 'id'>,
  b: Pick<SystemMenu, 'sortOrder' | 'name' | 'id'>
): number {
  return (
    a.sortOrder - b.sortOrder ||
    a.name.localeCompare(b.name, 'zh-Hans-CN') ||
    a.id.localeCompare(b.id)
  )
}

function findCycleIds(items: readonly SystemMenu[]): Set<string> {
  const byId = new Map(items.map((item) => [item.id, item]))
  const cycleIds = new Set<string>()

  for (const item of items) {
    const path: string[] = []
    const seen = new Set<string>()
    let current: SystemMenu | undefined = item
    while (current?.parentId) {
      if (seen.has(current.id)) {
        const start = path.indexOf(current.id)
        path.slice(Math.max(0, start)).forEach((id) => cycleIds.add(id))
        break
      }
      seen.add(current.id)
      path.push(current.id)
      current = byId.get(current.parentId)
      if (!current) {
        break
      }
    }
  }

  return cycleIds
}

export function flattenMenuTree(
  nodes: readonly SystemMenuTreeNode[]
): SystemMenuTreeNode[] {
  return nodes.flatMap((node) => [
    node,
    ...flattenMenuTree(node.children ?? []),
  ])
}

/** 平铺菜单 → 树；脏数据（孤儿父级、父子成环）也要能展示出来，不能静默丢节点 */
export function buildMenuTree(
  items: readonly SystemMenu[]
): SystemMenuTreeNode[] {
  const sorted = [...items].sort(compareMenu)
  const byId = new Map<string, SystemMenu>()
  for (const item of sorted) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item)
    }
  }

  const childrenByParent = new Map<string | null, SystemMenu[]>()
  for (const item of sorted) {
    const children = childrenByParent.get(item.parentId) ?? []
    children.push(item)
    childrenByParent.set(item.parentId, children)
  }

  const cycleIds = findCycleIds(sorted)
  const roots = sorted.filter(
    (item) =>
      item.parentId === null ||
      !byId.has(item.parentId) ||
      cycleIds.has(item.id)
  )
  const visited = new Set<string>()

  function attach(item: SystemMenu): SystemMenuTreeNode {
    visited.add(item.id)
    const children = (childrenByParent.get(item.id) ?? [])
      .filter((child) => !visited.has(child.id))
      .sort(compareMenu)
      .map(attach)
    return { ...item, children }
  }

  const result: SystemMenuTreeNode[] = []
  for (const item of roots.sort(compareMenu)) {
    if (!visited.has(item.id)) {
      result.push(attach(item))
    }
  }
  // 兜底：仍未被访问的节点（例如互相成环）单独挂成根，保证不丢
  for (const item of sorted) {
    if (!visited.has(item.id)) {
      result.push(attach(item))
    }
  }
  return result
}

export function filterMenuTree(
  nodes: readonly SystemMenuTreeNode[],
  keyword: string
): SystemMenuTreeNode[] {
  const target = keyword.trim().toLocaleLowerCase()
  if (!target) {
    return [...nodes]
  }
  return nodes.flatMap((node) => {
    const matched = [
      node.name,
      node.routePath,
      node.component,
      node.permissionCode,
    ].some((value) =>
      String(value ?? '')
        .toLocaleLowerCase()
        .includes(target)
    )
    if (matched) {
      return [node]
    }
    const children = filterMenuTree(node.children ?? [], keyword)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

export function flattenVisibleMenuTree(
  nodes: readonly SystemMenuTreeNode[],
  expandedIds: ReadonlySet<string>,
  depth = 0
): MenuRow[] {
  return nodes.flatMap((node) => {
    const children = node.children ?? []
    const row: MenuRow = { depth, hasChildren: children.length > 0, node }
    if (children.length === 0 || !expandedIds.has(node.id)) {
      return [row]
    }
    return [row, ...flattenVisibleMenuTree(children, expandedIds, depth + 1)]
  })
}

export function collectMenuParentIds(
  nodes: readonly SystemMenuTreeNode[]
): string[] {
  return flattenMenuTree(nodes)
    .filter((node) => (node.children ?? []).length > 0)
    .map((node) => node.id)
}

/** 自身 + 全部后代（按平铺列表算，脏数据也不会漏） */
export function collectMenuSubtreeIds(
  items: readonly SystemMenu[],
  id: string
): Set<string> {
  const childrenByParent = new Map<string | null, SystemMenu[]>()
  for (const item of items) {
    const children = childrenByParent.get(item.parentId) ?? []
    children.push(item)
    childrenByParent.set(item.parentId, children)
  }
  const ids = new Set<string>()
  const visit = (currentId: string): void => {
    if (ids.has(currentId)) {
      return
    }
    ids.add(currentId)
    childrenByParent.get(currentId)?.forEach((child) => visit(child.id))
  }
  visit(id)
  return ids
}

/** 上级选项：按钮不能当父级，编辑时排除自身子树 */
export function toMenuParentOptions(
  nodes: readonly SystemMenuTreeNode[],
  excludedIds: ReadonlySet<string> = new Set(),
  depth = 0,
  ancestors: readonly string[] = []
): MenuOption[] {
  return nodes.flatMap((node) => {
    if (excludedIds.has(node.id) || node.menuType === 'BUTTON') {
      return []
    }
    const path = [...ancestors, node.name]
    // 先递归子级：只有真正还能作为上级的子级存在时，才显示展开箭头
    const children = toMenuParentOptions(
      node.children ?? [],
      excludedIds,
      depth + 1,
      path
    )
    return [
      {
        depth,
        hasChildren: children.length > 0,
        id: node.id,
        label: `${menuTypeLabels[node.menuType]} · ${node.name}`,
        menuType: node.menuType,
        name: node.name,
        path: path.join(' / '),
      },
      ...children,
    ]
  })
}

export function emptyMenuForm(parentId = ''): MenuFormValues {
  return {
    component: '',
    enabled: true,
    icon: null,
    isExternal: false,
    menuType: 'MENU',
    name: '',
    parentId,
    permissionCode: '',
    routePath: '',
    sortOrder: '0',
    visible: true,
  }
}

export function toMenuForm(menu: SystemMenu): MenuFormValues {
  return {
    component: normalizeComponentKey(menu.component) ?? menu.component ?? '',
    enabled: menu.enabled,
    icon: menu.icon,
    isExternal: menu.isExternal,
    menuType: menu.menuType,
    name: menu.name,
    parentId: menu.parentId ?? '',
    permissionCode: menu.permissionCode ?? '',
    routePath: menu.routePath ?? '',
    sortOrder: String(menu.sortOrder),
    visible: menu.visible,
  }
}

export function isHttpUrl(value: string | null | undefined): boolean {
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

export function isInternalRoutePath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//')
}

function trimOrNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** 表单 → 提交契约：按菜单类型丢弃不该有的字段，避免把脏字段写到后端 */
export function toMenuInput(values: MenuFormValues): SystemMenuInput {
  const common = {
    enabled: values.enabled,
    name: values.name.trim(),
    parentId: values.parentId || null,
    permissionCode: trimOrNull(values.permissionCode),
    sortOrder: Number(values.sortOrder),
    visible: values.visible,
  }

  if (values.menuType === 'BUTTON') {
    return {
      ...common,
      component: null,
      icon: null,
      isExternal: false,
      menuType: 'BUTTON',
      routePath: null,
    }
  }

  if (values.menuType === 'DIRECTORY') {
    return {
      ...common,
      component: null,
      icon: values.icon,
      isExternal: false,
      menuType: 'DIRECTORY',
      routePath: trimOrNull(values.routePath),
    }
  }

  return {
    ...common,
    component: values.isExternal
      ? null
      : normalizeComponentKey(values.component),
    icon: values.icon,
    isExternal: values.isExternal,
    menuType: 'MENU',
    routePath: trimOrNull(values.routePath),
  }
}

/**
 * 提交前校验。返回中文错误信息数组，空数组表示可以提交。
 * 只校验被编辑的这条记录，不重复校验全表。
 */
export function validateMenuInput(
  values: MenuFormValues,
  items: readonly SystemMenu[],
  editingId: string | null
): string[] {
  const input = toMenuInput(values)
  const issues: string[] = []

  if (!input.name) {
    issues.push('请输入菜单名称')
  }
  if (!Number.isInteger(input.sortOrder)) {
    issues.push('排序值必须是整数')
  }
  if (
    input.permissionCode &&
    !/^[a-z0-9]+(?:[.:][a-z0-9][a-z0-9_-]*)*$/.test(input.permissionCode)
  ) {
    issues.push(
      '权限码只能使用小写字母、数字、下划线、短横线，并以冒号或点号分隔'
    )
  }

  if (input.menuType === 'BUTTON') {
    if (!input.parentId) {
      issues.push('按钮必须挂在目录或菜单下')
    }
    if (!input.permissionCode) {
      issues.push('按钮必须填写权限码')
    }
  }

  if (input.menuType === 'DIRECTORY') {
    if (input.routePath && !isInternalRoutePath(input.routePath)) {
      issues.push('目录路径必须为空或以 / 开头')
    }
  }

  if (input.menuType === 'MENU') {
    if (input.isExternal) {
      if (!isHttpUrl(input.routePath)) {
        issues.push('外链菜单必须使用有效的 HTTP(S) 地址')
      }
    } else {
      if (!input.routePath) {
        issues.push('内部菜单必须配置路由路径')
      } else if (!isInternalRoutePath(input.routePath)) {
        issues.push('内部菜单路径必须以 / 开头且不能是协议相对地址')
      }
      if (!input.component) {
        issues.push('内部菜单必须配置组件')
      } else if (!KNOWN_COMPONENTS.has(input.component)) {
        issues.push(`组件未进入本地白名单：${input.component}`)
      }
    }
  }

  if (input.routePath) {
    const duplicated = items.some(
      (item) => item.id !== editingId && item.routePath === input.routePath
    )
    if (duplicated) {
      issues.push(`路由路径已被其他菜单占用：${input.routePath}`)
    }
  }

  return issues
}

export function normalizeMenuIconValue(
  value: string | null | undefined
): string | null {
  return canonicalizeMenuIcon(value)
}
