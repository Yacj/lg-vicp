import { useCallback } from 'react'
import { hasAnyPermission } from '@/lib/rbac'
import { useAuthStore } from '@/stores/auth-store'

/**
 * 按钮级权限判定。前端隐藏只影响入口展示，后端仍按自身校验执行。
 * 传空数组表示不需要权限。
 */
export function usePermissions() {
  const permissions = useAuthStore((state) => state.permissions)
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin)

  const can = useCallback(
    (required: readonly string[]) =>
      hasAnyPermission(permissions, required, isSuperAdmin),
    [isSuperAdmin, permissions]
  )

  return { can }
}
