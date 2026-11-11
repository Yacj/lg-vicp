import { useState } from 'react'
import type { TimelineRow } from '@/lib/workbench'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageCard } from '@/components/layout/page'
import { ActivityActorFeed } from './activity-actor-feed'
import { ActivityDayFeed } from './activity-day-feed'

type FeedView = 'timeline' | 'people'

export interface ActivityTimelineProps {
  rows: readonly TimelineRow[]
  loading?: boolean
  /** 后端返回 items === null：三路都无权限 */
  unavailable?: boolean
  onOpen: (path: string) => void
}

/**
 * 最近动态：视图外壳。
 *
 * - 时间轴：按天分组 + 卡内滚动，页面不再随条数增长被拉长；
 * - 按人：同一操作人的动态聚合成一行，用户变多后仍然可扫读。
 *
 * 两个视图共用同一滚动区高度，切换不跳动；视图选择属于临时交互状态，留在组件内。
 */
export function ActivityTimeline({
  rows,
  loading = false,
  unavailable = false,
  onOpen,
}: ActivityTimelineProps) {
  const [view, setView] = useState<FeedView>('timeline')

  return (
    <PageCard className='flex min-w-0 flex-col'>
      <Tabs
        className='flex min-h-0 flex-1 flex-col gap-0'
        value={view}
        onValueChange={(value) => setView(value as FeedView)}
      >
        <header className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-2.5'>
          <div className='min-w-0'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              最近动态
            </h2>
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              项目、报告与系统操作按时间倒序
            </p>
          </div>
          <TabsList className='h-8 shrink-0'>
            <TabsTrigger className='px-2.5 text-xs' value='timeline'>
              时间轴
            </TabsTrigger>
            <TabsTrigger className='px-2.5 text-xs' value='people'>
              按人
            </TabsTrigger>
          </TabsList>
        </header>

        <TabsContent className='min-h-0 flex-1 p-4' value='timeline'>
          <ActivityDayFeed
            loading={loading}
            onOpen={onOpen}
            rows={rows}
            unavailable={unavailable}
          />
        </TabsContent>
        <TabsContent className='min-h-0 flex-1 p-4' value='people'>
          <ActivityActorFeed
            loading={loading}
            onOpen={onOpen}
            rows={rows}
            unavailable={unavailable}
          />
        </TabsContent>
      </Tabs>
    </PageCard>
  )
}
