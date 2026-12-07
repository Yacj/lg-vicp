import * as React from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { PageBreadcrumb } from './page-breadcrumb'

/**
 * 页面外壳：流体撑满，不提供最大宽度配置（AGENTS 第 4 节）。
 */
function Page({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='page'
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-4 p-4',
        className
      )}
      {...props}
    />
  )
}

type PageHeaderBack = {
  /** 返回目标名称，用于 tooltip 与无障碍名称，例如「返回项目列表」 */
  label: string
  onClick: () => void
}

type PageHeaderProps = {
  title: React.ReactNode
  actions?: React.ReactNode
  className?: string
  children?: React.ReactNode
  /**
   * 详情页返回：标题左侧的 ghost 图标箭头。
   * 返回属于导航，不放进 `actions`——右侧只保留业务操作，避免和「删除」这类不可逆按钮相邻。
   */
  back?: PageHeaderBack
  /** 末级面包屑名称，详情页传实体名；不传时按菜单树 / 静态表解析 */
  breadcrumbTail?: string | null
  /** 关闭面包屑（首页、全屏页等） */
  breadcrumb?: boolean
}

/**
 * 页面标题区：面包屑独占一行，下一行是标题 + 主操作，不套卡片。
 * 面包屑由 `PageBreadcrumb` 全局派生，页面无需自己写；无结果时不占位。
 * 标题下方不放描述文字（AGENTS.md 第 4 节「标题下方不加描述文字」）。
 */
function PageHeader({
  title,
  actions,
  className,
  children,
  back,
  breadcrumbTail,
  breadcrumb = true,
}: PageHeaderProps) {
  return (
    <div
      data-slot='page-header'
      className={cn(
        'flex flex-wrap items-start justify-between gap-3',
        className
      )}
    >
      {/* {breadcrumb ? (
        <PageBreadcrumb className='w-full' tail={breadcrumbTail} />
      ) : null} */}
      <div className='flex min-w-0 items-start gap-1.5'>
        {back ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={back.label}
                  className='-ms-2 size-7 shrink-0 text-muted-foreground'
                  size='icon'
                  variant='ghost'
                  onClick={back.onClick}
                />
              }
            >
              <ArrowLeft />
            </TooltipTrigger>
            <TooltipContent side='bottom'>{back.label}</TooltipContent>
          </Tooltip>
        ) : null}
        <div className='min-w-0'>
          <h1 className='text-xl leading-7 font-semibold tracking-tight text-foreground'>
            {title}
          </h1>
          {children}
        </div>
      </div>
      {actions ? (
        <div className='flex flex-wrap items-center gap-2'>{actions}</div>
      ) : null}
    </div>
  )
}

/**
 * 列表主操作：放在表格卡片内部左上角。
 * 卡片自己留白，这里不再画通栏分隔线；没有主操作时不要渲染空条。
 */
function PageToolbar({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='page-toolbar'
      className={cn(
        'flex flex-wrap items-center justify-start gap-2',
        className
      )}
      {...props}
    />
  )
}

/**
 * 页面内容块：白卡片 + 1px 浅边（不加阴影），筛选、表格、详情区块统一用它。
 */
function PageCard({ className, ...props }: React.ComponentProps<'section'>) {
  return (
    <section
      data-slot='page-card'
      className={cn(
        'rounded-lg border bg-card',
        className
      )}
      {...props}
    />
  )
}

export { Page, PageHeader, PageToolbar, PageCard }
