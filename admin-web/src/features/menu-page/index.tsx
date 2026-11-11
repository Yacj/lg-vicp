import { Suspense, createElement } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { useMenuStore } from '@/stores/menu-store'
import { resolveMenuComponent } from '@/lib/component-registry'
import { findProjectedRoute } from '@/lib/route-resolution'
import { NotFoundError } from '@/features/errors/not-found-error'

/**
 * 动态菜单页面的渲染器。
 *
 * 路径 → 投影路由 → 组件 key → 白名单组件。任何一环缺失都渲染 404，
 * 不会因为后端配了前端没有的 component 就出现空白页。
 */
export function MenuPage() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const projection = useMenuStore((state) => state.projection)

  const route = projection
    ? findProjectedRoute(projection.routes, pathname)
    : null
  const Page = resolveMenuComponent(route?.componentKey)

  if (!Page) {
    return <NotFoundError />
  }

  return (
    <Suspense
      fallback={
        <div className='flex flex-1 items-center justify-center p-10 text-sm text-muted-foreground'>
          <Loader2 className='me-2 size-4 animate-spin' />
          加载中
        </div>
      }
    >
      {createElement(Page)}
    </Suspense>
  )
}
