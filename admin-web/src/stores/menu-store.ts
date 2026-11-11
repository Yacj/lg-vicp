/**
 * 动态菜单状态。登录后拉一次 `getRouters`，投影成侧栏树、路由记录与按钮权限。
 *
 * 同时保留后端原始菜单树（`routers`）：角色权限分配需要按菜单分组渲染权限项，
 * 而投影结果已经剥离了 `permissionCode` 与按钮节点。
 *
 * 只保存后端授权结果，不缓存业务数据；退出登录或会话过期时整体重置，
 * 避免上一个账号的菜单残留到下一个人。
 */
import type { BackendMenuNode, MenuProjection } from '@/types/menu'
import { create } from 'zustand'
import { fetchDynamicRouters } from '@/api/modules/menus'
import { projectMenuTree } from '@/lib/menu-projection'

export type MenuStatus = 'error' | 'idle' | 'loading' | 'ready'

interface MenuState {
  status: MenuStatus
  projection: MenuProjection | null
  /** 后端原始菜单树，供权限树等场景使用 */
  routers: BackendMenuNode[]
  error: unknown
  load: () => Promise<void>
  reset: () => void
}

export const useMenuStore = create<MenuState>()((set, get) => ({
  error: null,
  projection: null,
  routers: [],
  status: 'idle',

  load: async () => {
    if (get().status === 'loading') {
      return
    }
    set({ error: null, status: 'loading' })
    try {
      const result = await fetchDynamicRouters()
      set({
        projection: projectMenuTree(result.routers),
        routers: result.routers,
        status: 'ready',
      })
    } catch (error) {
      set({ error, projection: null, routers: [], status: 'error' })
      throw error
    }
  },

  reset: () =>
    set({ error: null, projection: null, routers: [], status: 'idle' }),
}))
