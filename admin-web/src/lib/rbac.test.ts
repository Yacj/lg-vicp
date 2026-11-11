import { describe, expect, it } from 'vitest'
import { hasAllPermissions, hasAnyPermission, hasPermission } from './rbac'

describe('rbac', () => {
  const granted = [
    'system:user:list',
    'system:user:add',
    'system:knowledge:doc:list',
  ]

  it('matches permission codes exactly', () => {
    expect(hasPermission(granted, 'system:user:list')).toBe(true)
    expect(hasPermission(granted, 'system:user:remove')).toBe(false)
    expect(hasPermission(granted, 'system:user:lis')).toBe(false)
    expect(hasPermission(granted, 'system:user:list:extra')).toBe(false)
  })

  it('lets super admin through without any grant', () => {
    expect(hasPermission([], 'system:user:remove', true)).toBe(true)
    expect(hasAnyPermission([], ['system:user:remove'], true)).toBe(true)
    expect(
      hasAllPermissions([], ['system:user:remove', 'monitor:audit:list'], true)
    ).toBe(true)
  })

  it('treats an empty requirement list as allowed', () => {
    expect(hasAnyPermission([], [])).toBe(true)
    expect(hasAllPermissions([], [])).toBe(true)
  })

  it('requires any one code for hasAnyPermission', () => {
    expect(
      hasAnyPermission(granted, ['system:user:remove', 'system:user:add'])
    ).toBe(true)
    expect(
      hasAnyPermission(granted, ['system:user:remove', 'monitor:audit:list'])
    ).toBe(false)
  })

  it('requires every code for hasAllPermissions', () => {
    expect(
      hasAllPermissions(granted, ['system:user:list', 'system:user:add'])
    ).toBe(true)
    expect(
      hasAllPermissions(granted, ['system:user:list', 'system:user:remove'])
    ).toBe(false)
  })

  it('accepts any iterable for granted permissions', () => {
    expect(hasPermission(new Set(granted), 'system:knowledge:doc:list')).toBe(
      true
    )
  })
})
