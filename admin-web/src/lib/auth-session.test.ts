import { B_ADMIN_CLIENT, type StoredAuthSession } from '@/types/auth'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  AUTH_SESSION_KEY,
  canEnterBAdmin,
  clearAuthSession,
  readAuthSession,
  type SessionStorage,
  writeAuthSession,
} from './auth-session'

function session(
  overrides: Partial<StoredAuthSession> = {}
): StoredAuthSession {
  return {
    accessToken: 'access-1',
    clientType: B_ADMIN_CLIENT,
    refreshToken: 'refresh-1',
    refreshTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  }
}

function createStorage(): SessionStorage & { size: number } {
  const map = new Map<string, string>()
  return {
    get size() {
      return map.size
    },
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => {
      map.delete(key)
    },
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('auth session storage', () => {
  let storage: ReturnType<typeof createStorage>

  beforeEach(() => {
    storage = createStorage()
  })

  it('round-trips a valid session', () => {
    const value = session()
    writeAuthSession(value, storage)
    expect(readAuthSession(storage)).toEqual(value)
  })

  it('returns null and clears the key when the refresh token already expired', () => {
    storage.setItem(
      AUTH_SESSION_KEY,
      JSON.stringify(
        session({
          refreshTokenExpiresAt: new Date(Date.now() - 1000).toISOString(),
        })
      )
    )
    expect(readAuthSession(storage)).toBeNull()
    expect(storage.size).toBe(0)
  })

  it('returns null and clears the key on malformed json', () => {
    storage.setItem(AUTH_SESSION_KEY, '{not-json')
    expect(readAuthSession(storage)).toBeNull()
    expect(storage.size).toBe(0)
  })

  it('rejects sessions that belong to another client type', () => {
    storage.setItem(
      AUTH_SESSION_KEY,
      JSON.stringify({ ...session(), clientType: 'C_APP' })
    )
    expect(readAuthSession(storage)).toBeNull()
    expect(storage.size).toBe(0)
  })

  it('rejects sessions missing tokens', () => {
    storage.setItem(
      AUTH_SESSION_KEY,
      JSON.stringify({ ...session(), accessToken: '' })
    )
    expect(readAuthSession(storage)).toBeNull()
  })

  it('only admits super admins with the B_ADMIN client', () => {
    expect(canEnterBAdmin({ clientType: 'B_ADMIN', role: 'SUPER_ADMIN' })).toBe(
      true
    )
    expect(
      canEnterBAdmin({ clientType: 'B_ADMIN', role: 'CHANNEL_USER' })
    ).toBe(false)
    expect(canEnterBAdmin({ clientType: 'C_APP', role: 'SUPER_ADMIN' })).toBe(
      false
    )
  })

  it('clears the session explicitly', () => {
    writeAuthSession(session(), storage)
    clearAuthSession(storage)
    expect(readAuthSession(storage)).toBeNull()
  })

  it('degrades to a no-op without any storage available', () => {
    expect(readAuthSession(null as unknown as SessionStorage)).toBeNull()
  })
})
