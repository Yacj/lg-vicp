/**
 * 面包屑解析。纯函数，不引用 React / Router，便于单测。
 *
 * 数据源是后端原始菜单树（`menuStore.routers`），不是侧栏投影结果：
 * 投影会剪掉隐藏菜单（详情页、审核队列、隐藏目录），用投影结果会出现「页面在、
 * 面包屑没了」的情况。原始树保留 `visible=false` 的节点，层级也更完整。
 *
 * 解析顺序：
 * 1. 菜单树精确命中 → 整链（末级为当前页，不可点）；
 * 2. 命中静态表且有 `parent` → 先解析父级链，再接当前页；
 * 3. 只在菜单树前缀命中（详情页挂在某页下）→ 菜单链 + 当前页；
 * 4. 只命中静态表 → 当前页；
 * 5. 都没有 → 空数组，页面不渲染面包屑，绝不猜标题。
 */
import type { BackendMenuNode } from '@/types/menu'
import { isInternalRoutePath } from './menu-projection'
import { normalizePathname } from './route-resolution'

export interface BreadcrumbNode {
  title: string
  /** 缺省表示当前页或不可跳转的层级（如目录） */
  href?: string
}

interface StaticBreadcrumb {
  /** `$参数` 按单段通配，其余段必须字面相等 */
  pattern: string
  /** 缺省表示「与父级同一页」，直接复用父级链（旧深链接） */
  title?: string
  /** 父级路径：可指向菜单页，也可指向另一个静态表条目 */
  parent?: string
  /** 命中即不渲染（错误页等） */
  hidden?: boolean
}

const HOME_TITLE = '首页'
const MAX_PARENT_DEPTH = 4

/**
 * 未进入（或不在当前账号）菜单树的静态页。
 * 详情页必须在这里声明 `parent`，否则会靠路径前缀猜父级。
 */
export const STATIC_BREADCRUMBS: readonly StaticBreadcrumb[] = Object.freeze([
  // 详情页：绑定上一级列表
  { pattern: '/project/$id', title: '项目详情', parent: '/project' },
  { pattern: '/reports/$id', title: '报告详情', parent: '/reports/center' },
  {
    pattern: '/knowledge/documents/$id',
    title: '文档详情',
    parent: '/knowledge/documents',
  },
  {
    pattern: '/knowledge/public-library/$id',
    title: '公开知识阅读',
    parent: '/knowledge/public-library',
  },
  {
    pattern: '/ai-ops/conversations/$id',
    title: '会话运营详情',
    parent: '/ai-ops/conversations',
  },
  {
    pattern: '/ai-config/runs/$id',
    title: '运行详情',
    parent: '/ai-config/runs',
  },
  {
    pattern: '/system/dept/$id/members',
    title: '部门成员',
    parent: '/system/dept',
  },
  {
    pattern: '/system/dict/$id/items',
    title: '字典项',
    parent: '/system/dict',
  },

  // 不进后端菜单的静态页
  { pattern: '/profile', title: '个人中心' },
  { pattern: '/settings', title: '账号设置' },
  { pattern: '/settings/account', title: '账号安全', parent: '/settings' },
  { pattern: '/knowledge/aliases', title: '别名词典', parent: '/knowledge' },
  {
    pattern: '/knowledge/search-logs',
    title: '检索日志',
    parent: '/knowledge',
  },
  // 旧深链接，内容与「报告列表」同一页
  { pattern: '/reports/list', parent: '/reports/center' },
  { pattern: '/help-center', title: '帮助中心' },
  { pattern: '/errors/$error', hidden: true },
])

function segments(value: string): string[] {
  return normalizePathname(value).split('/').filter(Boolean)
}

function matchStaticEntry(pathname: string): StaticBreadcrumb | null {
  const target = segments(pathname)
  let best: StaticBreadcrumb | null = null
  let bestScore = -1
  for (const entry of STATIC_BREADCRUMBS) {
    const pattern = segments(entry.pattern)
    if (pattern.length !== target.length) {
      continue
    }
    let literal = 0
    let matched = true
    for (let index = 0; index < pattern.length; index += 1) {
      const part = pattern[index] ?? ''
      if (part.startsWith('$')) {
        continue
      }
      if (part !== target[index]) {
        matched = false
        break
      }
      literal += 1
    }
    if (!matched) {
      continue
    }
    if (literal > bestScore) {
      bestScore = literal
      best = entry
    }
  }
  return best
}

