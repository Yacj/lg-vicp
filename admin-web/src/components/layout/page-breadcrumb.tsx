import { Fragment } from 'react'
import { Link, useRouterState, type LinkProps } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { resolveBreadcrumbs } from '@/lib/breadcrumb'
import { useMenuStore } from '@/stores/menu-store'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'

type PageBreadcrumbProps = {
  /** 末级名称覆盖（详情页传实体名）；不传时按菜单/静态表兜底 */
  tail?: string | null
  className?: string
}

/**
 * 全局面包屑：由 `PageHeader` 默认渲染，页面不手写。
 *
 * 数据来自后端原始菜单树 + 静态表（见 `lib/breadcrumb.ts`），
 * 解析不出结果时整块不渲染，不会出现只有「首页」的空条。
 */
export function PageBreadcrumb({ tail, className }: PageBreadcrumbProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const menus = useMenuStore((state) => state.routers)
  const items = resolveBreadcrumbs({ menus, pathname, tail })

  if (items.length < 2) {
    return null
  }

  return (
    <Breadcrumb className={cn('min-w-0', className)}>
      <BreadcrumbList className='gap-1 text-xs sm:gap-1.5'>
        {items.map((item, index) => {
          const isLast = index === items.length - 1
          // 移动端收起中间层，保留「首页 / 父级 / 当前页」
          const collapsed = items.length > 3 && index > 0 && index < items.length - 2
          return (
            <Fragment key={`${item.title}-${index}`}>
              {index > 0 ? (
                <BreadcrumbSeparator
                  className={cn('[&>svg]:size-3', collapsed && 'hidden sm:block')}
                />
              ) : null}
              <BreadcrumbItem className={cn(collapsed && 'hidden sm:inline-flex')}>
                {isLast ? (
                  <BreadcrumbPage className='truncate'>{item.title}</BreadcrumbPage>
                ) : item.href ? (
                  <BreadcrumbLink asChild>
                    <Link to={item.href as LinkProps['to']}>{item.title}</Link>
                  </BreadcrumbLink>
                ) : (
                  <span className='text-muted-foreground'>{item.title}</span>
                )}
              </BreadcrumbItem>
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
