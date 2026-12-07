import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import { fetchUserStats } from '@/api/modules/users'
import { formatCompactNumber } from '@/lib/workbench'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PageCard } from '@/components/layout/page'

const STATS_DAYS = 30

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '用户统计加载失败'
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <PageCard className='p-4'>
      <p className='text-sm leading-5 text-muted-foreground'>{label}</p>
      <p className='mt-1 text-2xl leading-8 font-semibold text-foreground tabular-nums'>
        {value}
      </p>
    </PageCard>
  )
}

/** 用户管理顶部统计，固定近 30 天。登录指标是成功登录，不是页面访问。 */
export function UserStatsPanel() {
  const query = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => fetchUserStats(STATS_DAYS, signal),
    queryKey: ['system-user-stats', STATS_DAYS],
    staleTime: 60 * 1000,
  })
  const stats = query.data

  return (
    <div className='flex flex-col gap-4'>
      {query.isPending && !stats ? (
        <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
          <Skeleton className='h-20' />
          <Skeleton className='h-20' />
          <Skeleton className='h-20' />
          <Skeleton className='h-20' />
        </div>
      ) : query.isError && !stats ? (
        <PageCard className='flex items-center justify-between gap-3 p-4'>
          <p className='text-sm text-muted-foreground'>
            {errorMessage(query.error)}
          </p>
          <Button
            size='sm'
            variant='outline'
            onClick={() => void query.refetch()}
          >
            重试
          </Button>
        </PageCard>
      ) : stats ? (
        <div className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'>
          <StatCard
            label='新增用户'
            value={formatCompactNumber(stats.newUsers)}
          />
          <StatCard
            label='累计用户'
            value={formatCompactNumber(stats.totalUsers)}
          />
          <StatCard
            label='登录人数'
            value={formatCompactNumber(stats.loginUsers)}
          />
          <StatCard
            label='登录次数'
            value={formatCompactNumber(stats.loginCount)}
          />
        </div>
      ) : null}
    </div>
  )
}
