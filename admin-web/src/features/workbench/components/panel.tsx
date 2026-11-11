import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { PageCard } from '@/components/layout/page'

export interface PanelProps {
  title: string
  description?: string
  /** 标题右侧的统计摘要 */
  actions?: ReactNode
  children: ReactNode
  className?: string
  contentClassName?: string
}

/** 工作台面板外壳：标题 + 说明 + 右侧摘要 + 内容区，统一白卡片样式 */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  contentClassName,
}: PanelProps) {
  return (
    <PageCard className={cn('flex min-w-0 flex-col', className)}>
      <header className='flex flex-wrap items-start justify-between gap-2 border-b border-split px-4 py-3'>
        <div className='min-w-0'>
          <h2 className='text-sm leading-5 font-semibold text-foreground'>
            {title}
          </h2>
          {description ? (
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className='flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            {actions}
          </div>
        ) : null}
      </header>
      {/*
        内容区固定统一视觉区高度：三张分析卡在任何断点都等高，
        加载态、空态与有数据态之间切换不跳动。
        用 min-h 而非 h，卡片被 grid 拉伸时多出的高度由内容区吸收。
      */}
      <div
        className={cn(
          'flex min-h-(--workbench-insight-body) min-w-0 flex-1 flex-col p-4',
          contentClassName
        )}
      >
        {children}
      </div>
    </PageCard>
  )
}
