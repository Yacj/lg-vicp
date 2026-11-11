import type { PageResult } from '@/types/api'
import type {
  AddDepartmentMemberInput,
  CreateSystemDepartmentInput,
  CreateSystemDictionaryInput,
  DictionaryItemMutationResult,
  DictionaryMutationResult,
  MenuMutationResult,
  DepartmentMemberItem,
  DepartmentMemberMutationResult,
  DepartmentMutationResult,
  ItemListResult,
  PostMutationResult,
  RoleMutationResult,
  RolePermissionIdsResult,
  SystemPermissionResource,
  SystemDepartmentTreeNode,
  SystemPost,
  SystemPostInput,
  SystemDictionary,
  SystemDictionaryItem,
  SystemDictionaryItemInput,
  SystemMenu,
  SystemMenuInput,
  SystemPostPageQuery,
  SystemRole,
  SystemRoleInput,
  UpdateSystemDepartmentInput,
  UpdateSystemDictionaryInput,
  UpdateSystemMenuInput,
  UpdateSystemRoleInput,
} from '@/types/system-org'
import { api } from '@/api/http/client'

const PLATFORM_PREFIX = '/api/v1/platform'

export function fetchDepartmentTree(
  signal?: AbortSignal
): Promise<ItemListResult<SystemDepartmentTreeNode>> {
  return api.get<ItemListResult<SystemDepartmentTreeNode>>(
    `${PLATFORM_PREFIX}/departments/tree`,
    { signal }
  )
}

function departmentPath(id: string): string {
  return `${PLATFORM_PREFIX}/departments/${encodeURIComponent(id)}`
}

export function createDepartment(
  input: CreateSystemDepartmentInput
): Promise<DepartmentMutationResult> {
  return api.post<DepartmentMutationResult>(
    `${PLATFORM_PREFIX}/departments`,
    input
  )
}

export function updateDepartment(
  id: string,
  input: UpdateSystemDepartmentInput
): Promise<DepartmentMutationResult> {
  return api.patch<DepartmentMutationResult>(departmentPath(id), input)
}

export function updateDepartmentStatus(
  id: string,
  enabled: boolean
): Promise<DepartmentMutationResult> {
  return api.patch<DepartmentMutationResult>(`${departmentPath(id)}/status`, {
    enabled,
  })
}

export function deleteDepartment(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(departmentPath(id))
}

/** 部门成员返回全量数组，分页与筛选在前端完成 */
export function fetchDepartmentMembers(
  departmentId: string,
  signal?: AbortSignal
): Promise<ItemListResult<DepartmentMemberItem>> {
  return api.get<ItemListResult<DepartmentMemberItem>>(
    `${departmentPath(departmentId)}/members`,
    { signal }
  )
}

export function addDepartmentMember(
  departmentId: string,
  input: AddDepartmentMemberInput
): Promise<DepartmentMemberMutationResult> {
  return api.post<DepartmentMemberMutationResult>(
    `${departmentPath(departmentId)}/members`,
    input
  )
}

export function removeDepartmentMember(
  departmentId: string,
  userId: string
): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    `${departmentPath(departmentId)}/members/${encodeURIComponent(userId)}`
  )
}

export function fetchPosts(
  query: SystemPostPageQuery,
  signal?: AbortSignal
): Promise<PageResult<SystemPost>> {
  return api.get<PageResult<SystemPost>>(`${PLATFORM_PREFIX}/posts`, {
    params: query,
    signal,
  })
}

function postPath(id: string): string {
  return `${PLATFORM_PREFIX}/posts/${encodeURIComponent(id)}`
}

export function createPost(input: SystemPostInput): Promise<PostMutationResult> {
  return api.post<PostMutationResult>(`${PLATFORM_PREFIX}/posts`, input)
}

export function updatePost(
  id: string,
  input: Partial<SystemPostInput>
): Promise<PostMutationResult> {
  return api.patch<PostMutationResult>(postPath(id), input)
}

export function updatePostStatus(
  id: string,
  enabled: boolean
): Promise<PostMutationResult> {
  return api.patch<PostMutationResult>(`${postPath(id)}/status`, { enabled })
}

export function deletePost(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(postPath(id))
}

/** 角色列表不分页，直接返回全量 */
export function fetchRoles(
  signal?: AbortSignal
): Promise<ItemListResult<SystemRole>> {
  return api.get<ItemListResult<SystemRole>>(`${PLATFORM_PREFIX}/roles`, {
    signal,
  })
}

function rolePath(id: string): string {
  return `${PLATFORM_PREFIX}/roles/${encodeURIComponent(id)}`
}

export function createRole(
  input: SystemRoleInput
): Promise<RoleMutationResult> {
  return api.post<RoleMutationResult>(`${PLATFORM_PREFIX}/roles`, input)
}

