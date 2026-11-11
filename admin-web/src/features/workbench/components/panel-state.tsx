import { Skeleton } from '@/components/ui/skeleton'

/**
 * 工作台分析卡的统一占位态。
 *
 * 三张卡（AI 趋势 / 检索热度 / 热工分布）的加载骨架与空态都走这里，
 * 用 `flex-1` 吃满 `Panel` 内容盒，保证「加载中 / 无数据 / 有数据」三态严格同高，
 * 切换时不出现高度跳动。
 */
export function PanelPlaceholder({ message }: { message: string }) {
  return (
    <p className='flex min-h-0 flex-1 items-center justify-center px-4 text-center text-sm leading-6 text-muted-foreground'>
      {message}
    </p>
  )
}

export function PanelSkeleton() {
  return <Skeleton className='min-h-0 flex-1' />
}
