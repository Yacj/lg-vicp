/**
 * RBAC 判定，与旧 B 端 `src/permissions/rbac.ts` 语义一致：
 * 权限码精确匹配，`SUPER_ADMIN` 直通，空要求视为通过。
 */

export function permissionMatches(granted: string, required: string): boolean {
  return granted === required
}

export function hasPermission(
  grantedPermissions: Iterable<string>,
  requiredPermission: string,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) {
    return true
  }
  for (const granted of grantedPermissions) {
    if (permissionMatches(granted, requiredPermission)) {
      return true
    }
  }
  return false
}

export function hasAnyPermission(
  grantedPermissions: Iterable<string>,
  requiredPermissions: readonly string[],
  isSuperAdmin = false
): boolean {
  if (requiredPermissions.length === 0) {
    return true
  }
  return requiredPermissions.some((required) =>
    hasPermission(grantedPermissions, required, isSuperAdmin)
  )
}

export function hasAllPermissions(
  grantedPermissions: Iterable<string>,
  requiredPermissions: readonly string[],
  isSuperAdmin = false
): boolean {
  return requiredPermissions.every((required) =>
    hasPermission(grantedPermissions, required, isSuperAdmin)
  )
}
