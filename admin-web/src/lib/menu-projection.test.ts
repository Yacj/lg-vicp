import type { BackendMenuNode, BackendMenuType } from '@/types/menu'
import { describe, expect, it } from 'vitest'
import {
  deriveMenuRouteName,
  findMenuGroup,
  findMenuPath,
  firstNavigablePath,
  flattenNavigableMenus,
  isHttpUrl,
  isInternalRoutePath,
  normalizeComponentKey,
  projectMenuTree,
} from './menu-projection'

interface MenuOverrides {
  children?: BackendMenuNode[]
  component?: string | null
  icon?: string | null
  id?: string
  isExternal?: boolean
  menuType?: BackendMenuType
  name?: string
  permissionCode?: string | null
  routePath?: string | null
  sortOrder?: number
  visible?: boolean
}

let sequence = 0

function menu(overrides: MenuOverrides = {}): BackendMenuNode {
  sequence += 1
  const routePath =
    overrides.routePath === undefined
      ? `/demo-${sequence}`
      : overrides.routePath
  return {
    children: overrides.children ?? [],
    component:
      overrides.component === undefined ? 'demo/index' : overrides.component,
    icon: overrides.icon ?? null,
    id: overrides.id ?? `menu-${sequence}`,
    isExternal: overrides.isExternal ?? false,
    menuType: overrides.menuType ?? 'MENU',
    name: overrides.name ?? `菜单 ${sequence}`,
    parentId: null,
    permissionCode: overrides.permissionCode ?? null,
    routePath,
    sortOrder: overrides.sortOrder ?? 10,
    visible: overrides.visible ?? true,
  }
}

function directory(overrides: MenuOverrides = {}): BackendMenuNode {
  return menu({ menuType: 'DIRECTORY', component: null, ...overrides })
}

describe('normalizeComponentKey', () => {
  it('strips view path prefixes and the .vue suffix', () => {
    expect(normalizeComponentKey('system/user/index')).toBe('system/user/index')
    expect(normalizeComponentKey('@/views/system/user/index.vue')).toBe(
      'system/user/index'
    )
    expect(normalizeComponentKey('src/views/system/user/index')).toBe(
      'system/user/index'
    )
    expect(normalizeComponentKey(' @/views/products/manage/index.vue ')).toBe(
      'products/manage/index'
    )
  })

  it('maps legacy keys through the alias table', () => {
    expect(normalizeComponentKey('ai/index')).toBe('ai-ops/debug/index')
  })

  it('rejects executable or escaping values', () => {
    expect(normalizeComponentKey('https://evil.example/app.js')).toBeNull()
    expect(normalizeComponentKey('//evil.example/app.js')).toBeNull()
    expect(normalizeComponentKey('/absolute/index')).toBeNull()
    expect(normalizeComponentKey('../outside/index')).toBeNull()
    expect(normalizeComponentKey('a//b')).toBeNull()
    expect(normalizeComponentKey('')).toBeNull()
    expect(normalizeComponentKey(null)).toBeNull()
  })
})

describe('path guards', () => {
  it('accepts only absolute single-slash internal paths', () => {
    expect(isInternalRoutePath('/system/user')).toBe(true)
    expect(isInternalRoutePath('//cdn.example/x')).toBe(false)
    expect(isInternalRoutePath('system/user')).toBe(false)
    expect(isInternalRoutePath(null)).toBe(false)
  })

  it('accepts only absolute http(s) urls', () => {
    expect(isHttpUrl('https://example.com/a')).toBe(true)
    expect(isHttpUrl('http://example.com')).toBe(true)
    expect(isHttpUrl('/relative')).toBe(false)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl(null)).toBe(false)
  })

  it('derives a stable, sanitized route name from the menu id', () => {
    expect(deriveMenuRouteName('12345')).toBe('Dynamic_12345')
    expect(deriveMenuRouteName('a-b.c')).toBe('Dynamic_a_b_c')
  })
})

