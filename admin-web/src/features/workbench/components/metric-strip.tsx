import { cn } from '@/lib/utils'
import type { MetricView } from '@/lib/workbench'
import { Skeleton } from '@/components/ui/skeleton'
import { PageCard } from '@/components/layout/page'

function MetricCard({
  metric,
  onOpen,
}: {
  metric: MetricView
  onOpen: (path: string) => void
}) {
  const body = (
    <>
      <p className='text-sm leading-5 text-muted-foreground'>{metric.label}</p>
      <p
        className={cn(
          'mt-1 text-2xl leading-8 font-semibold tabular-nums',
          metric.tone === 'error' ? 'text-destructive' : 'text-foreground'
        )}
        title={metric.hint}
      >
        {metric.value}
      </p>
      <p className='mt-1 text-xs leading-5 text-muted-foreground'>
        {metric.secondaryText}
      </p>
    </>
  )

  if (!metric.clickable) {
    return (
      <PageCard className='p-4' title={metric.hint}>
        {body}
      </PageCard>
    )
  }

  return (
    <button
      className='rounded-lg text-start outline-none focus-visible:ring-2 focus-visible:ring-ring/40'
      type='button'
      title={metric.hint}
      onClick={() => onOpen(metric.path)}
    >
      <PageCard className='p-4 transition-colors hover:border-ring/60'>
        {body}
      </PageCard>
    </button>
  )
}

export interface MetricStripProps {
  metrics: readonly MetricView[]
  loading?: boolean
  onOpen: (path: string) => void
}

/** 核心指标：数据为空时整块不渲染，加载时保持四张骨架不跳动 */
export function MetricStrip({
  metrics,
  loading = false,
  onOpen,
}: MetricStripProps) {
  if (!loading && metrics.length === 0) {
    return null
  }

  return (
    <section
      aria-label='核心指标'
      className='grid gap-4 sm:grid-cols-2 xl:grid-cols-4'
    >
      {loading
        ? Array.from({ length: 4 }).map((_, index) => (
            <PageCard className='grid gap-2 p-4' key={index}>
              <Skeleton className='h-4 w-24' />
              <Skeleton className='h-7 w-20' />
              <Skeleton className='h-3 w-32' />
            </PageCard>
          ))
        : metrics.map((metric) => (
            <MetricCard key={metric.id} metric={metric} onOpen={onOpen} />
          ))}
    </section>
  )
}
