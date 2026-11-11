import { describe, expect, it } from 'vitest'
import type { BackendMenuNode } from '@/types/menu'
import { resolveBreadcrumbs } from './breadcrumb'

function node(
  id: string,
  name: string,
  routePath: string | null,
  extra: Partial<BackendMenuNode> = {}
): BackendMenuNode {
  return {
    children: [],
    component: null,
    icon: null,
    id,
    isExternal: false,
    menuType: 'MENU',
    name,
    parentId: null,
    permissionCode: null,
    routePath,
    sortOrder: 10,
    visible: true,
    ...extra,
  }
}

function directory(
  id: string,
  name: string,
  routePath: string | null,
  children: BackendMenuNode[],
  extra: Partial<BackendMenuNode> = {}
): BackendMenuNode {
  return node(id, name, routePath, { children, menuType: 'DIRECTORY', ...extra })
}

const menus: BackendMenuNode[] = [
  node('project', '项目管理', '/project'),
  directory('products', '产品中心', '/products', [
    node('products-manage', '产品管理', '/products/manage'),
    directory('products-catalog', '产品参数', '/products/catalog', [
      node('products-series', '产品系列', '/products/series'),
    ], { visible: false }),
  ]),
  directory('knowledge', '知识中心', '/knowledge', [
    node('knowledge-documents', '知识资料', '/knowledge/documents'),
  ]),
  directory('reports', '报告管理', '/reports', [
    node('reports-center', '报告列表', '/reports/center'),
    node('reports-templates', '报告模板', '/reports/templates', {
      visible: false,
    }),
  ]),
]

function titles(pathname: string, tail?: string): string[] {
  return resolveBreadcrumbs({ menus, pathname, tail }).map((item) => item.title)
}

describe('resolveBreadcrumbs', () => {
  it('builds the chain from the backend menu tree for a menu page', () => {
    const crumbs = resolveBreadcrumbs({ menus, pathname: '/products/manage' })
    expect(crumbs.map((item) => item.title)).toEqual([
      '首页',
      '产品中心',
      '产品管理',
    ])
    expect(crumbs[0]?.href).toBe('/')
    // 目录不可点，末级是当前页
    expect(crumbs[1]?.href).toBeUndefined()
    expect(crumbs[2]?.href).toBeUndefined()
  })

  it('keeps hidden menu pages in the chain', () => {
    expect(titles('/products/series')).toEqual([
      '首页',
      '产品中心',
      '产品参数',
      '产品系列',
    ])
    expect(titles('/reports/templates')).toEqual([
      '首页',
      '报告管理',
      '报告模板',
    ])
  })

  it('binds a detail page to the parent declared in the static table', () => {
    const crumbs = resolveBreadcrumbs({ menus, pathname: '/reports/r-1' })
    expect(crumbs.map((item) => item.title)).toEqual([
      '首页',
      '报告管理',
      '报告列表',
      '报告详情',
    ])
    // 父级列表可回跳，当前页不可点
    expect(crumbs[2]?.href).toBe('/reports/center')
    expect(crumbs[3]?.href).toBeUndefined()
  })

  it('lets the page override the tail with the entity name', () => {
    expect(titles('/project/p-9', '三号楼节能改造')).toEqual([
      '首页',
      '项目管理',
      '三号楼节能改造',
    ])
  })

  it('falls back to the menu prefix when the detail path carries no registry entry', () => {
    expect(titles('/knowledge/documents/d-1')).toEqual([
      '首页',
      '知识中心',
      '知识资料',
      '文档详情',
    ])
  })

  it('covers pages that never enter the backend menu', () => {
    expect(titles('/profile')).toEqual(['首页', '个人中心'])
    expect(titles('/settings')).toEqual(['首页', '账号设置'])
    expect(titles('/settings/account')).toEqual(['首页', '账号设置', '账号安全'])
    expect(titles('/knowledge/aliases')).toEqual([
      '首页',
      '知识中心',
      '别名词典',
    ])
  })

  it('reuses the parent chain for alias deep links instead of duplicating it', () => {
    expect(titles('/reports/list')).toEqual(['首页', '报告管理', '报告列表'])
  })

  it('renders nothing for the home page, hidden entries and unknown paths', () => {
    expect(titles('/')).toEqual([])
    expect(titles('/errors/forbidden')).toEqual([])
    expect(titles('/not-registered-anywhere')).toEqual([])
  })

  it('normalizes trailing slashes and query strings', () => {
    expect(titles('/products/manage/?tab=1')).toEqual([
      '首页',
      '产品中心',
      '产品管理',
    ])
  })
})
