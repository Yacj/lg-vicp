import type { ProjectedRoute } from '@/types/menu'
import { describe, expect, it } from 'vitest'
import {
  canAccessRoute,
  findLegacyRedirect,
  findProjectedRoute,
  normalizePathname,
} from './route-resolution'

function route(overrides: Partial<ProjectedRoute> = {}): ProjectedRoute {
  return {
    componentKey: 'demo/index',
    meta: { hidden: false, permissions: [], title: '演示' },
    name: 'Dynamic_demo',
    path: '/demo',
    redirectSearch: null,
    redirectTo: null,
    ...overrides,
  }
}

describe('normalizePathname', () => {
  it('strips query, hash and trailing slashes', () => {
    expect(normalizePathname('/system/user')).toBe('/system/user')
    expect(normalizePathname('/system/user/')).toBe('/system/user')
    expect(normalizePathname('/system/user?tab=1')).toBe('/system/user')
    expect(normalizePathname('/system/user#top')).toBe('/system/user')
    expect(normalizePathname('/')).toBe('/')
    expect(normalizePathname('')).toBe('/')
  })
})

describe('findProjectedRoute', () => {
  const routes = [
    route({ path: '/system/user' }),
    route({ path: '/reports/center', name: 'Dynamic_reports_center' }),
    route({ path: '/thermal/calc-records', name: 'Dynamic_calc_records' }),
  ]

  it('matches exact paths regardless of trailing slash', () => {
    expect(findProjectedRoute(routes, '/system/user')?.path).toBe(
      '/system/user'
    )
    expect(findProjectedRoute(routes, '/system/user/')?.path).toBe(
      '/system/user'
    )
    expect(findProjectedRoute(routes, '/reports/center')?.path).toBe(
      '/reports/center'
    )
  })

  it('does not match prefixes or siblings', () => {
    expect(findProjectedRoute(routes, '/system')).toBeNull()
    expect(findProjectedRoute(routes, '/system/user/edit')).toBeNull()
    expect(findProjectedRoute(routes, '/reports')).toBeNull()
  })
})

describe('canAccessRoute', () => {
  it('allows routes without permission requirements', () => {
    expect(canAccessRoute(route(), [])).toBe(true)
  })

  it('requires one of the declared permissions', () => {
    const guarded = route({
      meta: { hidden: false, permissions: ['system:user:list'], title: '用户' },
    })
    expect(canAccessRoute(guarded, ['system:user:list'])).toBe(true)
    expect(canAccessRoute(guarded, ['system:role:list'])).toBe(false)
    expect(canAccessRoute(guarded, [], true)).toBe(true)
  })
})

describe('findLegacyRedirect', () => {
  it('resolves legacy paths, including collection tabs', () => {
    expect(findLegacyRedirect('/projects')?.to).toBe('/project')
    expect(findLegacyRedirect('/collection/manual')).toEqual({
      search: { tab: 'manual' },
      to: '/collection/site',
    })
    expect(findLegacyRedirect('/login')?.to).toBe('/sign-in')
  })

  it('returns null for unknown or already-migrated paths', () => {
    expect(findLegacyRedirect('/system/user')).toBeNull()
    expect(findLegacyRedirect('/project')).toBeNull()
  })
})
