import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { SignOutDialog } from './sign-out-dialog'

const navigate = vi.fn()
const logout = vi.fn(async () => undefined)
const resetMenus = vi.fn()

const MOCK_HREF = 'https://app.test/dashboard?tab=1'

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: { logout: typeof logout }) => unknown) =>
    selector({ logout }),
}))

vi.mock('@/stores/menu-store', () => ({
  useMenuStore: (selector: (state: { reset: typeof resetMenus }) => unknown) =>
    selector({ reset: resetMenus }),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    useNavigate: () => navigate,
    useLocation: () => ({ href: MOCK_HREF }),
  }
})

describe('SignOutDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('logs out, clears menus and returns to sign-in with the current location', async () => {
    const { getByRole } = await render(
      <SignOutDialog open onOpenChange={vi.fn()} />
    )

    await userEvent.click(getByRole('button', { name: '退出' }))

    await vi.waitFor(() => {
      expect(logout).toHaveBeenCalledOnce()
      expect(resetMenus).toHaveBeenCalledOnce()
      expect(navigate).toHaveBeenCalledWith({
        replace: true,
        search: { redirect: MOCK_HREF },
        to: '/sign-in',
      })
    })
  })

  it('does nothing when cancelled', async () => {
    const { getByRole } = await render(
      <SignOutDialog open onOpenChange={vi.fn()} />
    )

    await userEvent.click(getByRole('button', { name: '取消' }))

    expect(logout).not.toHaveBeenCalled()
    expect(resetMenus).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
})
