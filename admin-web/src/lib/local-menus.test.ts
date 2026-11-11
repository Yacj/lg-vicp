import { describe, expect, it } from 'vitest'
import type { SidebarMenuItem } from '@/types/menu'
import { toNavGroups } from '@/components/layout/sidebar-menus'
import { LOCAL_MENU_GROUP, WORKBENCH_COMPONENT_KEY } from './local-menus'

const backendDirectory: SidebarMenuItem = {
  children: [
    {
      children: [],
      componentKey: 'system/user/index',
      icon: null,
      id: 'm-user',
      path: '/system/user',
      target: { kind: 'internal', path: '/system/user' },
      title: '用户管理',
      type: 'MENU',
    },
  ],
  componentKey: null,
  icon: 'settings',
  id: 'm-sys',
  path: '/system',
  target: null,
  title: '系统管理',
  type: 'DIRECTORY',
}

describe('local menus', () => {
  it('renders the workbench as an unnamed group with an enabled link', () => {
    const groups = toNavGroups([LOCAL_MENU_GROUP])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.title).toBe('')
    expect(groups[0]?.items[0]?.title).toBe('工作台')
    expect(groups[0]?.items[0]?.url).toBe('/')
    // 组件白名单已登记，侧栏项不能被置灰
    expect(groups[0]?.items[0]?.disabled).toBe(false)
  })

  it('sits ahead of the backend groups', () => {
    const groups = toNavGroups([LOCAL_MENU_GROUP, backendDirectory])
    expect(groups.map((group) => group.title)).toEqual(['', '系统管理'])
  })

  it('drops the local group when its page is not registered', () => {
    const groups = toNavGroups(
      [LOCAL_MENU_GROUP],
      (key) => key !== WORKBENCH_COMPONENT_KEY
    )
    // 目录子项保留但置灰，不会静默消失
    expect(groups).toHaveLength(1)
    expect(groups[0]?.items[0]?.disabled).toBe(true)
  })
})