export function updateRole(
  id: string,
  input: UpdateSystemRoleInput
): Promise<RoleMutationResult> {
  return api.patch<RoleMutationResult>(rolePath(id), input)
}

export function updateRoleStatus(
  id: string,
  enabled: boolean
): Promise<RoleMutationResult> {
  return api.patch<RoleMutationResult>(`${rolePath(id)}/status`, { enabled })
}

export function deleteRole(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(rolePath(id))
}

export function fetchPermissionResources(
  signal?: AbortSignal
): Promise<ItemListResult<SystemPermissionResource>> {
  return api.get<ItemListResult<SystemPermissionResource>>(
    `${PLATFORM_PREFIX}/permissions`,
    {
      signal,
    }
  )
}

export function fetchRolePermissions(
  id: string,
  signal?: AbortSignal
): Promise<RolePermissionIdsResult> {
  return api.get<RolePermissionIdsResult>(`${rolePath(id)}/permissions`, {
    signal,
  })
}

export function setRolePermissions(
  id: string,
  permissionIds: string[]
): Promise<{ message: string }> {
  return api.put<{ message: string }>(`${rolePath(id)}/permissions`, {
    permissionIds,
  })
}

/* ===== 菜单管理（平台菜单表，非当前用户的运行时菜单） ===== */

/** 菜单列表不分页，前端建树 */
export function fetchMenus(
  signal?: AbortSignal
): Promise<ItemListResult<SystemMenu>> {
  return api.get<ItemListResult<SystemMenu>>(`${PLATFORM_PREFIX}/menus`, {
    signal,
  })
}

function menuPath(id: string): string {
  return `${PLATFORM_PREFIX}/menus/${encodeURIComponent(id)}`
}

export function createMenu(input: SystemMenuInput): Promise<MenuMutationResult> {
  return api.post<MenuMutationResult>(`${PLATFORM_PREFIX}/menus`, input)
}

export function updateMenu(
  id: string,
  input: UpdateSystemMenuInput
): Promise<MenuMutationResult> {
  return api.patch<MenuMutationResult>(menuPath(id), input)
}

export function updateMenuStatus(
  id: string,
  enabled: boolean
): Promise<MenuMutationResult> {
  return api.patch<MenuMutationResult>(`${menuPath(id)}/status`, { enabled })
}

export function deleteMenu(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(menuPath(id))
}

/* ===== 字典管理 ===== */

/** 字典列表返回全量，分页与筛选在前端完成 */
export function fetchDictionaries(
  signal?: AbortSignal
): Promise<ItemListResult<SystemDictionary>> {
  return api.get<ItemListResult<SystemDictionary>>(
    `${PLATFORM_PREFIX}/dictionaries`,
    { signal }
  )
}

function dictionaryPath(id: string): string {
  return `${PLATFORM_PREFIX}/dictionaries/${encodeURIComponent(id)}`
}

export function createDictionary(
  input: CreateSystemDictionaryInput
): Promise<DictionaryMutationResult> {
  return api.post<DictionaryMutationResult>(
    `${PLATFORM_PREFIX}/dictionaries`,
    input
  )
}

export function updateDictionary(
  id: string,
  input: UpdateSystemDictionaryInput
): Promise<DictionaryMutationResult> {
  return api.patch<DictionaryMutationResult>(dictionaryPath(id), input)
}

export function deleteDictionary(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(dictionaryPath(id))
}

/** 字典项返回全量，分页与筛选在前端完成 */
export function fetchDictionaryItems(
  dictionaryId: string,
  signal?: AbortSignal
): Promise<ItemListResult<SystemDictionaryItem>> {
  return api.get<ItemListResult<SystemDictionaryItem>>(
    `${dictionaryPath(dictionaryId)}/items`,
    { signal }
  )
}

function dictionaryItemPath(dictionaryId: string, itemId?: string): string {
  const base = `${dictionaryPath(dictionaryId)}/items`
  return itemId ? `${base}/${encodeURIComponent(itemId)}` : base
}

export function createDictionaryItem(
  dictionaryId: string,
  input: SystemDictionaryItemInput
): Promise<DictionaryItemMutationResult> {
  return api.post<DictionaryItemMutationResult>(
    dictionaryItemPath(dictionaryId),
    input
  )
}

export function updateDictionaryItem(
  dictionaryId: string,
  itemId: string,
  input: Partial<SystemDictionaryItemInput>
): Promise<DictionaryItemMutationResult> {
  return api.patch<DictionaryItemMutationResult>(
    dictionaryItemPath(dictionaryId, itemId),
    input
  )
}

export function deleteDictionaryItem(
  dictionaryId: string,
  itemId: string
): Promise<{ message: string }> {
  return api.delete<{ message: string }>(
    dictionaryItemPath(dictionaryId, itemId)
  )
}