describe('projectMenuTree', () => {
  it('collects button permissions without projecting them as routes or sidebar items', () => {
    const result = projectMenuTree([
      menu({
        component: 'system/user/index',
        name: '用户管理',
        permissionCode: 'system:user:list',
        routePath: '/system/user',
        children: [
          menu({
            component: null,
            menuType: 'BUTTON',
            name: '用户新增',
            permissionCode: 'system:user:add',
            routePath: '/system/user/add',
          }),
          menu({
            component: null,
            menuType: 'BUTTON',
            name: '用户删除',
            permissionCode: 'system:user:remove',
            routePath: '/system/user/remove',
          }),
        ],
      }),
    ])

    expect([...result.buttonPermissions].sort()).toEqual([
      'system:user:add',
      'system:user:remove',
    ])
    expect(result.routes).toHaveLength(1)
    expect(result.routes[0]?.path).toBe('/system/user')
    expect(result.sidebarMenus).toHaveLength(1)
    expect(result.sidebarMenus[0]?.children).toHaveLength(0)
    expect(result.issues).toHaveLength(0)
  })

  it('registers hidden menus as routes but keeps them out of the sidebar', () => {
    const result = projectMenuTree([
      directory({
        children: [
          menu({
            component: 'reports/templates/index',
            routePath: '/reports/templates',
            visible: false,
          }),
          menu({
            component: 'reports/center/index',
            routePath: '/reports/center',
          }),
        ],
        name: '报告管理',
        routePath: '/reports',
      }),
    ])

    expect(result.routes.map((route) => route.path).sort()).toEqual([
      '/reports/center',
      '/reports/templates',
    ])
    expect(
      result.routes.find((route) => route.path === '/reports/templates')?.meta
        .hidden
    ).toBe(true)
    expect(result.sidebarMenus[0]?.children.map((item) => item.path)).toEqual([
      '/reports/center',
    ])
  })

  it('drops directories that end up with no navigable child', () => {
    const result = projectMenuTree([
      directory({
        children: [
          menu({
            component: 'monitor/online/index',
            routePath: '/monitor/online',
            visible: false,
          }),
          menu({
            component: 'monitor/job/index',
            routePath: '/monitor/job',
            visible: false,
          }),
        ],
        name: '高级设置',
        routePath: '/system/advanced',
      }),
    ])

    expect(result.sidebarMenus).toHaveLength(0)
    expect(result.routes).toHaveLength(2)
  })

  it('rejects menus whose component is missing or outside the whitelist', () => {
    const result = projectMenuTree(
      [
        menu({ component: null, name: '无组件', routePath: '/no-component' }),
        menu({
          component: 'ghost/page/index',
          name: '未入白名单',
          routePath: '/ghost',
        }),
        menu({
          component: 'system/user/index',
          name: '用户管理',
          routePath: '/system/user',
        }),
      ],
      { knownComponents: new Set(['system/user/index']) }
    )

    expect(result.issues.map((issue) => issue.reason).sort()).toEqual([
      'MISSING_COMPONENT',
      'UNKNOWN_COMPONENT',
    ])
    expect(result.routes.map((route) => route.path)).toEqual(['/system/user'])
    expect(result.sidebarMenus.map((item) => item.path)).toEqual([
      '/system/user',
    ])
  })

  it('skips issues for hidden menus with broken configuration', () => {
    const result = projectMenuTree([
      menu({ component: '../evil/index', routePath: '/ghost', visible: false }),
    ])

    expect(result.issues).toHaveLength(0)
    expect(result.routes).toHaveLength(0)
  })

  it('turns legacy paths into redirect routes and points the sidebar at the new entry', () => {
    const result = projectMenuTree([
      menu({
        component: 'collection/index',
        name: '手动采集',
        routePath: '/collection/manual',
      }),
    ])

    const route = result.routes[0]
    expect(route?.redirectTo).toBe('/collection/site')
    expect(route?.redirectSearch).toEqual({ tab: 'manual' })
    expect(route?.componentKey).toBeNull()
    expect(result.sidebarMenus[0]?.target).toEqual({
      kind: 'internal',
      path: '/collection/site',
    })
    expect(result.issues).toHaveLength(0)
  })

  it('does not register a route when a static route already owns the path', () => {
    const result = projectMenuTree(
      [menu({ component: 'home/index', name: '工作台', routePath: '/' })],
      { staticOwnedPaths: new Set(['/']) }
    )

    expect(result.routes).toHaveLength(0)
    expect(result.sidebarMenus).toHaveLength(1)
    expect(result.sidebarMenus[0]?.path).toBe('/')
  })

  it('reports duplicate paths and duplicate route names instead of overwriting', () => {
    const duplicatedPath = projectMenuTree([
      menu({ component: 'a/index', name: 'A', routePath: '/same' }),
      menu({ component: 'b/index', name: 'B', routePath: '/same' }),
    ])
    expect(duplicatedPath.issues.map((issue) => issue.reason)).toEqual([
      'DUPLICATE_PATH',
    ])
    expect(duplicatedPath.routes).toHaveLength(1)

    const duplicatedName = projectMenuTree([
      menu({ component: 'a/index', id: 'same-id', name: 'A', routePath: '/a' }),
      menu({ component: 'b/index', id: 'same-id', name: 'B', routePath: '/b' }),
    ])
    expect(duplicatedName.issues.map((issue) => issue.reason)).toEqual([
      'DUPLICATE_ROUTE_NAME',
    ])
    expect(duplicatedName.routes.map((route) => route.path)).toEqual(['/a'])
  })

  it('keeps external links out of the route table', () => {
    const result = projectMenuTree([
      menu({
        component: null,
        isExternal: true,
        name: '外链',
        routePath: 'https://example.com/doc',
      }),
      menu({
        component: null,
        isExternal: true,
        name: '坏外链',
        routePath: 'javascript:void(0)',
      }),
    ])

    expect(result.routes).toHaveLength(0)
    expect(result.issues.map((issue) => issue.reason)).toEqual([
      'INVALID_EXTERNAL_URL',
    ])
    expect(result.sidebarMenus.map((item) => item.target)).toEqual([
      { kind: 'external', href: 'https://example.com/doc' },
    ])
  })

  it('sorts siblings by sortOrder and ignores input order', () => {
    const result = projectMenuTree([
      menu({ component: 'c/index', name: 'C', routePath: '/c', sortOrder: 30 }),
      menu({ component: 'a/index', name: 'A', routePath: '/a', sortOrder: 10 }),
      menu({ component: 'b/index', name: 'B', routePath: '/b', sortOrder: 20 }),
    ])

    expect(result.sidebarMenus.map((item) => item.path)).toEqual([
      '/a',
      '/b',
      '/c',
    ])
  })

  it('carries the menu permission code into route meta', () => {
    const result = projectMenuTree([
      menu({
        component: 'system/user/index',
        permissionCode: 'system:user:list',
        routePath: '/system/user',
      }),
      menu({ component: 'workbench/index', routePath: '/workbench' }),
    ])

    expect(result.routes[0]?.meta.permissions).toEqual(['system:user:list'])
    expect(result.routes[1]?.meta.permissions).toEqual([])
  })
})

