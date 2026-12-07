import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SystemDepartmentMember } from '@/types/system-user'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import {
  createUser,
  deleteUser,
  fetchUsers,
  updateUserStatus,
} from '@/api/modules/users'
import { SystemUserPage } from './index'

vi.mock('@/api/modules/users', () => ({
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  exportUsersCsv: vi.fn(),
  fetchUserDetail: vi.fn(),
  fetchUserStats: vi.fn(async () => ({
    daily: [{ date: '2026-11-24', logins: 1, newUsers: 1 }],
    days: 30,
    loginCount: 1,
    loginUsers: 1,
    newUsers: 1,
    totalUsers: 2,
  })),
  fetchUsers: vi.fn(),
  resetUserPassword: vi.fn(),
  restoreUser: vi.fn(),
  updateUser: vi.fn(),
  updateUserStatus: vi.fn(),
}))

function makeUser(
  overrides: Partial<SystemDepartmentMember> = {}
): SystemDepartmentMember {
  return {
    adminLoginEnabled: true,
    appAccess: [{ app: 'ADMIN', enabled: true }],
    channelType: null,
    createdAt: '2026-10-01T08:00:00.000Z',
    deletedAt: null,
    displayName: '张三',
    email: null,
    gender: 'UNKNOWN',
    id: 'user-1',
    loginIdentifier: 'zhangsan',
    phone: '13800000000',
    remark: null,
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    updatedAt: '2026-10-01T08:00:00.000Z',
    ...overrides,
  }
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <SystemUserPage />
    </QueryClientProvider>
  )
}

describe('SystemUserPage', () => {
  it('renders users returned by the API', async () => {
    vi.mocked(fetchUsers).mockResolvedValue({
      items: [
        makeUser(),
        makeUser({
          appAccess: [{ app: 'CLIENT', enabled: true }],
          displayName: '李四',
          id: 'user-2',
          loginIdentifier: 'lisi',
          role: 'NORMAL_USER',
          status: 'DISABLED',
        }),
      ],
      page: 1,
      pageSize: 20,
      total: 2,
    })

    const { getByText, getByRole } = await renderPage()

    await expect.element(getByText('张三')).toBeInTheDocument()
    await expect.element(getByText('lisi')).toBeInTheDocument()
    await expect.element(getByText('管理后台')).toBeInTheDocument()
    // 超级管理员具备双端权限，客户端标签出现两次（张三 + 李四）
    expect(getByText('客户端').elements()).toHaveLength(2)
    // 禁用态徽标 + 张三行的「禁用」操作按钮
    expect(getByText('禁用').elements().length).toBeGreaterThanOrEqual(2)
    expect(getByRole('button', { name: /上一页/ })).toBeDisabled()
  })

  it('applies the keyword filter and resets back to page one', async () => {
    vi.mocked(fetchUsers).mockResolvedValue({
      items: [makeUser()],
      page: 1,
      pageSize: 20,
      total: 1,
    })

    const { getByPlaceholder, getByRole } = await renderPage()
    await expect.element(getByPlaceholder('账号或姓名')).toBeInTheDocument()

    await userEvent.fill(getByPlaceholder('账号或姓名'), 'zhang')
    await userEvent.click(getByRole('button', { name: '查询' }))

    await vi.waitFor(() => {
      expect(fetchUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ keyword: 'zhang', page: 1 }),
        expect.anything()
      )
    })
  })

  it('confirms before deleting a user', async () => {
    vi.mocked(fetchUsers).mockResolvedValue({
      items: [makeUser()],
      page: 1,
      pageSize: 20,
      total: 1,
    })
    vi.mocked(deleteUser).mockResolvedValue({ message: '已删除' })

    const { getByRole, getByText } = await renderPage()
    await expect.element(getByText('张三')).toBeInTheDocument()

    // 操作直接以文字按钮展示，不需要展开省略号菜单
    await userEvent.click(getByRole('button', { name: '删除' }))
    await expect.element(getByText('删除账号')).toBeInTheDocument()

    const dialog = getByRole('alertdialog')
    await userEvent.click(dialog.getByRole('button', { name: '删除' }))

    await vi.waitFor(() => {
      expect(deleteUser).toHaveBeenCalledWith('user-1')
    })
  })

  it('creates a super admin account from the dialog', async () => {
    vi.mocked(fetchUsers).mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    })
    vi.mocked(createUser).mockResolvedValue({
      message: '创建成功',
      user: makeUser(),
    })

    const { getByRole, getByPlaceholder, getByText } = await renderPage()
    await expect.element(getByText('暂无数据')).toBeInTheDocument()

    await userEvent.click(getByRole('button', { name: /新建用户/ }))
    await userEvent.fill(getByPlaceholder('请输入登录账号'), 'wangwu')
    await userEvent.fill(getByPlaceholder('请输入姓名'), '王五')
    await userEvent.fill(getByPlaceholder('至少 6 位'), 'secret123')
    await userEvent.click(getByRole('button', { name: '保存' }))

    await vi.waitFor(() => {
      expect(createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          displayName: '王五',
          identifier: 'wangwu',
          role: 'SUPER_ADMIN',
        })
      )
    })
  })

  it('never calls the status API without confirmation', async () => {
    vi.mocked(fetchUsers).mockResolvedValue({
      items: [makeUser()],
      page: 1,
      pageSize: 20,
      total: 1,
    })

    const { getByRole, getByText } = await renderPage()
    await expect.element(getByText('张三')).toBeInTheDocument()

    await userEvent.click(getByRole('button', { name: '禁用' }))
    await expect.element(getByText('禁用账号')).toBeInTheDocument()

    expect(updateUserStatus).not.toHaveBeenCalled()
  })
})
