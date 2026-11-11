/**
 * 角色权限树。
 *
 * 结构来自两处：后端菜单树（分组与页面访问码）+ 权限资源表（码 → id 与可读名称）。
 * 与旧版语义一致：
 * - 分组节点用 `menu:<id>`，只用于展开，不可提交；
 * - 叶子节点用 `code:<code>`，提交时收集其中的权限码；
 * - 菜单自身的 permissionCode 渲染为「页面访问」叶子；
 * - 未能挂到任何菜单上的资源进「其他权限」分组，避免出现权限黑洞。
 */
import type { BackendMenuNode } from '@/types/menu'
import type { SystemPermissionResource } from '@/types/system-org'

export interface PermissionNode {
  key: string
  label: string
  description?: string
  /** 叶子节点的权限码；分组节点为空 */
  code?: string
  disabled?: boolean
  children?: PermissionNode[]
}

const MENU_PREFIX = 'menu:'
const CODE_PREFIX = 'code:'
const UNMOUNTED_GROUP = 'other'

function labelMap(
  resources: readonly SystemPermissionResource[]
): Map<string, string> {
  return new Map(resources.map((item) => [item.code, item.name]))
}

function mapMenuNode(
  node: BackendMenuNode,
  mounted: Set<string>,
  rendered: Set<string>,
  labels: ReadonlyMap<string, string>
): PermissionNode[] {
  if (node.menuType === 'BUTTON') {
    if (!node.permissionCode || rendered.has(node.permissionCode)) {
      return []
    }
    mounted.add(node.permissionCode)
    rendered.add(node.permissionCode)
    return [
      {
        code: node.permissionCode,
        description: `按钮：${node.name}`,
        key: `${CODE_PREFIX}${node.permissionCode}`,
        label: labels.get(node.permissionCode) ?? node.name,
      },
    ]
  }

  const children: PermissionNode[] = []

  // 目录/菜单自身的权限码即页面访问权限
  if (node.permissionCode) {
    mounted.add(node.permissionCode)
    if (!rendered.has(node.permissionCode)) {
      rendered.add(node.permissionCode)
      children.push({
        code: node.permissionCode,
        description: '页面访问',
        key: `${CODE_PREFIX}${node.permissionCode}`,
        label: labels.get(node.permissionCode) ?? '页面访问',
      })
    }
  }

  for (const child of node.children) {
    children.push(...mapMenuNode(child, mounted, rendered, labels))
  }

  if (children.length === 0) {
    return []
  }

  return [
    {
      children,
      key: `${MENU_PREFIX}${node.id}`,
      label: node.name,
    },
  ]
}

export function buildPermissionTree(
  routers: readonly BackendMenuNode[],
  resources: readonly SystemPermissionResource[]
): PermissionNode[] {
  const mountedCodes = new Set<string>()
  const renderedCodes = new Set<string>()
  const labels = labelMap(resources)

  const tree = routers.flatMap((node) =>
    mapMenuNode(node, mountedCodes, renderedCodes, labels)
  )

  const unmounted = resources.filter(
    (resource) => !mountedCodes.has(resource.code)
  )
  if (unmounted.length === 0) {
    return tree
  }

  return [
    ...tree,
    {
      children: unmounted.map((resource) => ({
        code: resource.code,
        description: resource.description ?? undefined,
        key: `${CODE_PREFIX}${resource.code}`,
        label: resource.name,
      })),
      key: UNMOUNTED_GROUP,
      label: '其他权限',
    },
  ]
}

/** 树中全部叶子权限码 */
export function collectPermissionCodes(
  nodes: readonly PermissionNode[]
): string[] {
  return nodes.flatMap((node) =>
    node.children
      ? collectPermissionCodes(node.children)
      : node.code
        ? [node.code]
        : []
  )
}

/** 指定分组下的叶子权限码；传入叶子自身返回自身 */
export function collectNodeCodes(node: PermissionNode): string[] {
  return node.children
    ? collectPermissionCodes(node.children)
    : node.code
      ? [node.code]
      : []
}

export function mapCodesToIds(
  codes: Iterable<string>,
  resources: readonly SystemPermissionResource[]
): string[] {
  const byCode = new Map(resources.map((item) => [item.code, item.id]))
  return Array.from(codes)
    .map((code) => byCode.get(code))
    .filter((id): id is string => Boolean(id))
}

export function mapIdsToCodes(
  ids: readonly string[],
  resources: readonly SystemPermissionResource[]
): string[] {
  const byId = new Map(resources.map((item) => [item.id, item.code]))
  return ids
    .map((id) => byId.get(id))
    .filter((code): code is string => Boolean(code))
}
