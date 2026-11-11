import type { SidebarMenuItem } from '@/types/menu'
import { describe, expect, it } from 'vitest'
import { toNavGroups } from './sidebar-menus'

type MenuOverrides = Partial<SidebarMenuItem>

function leaf(overrides: MenuOverrides = {}): SidebarMenuItem {
  const path = overrides.path ?? '/demo'
  return {
    children: [],
    componentKey: 'demo/index',
    icon: null,
    id: path,
    path,
    target: { kind: 'internal', path },
    title: '演示',
    type: 'MENU',
    ...overrides,
  }
}

function directory(
  title: string,
  children: SidebarMenuItem[],
  path = '/group'
): SidebarMenuItem {
  return {
    children,
    componentKey: null,
    icon: null,
    id: path,
    path,
    target: null,
    title,
    type: 'DIRECTORY',
  }
}

const allowAll = () => true
const allowNone = () => false

describe('toNavGroups', () => {
  it('keeps nesting for three-level menus', () => {
    const groups = toNavGroups(
      [
        directory('知识中心', [
          leaf({ path: '/knowledge/documents', title: '知识资料' }),
          directory(
            '标准规范',
            [leaf({ path: '/standard/documents', title: '标准文件' })],
            '/knowledge/standards'
          ),
        ]),
      ],
      allowAll
    )

    expect(groups).toHaveLength(1)
    expect(groups[0]?.title).toBe('知识中心')
    const [first, second] = groups[0]?.items ?? []
    expect(first?.title).toBe('知识资料')
    expect(second?.items?.[0]?.title).toBe('标准文件')
  })

  it('marks items without a registered page as disabled', () => {
    const groups = toNavGroups(
      [directory('系统管理', [leaf({ path: '/system/user' })])],
      allowNone
    )
    expect(groups[0]?.items[0]?.disabled).toBe(true)
  })

  it('keeps items clickable when the page is registered', () => {
    const groups = toNavGroups(
      [directory('系统管理', [leaf({ path: '/system/user' })])],
      allowAll
    )
    expect(groups[0]?.items[0]?.disabled).toBe(false)
  })

  it('turns a top-level menu into its own group', () => {
    const groups = toNavGroups(
      [leaf({ path: '/project', title: '项目管理' })],
      allowAll
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]?.title).toBe('项目管理')
    expect(groups[0]?.items[0]?.url).toBe('/project')
  })

  it('renders external menus as links flagged external', () => {
    const groups = toNavGroups(
      [
        directory('外部', [
          leaf({
            componentKey: null,
            path: null,
            target: { kind: 'external', href: 'https://example.com' },
            title: '帮助文档',
          }),
        ]),
      ],
      allowAll
    )
    expect(groups[0]?.items[0]).toMatchObject({
      external: true,
      url: 'https://example.com',
    })
  })

  it('drops directories that contain nothing renderable', () => {
    const groups = toNavGroups([directory('空目录', [], '/empty')], allowAll)
    expect(groups).toHaveLength(0)
  })
})
