import { describe, expect, it } from 'vitest'
import type { SystemMenu } from '@/types/system-org'
import {
  buildMenuTree,
  collectMenuSubtreeIds,
  emptyMenuForm,
  filterMenuTree,
  flattenMenuTree,
  flattenVisibleMenuTree,
  toMenuInput,
  toMenuParentOptions,
  validateMenuInput,
} from './system-menu'

function menu(
  id: string,
  name: string,
  parentId: string | null,
  extra: Partial<SystemMenu> = {}
): SystemMenu {
  return {
    component: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    enabled: true,
    icon: null,
    isExternal: false,
    menuType: 'MENU',
    name,
    parentId,
    permissionCode: null,
    routePath: `/${id}`,
    sortOrder: 10,
    updatedAt: '2026-01-01T00:00:00.000Z',
    visible: true,
    id,
    ...extra,
  }
}

const flat: SystemMenu[] = [
  menu('sys', '系统管理', null, { menuType: 'DIRECTORY', sortOrder: 200, routePath: '/system' }),
  menu('user', '用户管理', 'sys', { permissionCode: 'system:user:list', routePath: '/system/user', sortOrder: 10 }),
  menu('role', '角色管理', 'sys', { permissionCode: 'system:role:list', routePath: '/system/role', sortOrder: 20 }),
  menu('add-user', '新增用户', 'user', { menuType: 'BUTTON', permissionCode: 'system:user:add', routePath: null }),
  menu('proj', '项目管理', null, { routePath: '/project', sortOrder: 20 }),
]

describe('buildMenuTree', () => {
  it('orders by sortOrder and links parents', () => {
    const tree = buildMenuTree(flat)
    expect(tree.map((node) => node.id)).toEqual(['proj', 'sys'])
    expect(tree[1]?.children.map((node) => node.id)).toEqual(['user', 'role'])
    expect(tree[1]?.children[0]?.children[0]?.id).toBe('add-user')
  })

  it('keeps orphans as roots instead of dropping them', () => {
    const tree = buildMenuTree([...flat, menu('ghost', '孤儿菜单', 'missing-parent')])
    expect(tree.map((node) => node.id)).toContain('ghost')
  })

  it('breaks parent cycles without losing nodes', () => {
    const cycle = [
      menu('a', 'A', 'b'),
      menu('b', 'B', 'a'),
    ]
    const ids = flattenMenuTree(buildMenuTree(cycle)).map((node) => node.id)
    expect(new Set(ids)).toEqual(new Set(['a', 'b']))
  })
})

describe('filterMenuTree', () => {
  it('keeps ancestors of a match', () => {
    const result = filterMenuTree(buildMenuTree(flat), '角色')
    expect(result.map((node) => node.id)).toEqual(['sys'])
    expect(result[0]?.children.map((node) => node.id)).toEqual(['role'])
  })

  it('matches permission code and returns full tree on blank keyword', () => {
    expect(filterMenuTree(buildMenuTree(flat), 'system:user:add')).toHaveLength(1)
    expect(filterMenuTree(buildMenuTree(flat), '  ')).toHaveLength(2)
  })
})

describe('flattenVisibleMenuTree', () => {
  it('hides collapsed children and reports depth', () => {
    const tree = buildMenuTree(flat)
    expect(flattenVisibleMenuTree(tree, new Set()).map((row) => row.node.id)).toEqual([
      'proj',
      'sys',
    ])
    expect(
      flattenVisibleMenuTree(tree, new Set(['sys', 'user'])).map(
        (row) => `${row.node.id}@${row.depth}`
      )
    ).toEqual(['proj@0', 'sys@0', 'user@1', 'add-user@2', 'role@1'])
  })
})

describe('toMenuParentOptions', () => {
  it('skips buttons and excluded subtrees', () => {
    const tree = buildMenuTree(flat)
    const options = toMenuParentOptions(tree, collectMenuSubtreeIds(flat, 'sys'))
    expect(options.map((option) => option.id)).toEqual(['proj'])
  })

  it('never offers buttons as a parent', () => {
    const tree = buildMenuTree(flat)
    const options = toMenuParentOptions(tree)
    expect(options.some((option) => option.id === 'add-user')).toBe(false)
  })
})

describe('toMenuInput', () => {
  it('drops fields a button is not allowed to have', () => {
    const input = toMenuInput({
      ...emptyMenuForm('sys'),
      component: 'system/menu/index',
      icon: 'lucide:Users',
      menuType: 'BUTTON',
      name: '新增菜单',
      permissionCode: 'system:menu:add',
      routePath: '/system/menu',
    })
    expect(input.component).toBeNull()
    expect(input.icon).toBeNull()
    expect(input.routePath).toBeNull()
    expect(input.isExternal).toBe(false)
  })

  it('normalizes component keys for internal menus', () => {
    const input = toMenuInput({
      ...emptyMenuForm(),
      component: '@/views/system/menu/index.vue',
      menuType: 'MENU',
      name: '菜单管理',
      routePath: '/system/menu',
    })
    expect(input.component).toBe('system/menu/index')
  })
})

describe('validateMenuInput', () => {
  const base = { ...emptyMenuForm(), name: '菜单管理', routePath: '/system/menu' }

  it('rejects internal menus without a whitelisted component', () => {
    expect(validateMenuInput(base, flat, null)).toContain('内部菜单必须配置组件')
    expect(
      validateMenuInput(
        { ...base, component: 'system/not-exist/index' },
        flat,
        null
      ).join()
    ).toContain('组件未进入本地白名单')
  })

  it('accepts a registered component', () => {
    expect(
      validateMenuInput(
        { ...base, component: 'system/menu/index' },
        flat,
        null
      )
    ).toEqual([])
  })

  it('requires HTTP(S) for external menus', () => {
    expect(
      validateMenuInput(
        { ...base, component: '', isExternal: true, routePath: 'ftp://a.b' },
        flat,
        null
      )
    ).toContain('外链菜单必须使用有效的 HTTP(S) 地址')
  })

  it('requires a permission code for buttons and a parent', () => {
    const issues = validateMenuInput(
      { ...base, menuType: 'BUTTON', permissionCode: '', parentId: '', routePath: '' },
      flat,
      null
    )
    expect(issues).toContain('按钮必须挂在目录或菜单下')
    expect(issues).toContain('按钮必须填写权限码')
  })

  it('detects duplicated route paths but ignores the edited record', () => {
    expect(
      validateMenuInput(
        { ...base, component: 'system/menu/index', routePath: '/system/user' },
        flat,
        null
      ).join()
    ).toContain('路由路径已被其他菜单占用')
    expect(
      validateMenuInput(
        {
          ...base,
          component: 'system/menu/index',
          routePath: '/system/user',
        },
        flat,
        'user'
      )
    ).toEqual([])
  })

  it('rejects malformed permission codes', () => {
    expect(
      validateMenuInput(
        { ...base, component: 'system/menu/index', permissionCode: 'System Menu' },
        flat,
        null
      ).join()
    ).toContain('权限码只能使用小写字母')
  })
})
