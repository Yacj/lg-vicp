/**
 * 菜单组件白名单：后端 `component` 值 → 本地组件。
 *
 * 规则（不可放宽）：
 * - 只认这里的显式登记，禁止按后端字符串拼 `import()` 路径；
 * - 未登记的 key 视为「页面尚未迁移」，侧栏条目置灰、不可点击，不生成路由；
 * - 登记时使用后端值规范化后的 key（去 `@/views/` 前缀与 `.vue` 后缀，`ai/index` 已在投影层别名）。
 *
 * 迁移页面时在这里加一行即可，不需要改投影与侧栏逻辑。
 * 懒加载组件在模块初始化时一次性创建，避免在渲染期间调用 `lazy()`。
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

export type MenuComponentLoader = () => Promise<{ default: ComponentType }>

const MENU_COMPONENTS: Readonly<Record<string, MenuComponentLoader>> =
  Object.freeze({
    // AI 配置（阶段 5）
    'ai-config/advanced/index': () => import('@/features/ai-config/advanced'),
    'ai-config/business-prompts/index': () =>
      import('@/features/ai-config/business-prompts'),
    'ai-config/filters/index': () => import('@/features/ai-config/filters'),
    'ai-config/models/index': () => import('@/features/ai-config/models'),
    'ai-config/prompts/index': () => import('@/features/ai-config/prompts'),
    'ai-config/providers/index': () => import('@/features/ai-config/providers'),
    'ai-config/quick-prompts/index': () =>
      import('@/features/ai-config/quick-prompts'),
    'ai-config/runs/index': () => import('@/features/ai-config/runs'),
    'ai-config/scenes/index': () => import('@/features/ai-config/scenes'),
    // AI 运营（阶段 5）；`ai/index` 已在投影层别名到调试台
    'ai-ops/conversations/index': () =>
      import('@/features/ai-ops/conversations'),
    'ai-ops/debug/index': () => import('@/features/ai-ops/debug'),
    'ai-ops/feedbacks/index': () => import('@/features/ai-ops/feedbacks'),
    'ai-ops/usage/index': () => import('@/features/ai-ops/usage'),
    // 采集管理（阶段 4）
    'collection/site/index': () => import('@/features/collection/site'),
    // 本地菜单（`lib/local-menus.ts`）使用的前端自有页面
    'content/certificates/index': () =>
      import('@/features/content/certificates'),
    'content/profile/index': () => import('@/features/content/profile'),
    'knowledge/aliases/index': () => import('@/features/knowledge/aliases'),
    'knowledge/categories/index': () =>
      import('@/features/knowledge/categories'),
    'knowledge/crawlers/index': () => import('@/features/knowledge/crawlers'),
    'knowledge/debug/index': () => import('@/features/knowledge/debug'),
    'knowledge/documents/index': () => import('@/features/knowledge/documents'),
    'knowledge/parsing-jobs/index': () =>
      import('@/features/knowledge/parsing-jobs'),
    'knowledge/public-library/index': () =>
      import('@/features/knowledge/public-library'),
    // 标准限值（V1 A2）：城市 × 标准 × 部位 × 建筑类型
    // 图集档位（V1）：选用表 + 档位明细 + 文档级/行级推荐配置
    'thermal/sets/index': () => import('@/features/thermal/sets'),
    'thermal/standard-limits/index': () =>
      import('@/features/thermal/standard-limits'),
    'thermal/record-settings/index': () =>
      import('@/features/thermal/record-settings'),
    'construction/thickness-rules/index': () =>
      import('@/features/construction/thickness-rules'),
    // 地区与气候区（V1）：城市映射 337 条 + 热工分区 + 待治理
    'system/region/index': () => import('@/features/system/region'),
    'knowledge/search-logs/index': () =>
      import('@/features/knowledge/search-logs'),
    'knowledge/search-test/evaluations': () =>
      import('@/features/knowledge/search-test/evaluations'),
    'knowledge/search-test/index': () =>
      import('@/features/knowledge/search-test'),
    'library/categories/index': () => import('@/features/library/categories'),
    'library/documents/index': () => import('@/features/library/documents'),
    'local/workbench': () => import('@/features/workbench'),
    'products/compare/index': () => import('@/features/products/compare'),
    'products/manage/index': () => import('@/features/products/manage'),
    'projects/index': () => import('@/features/projects'),
    'reports/center/index': () => import('@/features/reports/center'),
    'reports/settings/index': () => import('@/features/reports/settings'),
    'reports/templates/index': () => import('@/features/reports/templates'),
    'system/dept/index': () => import('@/features/system/dept'),
    'system/files/index': () => import('@/features/system/files'),
    'system/dict/index': () => import('@/features/system/dict'),
    'system/menu/index': () => import('@/features/system/menu'),
    'system/post/index': () => import('@/features/system/post'),
    'system/role/index': () => import('@/features/system/role'),
    'system/user/index': () => import('@/features/system/user'),
    'thermal/calc/index': () => import('@/features/thermal/calc'),
  })

const LAZY_COMPONENTS: Readonly<
  Record<string, LazyExoticComponent<ComponentType>>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(MENU_COMPONENTS).map(([key, loader]) => [key, lazy(loader)])
  )
)

export const registeredComponentKeys: readonly string[] =
  Object.keys(MENU_COMPONENTS)

export function hasMenuComponent(key: string | null | undefined): boolean {
  return Boolean(
    key && Object.prototype.hasOwnProperty.call(MENU_COMPONENTS, key)
  )
}

export function resolveMenuComponent(
  key: string | null | undefined
): LazyExoticComponent<ComponentType> | null {
  if (!key || !Object.prototype.hasOwnProperty.call(LAZY_COMPONENTS, key)) {
    return null
  }
  return LAZY_COMPONENTS[key] ?? null
}