describe('sidebar navigation helpers', () => {
  const tree = () =>
    projectMenuTree([
      directory({
        children: [
          menu({
            component: 'knowledge/documents/index',
            name: '知识资料',
            routePath: '/knowledge/documents',
            sortOrder: 10,
          }),
          directory({
            children: [
              menu({
                component: 'standard/documents/index',
                name: '标准文件',
                routePath: '/standard/documents',
                sortOrder: 10,
              }),
              menu({
                component: 'thermal/standard-limits/index',
                name: '标准限值',
                routePath: '/thermal/standard-limits',
                sortOrder: 20,
              }),
            ],
            name: '标准规范',
            routePath: '/knowledge/standards',
            sortOrder: 20,
          }),
        ],
        name: '知识中心',
        routePath: '/knowledge',
        sortOrder: 10,
      }),
      directory({
        children: [
          menu({
            component: 'products/manage/index',
            name: '产品管理',
            routePath: '/products/manage',
            sortOrder: 10,
          }),
        ],
        name: '产品中心',
        routePath: '/products',
        sortOrder: 20,
      }),
    ])

  it('follows the menu tree, not the path prefix, when building breadcrumbs', () => {
    const chain = findMenuPath(tree().sidebarMenus, '/thermal/standard-limits')
    expect(chain.map((item) => item.title)).toEqual([
      '知识中心',
      '标准规范',
      '标准限值',
    ])
  })

  it('finds the owning top-level menu for a nested path', () => {
    expect(findMenuGroup(tree().sidebarMenus, '/products/manage')?.title).toBe(
      '产品中心'
    )
    expect(
      findMenuGroup(tree().sidebarMenus, '/thermal/standard-limits')?.title
    ).toBe('知识中心')
    expect(findMenuGroup(tree().sidebarMenus, '/unknown')).toBeNull()
  })

  it('resolves the first navigable path of a directory', () => {
    const knowledge = tree().sidebarMenus[0]
    expect(knowledge ? firstNavigablePath(knowledge) : null).toBe(
      '/knowledge/documents'
    )
  })

  it('flattens only clickable leaves', () => {
    const paths = flattenNavigableMenus(tree().sidebarMenus).map((item) =>
      item.target?.kind === 'internal' ? item.target.path : null
    )
    expect(paths).toEqual([
      '/knowledge/documents',
      '/standard/documents',
      '/thermal/standard-limits',
      '/products/manage',
    ])
  })
})
