/**
 * 旧链接兼容表。
 *
 * 依据 `docs/migration-plan.md` 13.10：路由来源改为后端菜单种子后，
 * 旧 B 端 `LEGACY_PATH_REDIRECTS` 的方向大面积反转，这里给出新项目实际需要的重定向。
 */

export interface LegacyRedirect {
  to: string
  /** 需要一并带过去的分页签，例如采集管理的 `?tab=manual` */
  search?: Record<string, string>
}

/** 静态路径重定向（命中即整段替换） */
export const LEGACY_PATH_REDIRECTS: Readonly<Record<string, LegacyRedirect>> =
  Object.freeze({
    // 项目：后端菜单 routePath 为 /project
    '/projects': { to: '/project' },
    // 报告：后端把 /reports 定为目录，菜单「报告列表」落在 /reports/center
    '/reports': { to: '/reports/center' },
    '/report/index': { to: '/reports/template-reports' },
    // 企业信息：后端 /system/enterprise 是目录，页面在 /content/*
    '/system/enterprise': { to: '/content/profile' },
    // 采集：后端 /collection 是目录，页面只有 /collection/site
    '/collection': { to: '/collection/site' },
    '/collection/manual': { to: '/collection/site', search: { tab: 'manual' } },
    '/collection/tasks': { to: '/collection/site', search: { tab: 'manual' } },
    '/collection/sources': { to: '/collection/site', search: { tab: 'auto' } },
    '/collection/skills': { to: '/collection/site', search: { tab: 'auto' } },
    '/collection/dashboard': {
      to: '/collection/site',
      search: { tab: 'dashboard' },
    },
    '/collection/records': {
      to: '/collection/site',
      search: { tab: 'dashboard' },
    },
    // 已被后端 seed 删除的历史菜单
    '/system/ai': { to: '/ai-config/providers' },
    '/monitor/ai': { to: '/ai-ops/conversations' },
    '/ai-config/prompt': { to: '/ai-config/business-prompts' },
    '/system/admins': { to: '/system/user' },
    // 登录：shadcn 模板路径
    '/login': { to: '/sign-in' },
  })

/** 带参数的重定向：`/projects/:id` → `/project/:id` */
export const LEGACY_PARAM_REDIRECTS: ReadonlyArray<{
  from: string
  to: string
}> = Object.freeze([{ from: '/projects/:id', to: '/project/:id' }])