/** 精确优先、其次前缀；更长的路径优先，避免 `/reports` 抢走 `/reports/center` */
function pathScore(itemPath: string | null, target: string): number {
  if (!itemPath) {
    return -1
  }
  if (itemPath === target) {
    return itemPath.length * 2 + 1
  }
  if (target.startsWith(`${itemPath}/`)) {
    return itemPath.length * 2
  }
  return -1
}

function menuPath(node: BackendMenuNode): string | null {
  const path = node.routePath
  return isInternalRoutePath(path) ? normalizePathname(path) : null
}

function findMenuChain(
  nodes: readonly BackendMenuNode[],
  target: string
): BackendMenuNode[] {
  let best: BackendMenuNode[] = []
  let bestScore = -1

  for (const node of nodes) {
    if (node.menuType === 'BUTTON' || node.isExternal) {
      continue
    }
    const selfPath = menuPath(node)
    const childChain = findMenuChain(node.children, target)
    if (childChain.length > 0) {
      const leaf = childChain[childChain.length - 1]
      const score = pathScore(leaf ? menuPath(leaf) : null, target)
      if (score > bestScore) {
        bestScore = score
        best = [node, ...childChain]
      }
      continue
    }
    const score = pathScore(selfPath, target)
    if (score > bestScore) {
      bestScore = score
      best = selfPath ? [node] : []
    }
  }

  return best
}

/** 目录不可点（很多目录没有对应页面），只有菜单叶子给链接 */
function chainToNodes(chain: readonly BackendMenuNode[]): BreadcrumbNode[] {
  return chain.map((node) => {
    const path = menuPath(node)
    return node.menuType === 'MENU' && path
      ? { href: path, title: node.name }
      : { title: node.name }
  })
}

function resolveTrail(
  target: string,
  menus: readonly BackendMenuNode[],
  tail: string | null | undefined,
  depth: number
): BreadcrumbNode[] {
  if (target === '/') {
    return []
  }

  const entry = matchStaticEntry(target)
  if (entry?.hidden) {
    return []
  }

  const chainNodes = chainToNodes(findMenuChain(menus, target))
  const lastHref = chainNodes[chainNodes.length - 1]?.href
  const exact = lastHref !== undefined && normalizePathname(lastHref) === target
  if (exact) {
    return chainNodes
  }

  if (entry?.parent && depth < MAX_PARENT_DEPTH) {
    const parents = resolveTrail(
      normalizePathname(entry.parent),
      menus,
      null,
      depth + 1
    )
    const title = tail?.trim() || entry.title
    // 别名页：没有自己的标题就整条复用父级链，避免「报告列表 / 报告列表」
    return title && parents.length > 0
      ? [...parents, { title }]
      : parents
  }

  const title = tail?.trim() || entry?.title
  if (title) {
    return [...chainNodes, { title }]
  }
  return chainNodes
}

export interface ResolveBreadcrumbsOptions {
  pathname: string
  /** 后端原始菜单树（`menuStore.routers`） */
  menus: readonly BackendMenuNode[]
  /** 末级名称覆盖：详情页传实体名（项目名、报告标题等） */
  tail?: string | null
}

export function resolveBreadcrumbs({
  pathname,
  menus,
  tail,
}: ResolveBreadcrumbsOptions): BreadcrumbNode[] {
  const trail = resolveTrail(normalizePathname(pathname), menus, tail, 0)
  if (trail.length === 0) {
    return []
  }
  const nodes =
    trail[0]?.href === '/'
      ? trail
      : [{ href: '/', title: HOME_TITLE }, ...trail]
  return nodes.map((node, index) =>
    index === nodes.length - 1 ? { title: node.title } : node
  )
}
