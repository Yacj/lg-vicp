import { describe, expect, it } from 'vitest'
import { Circle, Folder, ListTree, Settings, Users } from 'lucide-react'
import {
  canonicalizeMenuIcon,
  MENU_ICON_OPTIONS,
  resolveMenuIcon,
  searchMenuIcons,
} from './menu-icons'

describe('resolveMenuIcon', () => {
  it('resolves lucide: values exactly', () => {
    expect(resolveMenuIcon('lucide:Users')).toBe(Users)
    expect(resolveMenuIcon('LUCIDE:ListTree')).toBe(ListTree)
  })

  it('resolves legacy tdesign stems and bare aliases', () => {
    expect(resolveMenuIcon('tdesign:app')).toBeTruthy()
    expect(resolveMenuIcon('settings')).toBe(Settings)
    expect(resolveMenuIcon('tdesign:usergroup')).toBe(Users)
  })

  it('falls back to the route path when no icon is configured', () => {
    expect(resolveMenuIcon(null, '/system/menu')).toBe(ListTree)
    expect(resolveMenuIcon('', '/system/user')).toBe(Users)
  })

  it('ignores query and trailing slash when matching paths', () => {
    expect(resolveMenuIcon(undefined, '/system/menu/')).toBe(ListTree)
    expect(resolveMenuIcon(undefined, '/system/menu?tab=1')).toBe(ListTree)
  })

  it('uses the caller fallback for unknown icon and path', () => {
    expect(resolveMenuIcon('tdesign:not-exist', '/not/registered', Circle)).toBe(
      Circle
    )
    expect(resolveMenuIcon(null, null, Folder)).toBe(Folder)
  })

  it('prefers the configured icon over the path default', () => {
    expect(resolveMenuIcon('lucide:Settings2', '/system/menu')).not.toBe(ListTree)
  })
})

describe('canonicalizeMenuIcon', () => {
  it('promotes legacy bare names to tdesign values', () => {
    expect(canonicalizeMenuIcon('app')).toBe('tdesign:app')
    expect(canonicalizeMenuIcon('  settings ')).toBe('tdesign:settings')
  })

  it('keeps known lucide values and rejects unknown ones', () => {
    expect(canonicalizeMenuIcon('lucide:Users')).toBe('lucide:Users')
    expect(canonicalizeMenuIcon('lucide:NotAnIcon')).toBeNull()
    expect(canonicalizeMenuIcon('totally-unknown')).toBeNull()
    expect(canonicalizeMenuIcon(null)).toBeNull()
  })
})

describe('MENU_ICON_OPTIONS', () => {
  it('exposes pickable values with unique keys', () => {
    const values = MENU_ICON_OPTIONS.map((option) => option.value)
    expect(values.every((value) => value.startsWith('lucide:'))).toBe(true)
    expect(new Set(values).size).toBe(values.length)
  })

  it('searches by label, value and keywords', () => {
    expect(searchMenuIcons('用户').some((option) => option.value === 'lucide:Users')).toBe(true)
    expect(searchMenuIcons('dept').some((option) => option.value === 'lucide:Network')).toBe(true)
    expect(searchMenuIcons('').length).toBe(MENU_ICON_OPTIONS.length)
  })
})
