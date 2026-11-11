/** 组织树展示辅助（纯函数，与 React 无关） */
import type { SystemDepartmentTreeNode } from '@/types/system-org'

export interface DepartmentOption {
  id: string
  label: string
  depth: number
}

export interface DepartmentRow {
  node: SystemDepartmentTreeNode
  depth: number
  hasChildren: boolean
}

const INDENT = '\u3000'

/** 关键词命中：名称、编码、负责人（与旧版部门搜索口径一致） */
function matchKeyword(node: SystemDepartmentTreeNode, keyword: string): boolean {
  const target = keyword.trim().toLocaleLowerCase()
  if (!target) {
    return true
  }
  return [node.name, node.code, node.leader ?? ''].some((value) =>
    value.toLocaleLowerCase().includes(target)
  )
}

function cloneTree(
  nodes: readonly SystemDepartmentTreeNode[]
): SystemDepartmentTreeNode[] {
  return nodes.map((node) => ({
    ...node,
    children: cloneTree(node.children ?? []),
  }))
}

/**
 * 按关键词裁剪部门树：命中的节点保留整棵子树，
 * 未命中但子级命中的节点保留自身作为路径，其余剪掉。
 */
export function filterDepartmentTree(
  nodes: readonly SystemDepartmentTreeNode[],
  keyword: string
): SystemDepartmentTreeNode[] {
  if (!keyword.trim()) {
    return cloneTree(nodes)
  }
  return nodes.flatMap((node) => {
    if (matchKeyword(node, keyword)) {
      return [{ ...node, children: cloneTree(node.children ?? []) }]
    }
    const children = filterDepartmentTree(node.children ?? [], keyword)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

/** 深度优先拍平整棵树 */
export function flattenDepartmentTree(
  nodes: readonly SystemDepartmentTreeNode[]
): SystemDepartmentTreeNode[] {
  return nodes.flatMap((node) => [
    node,
    ...flattenDepartmentTree(node.children ?? []),
  ])
}

/**
 * 树转表格行：只展开 expandedIds 内的节点。
 * 搜索态由调用方把全部父节点放进 expandedIds，保证命中项可见。
 */
export function flattenVisibleDepartmentTree(
  nodes: readonly SystemDepartmentTreeNode[],
  expandedIds: ReadonlySet<string>,
  depth = 0
): DepartmentRow[] {
  return nodes.flatMap((node) => {
    const children = node.children ?? []
    const row: DepartmentRow = {
      depth,
      hasChildren: children.length > 0,
      node,
    }
    if (children.length === 0 || !expandedIds.has(node.id)) {
      return [row]
    }
    return [
      row,
      ...flattenVisibleDepartmentTree(children, expandedIds, depth + 1),
    ]
  })
}

export function findDepartmentTreeNode(
  nodes: readonly SystemDepartmentTreeNode[],
  id: string
): SystemDepartmentTreeNode | null {
  for (const node of nodes) {
    if (node.id === id) {
      return node
    }
    const found = findDepartmentTreeNode(node.children ?? [], id)
    if (found) {
      return found
    }
  }
  return null
}

/** 自身 + 全部后代：编辑上级部门时用于排除自身子树，避免成环 */
export function collectDepartmentSubtreeIds(
  node: SystemDepartmentTreeNode
): Set<string> {
  const ids = new Set<string>([node.id])
  for (const child of node.children ?? []) {
    for (const id of collectDepartmentSubtreeIds(child)) {
      ids.add(id)
    }
  }
  return ids
}

/** 树按层级拍平为选项，用全角空格表达层级；excludedIds 命中的节点连同子树一起剔除 */
export function flattenDepartmentOptions(
  nodes: readonly SystemDepartmentTreeNode[],
  depth = 0,
  excludedIds: ReadonlySet<string> = new Set()
): DepartmentOption[] {
  return nodes.flatMap((node) => {
    if (excludedIds.has(node.id)) {
      return []
    }
    return [
      {
        depth,
        id: node.id,
        label: `${INDENT.repeat(depth)}${node.name}`,
      },
      ...flattenDepartmentOptions(node.children ?? [], depth + 1, excludedIds),
    ]
  })
}

/** 全部父节点 id，用于「全部展开」与搜索结果展开 */
export function collectDepartmentParentIds(
  nodes: readonly SystemDepartmentTreeNode[]
): string[] {
  return flattenDepartmentTree(nodes)
    .filter((node) => (node.children ?? []).length > 0)
    .map((node) => node.id)
}

/** 空白字符串转 null：可选字段清空时把空串发成 null，避免后端存空字符串 */
export function toNullableText(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}
