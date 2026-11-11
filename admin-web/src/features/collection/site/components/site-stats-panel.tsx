import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type {
  SiteOverviewStats,
  SiteStatsCell,
  SiteStatsGranularity,
} from '@/types/collection'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Loader2 } from 'lucide-react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fetchSiteOverviewStats } from '@/api/modules/collection'
import { cn } from '@/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageCard } from '@/components/layout/page'
import { ListState } from '@/components/list-state'

/** 每条数据源一根色；超过 5 个再循环，颜色只用于区分，不承载业务含义 */
/** 图例圆点用 Token 类名，避免内联样式 */
const SERIES_DOT = [
  'bg-(--chart-1)',
  'bg-(--chart-2)',
  'bg-(--chart-3)',
  'bg-(--chart-4)',
  'bg-(--chart-5)',
]

/** 图表最多单独画几个数据源，其余合并成「其他」 */
const MAX_SERIES = 5
/** 下拉里「全部」的哨兵值，避免和空字符串语义混在一起 */
const ALL_SOURCES = '__all__'
const SOURCE_OPTIONS_ALL = [{ value: ALL_SOURCES, label: '全部数据源' }]

const SERIES_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
]

const GRANULARITY_OPTIONS: Array<{
  value: SiteStatsGranularity
  label: string
}> = [
  { value: 'day', label: '按日' },
  { value: 'month', label: '按月' },
  { value: 'year', label: '按年' },
]

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '统计数据加载失败，请稍后重试'
}

/** 桶标签缩短：2026-11-04 → 11-04，2026-11 → 26-11，2026 → 2026 */
function shortBucket(
  bucket: string,
  granularity: SiteStatsGranularity
): string {
  if (granularity === 'day') return bucket.slice(5)
  if (granularity === 'month') return bucket.slice(2)
  return bucket
}

/**
 * 热力分级：色块只能落在几档静态类名上（不拼 `bg-primary/${x}`，也不用内联样式），
 * 0 条用底色，有失败优先标红。
 */
const HEAT_LEVELS = [
  { label: '0', className: 'bg-fill' },
  { label: '1-2', className: 'bg-primary/15' },
  { label: '3-5', className: 'bg-primary/35' },
  { label: '6-10', className: 'bg-primary/60' },
  { label: '10+', className: 'bg-primary' },
]

function heatLevel(success: number): number {
  if (success <= 0) return 0
  if (success < 3) return 1
  if (success < 6) return 2
  if (success < 11) return 3
  return 4
}

/** 数据源 × 时间的一个色块，悬停给原始数字 */
function HeatCell({ cell }: { cell: SiteStatsCell }) {
  const level = heatLevel(cell.success)
  const empty = cell.success === 0 && cell.failed === 0
  return (
    <div
      className={cn(
        'mx-auto h-6 w-full min-w-6 rounded-sm',
        // 0 条也留一层浅底色：否则整行空白，看不出网格
        HEAT_LEVELS[level]!.className,
        cell.failed > 0 && 'bg-destructive/50'
      )}
      title={
        empty
          ? `${cell.bucket}｜无采集`
          : `${cell.bucket}｜成功 ${cell.success}${
              cell.failed > 0 ? ` · 失败 ${cell.failed}` : ''
            }`
      }
    />
  )
}

/** 明细表单元格：成功 / 失败都显示，0 不占视觉 */
function CellValue({ success, failed }: { success: number; failed: number }) {
  if (success === 0 && failed === 0) {
    return <span className='text-fg-tertiary'>—</span>
  }
  return (
    <span className='tabular-nums'>
      <span className='text-foreground'>{success}</span>
      {failed > 0 ? (
        <span className='text-destructive'> / {failed}</span>
      ) : null}
    </span>
  )
}

/**
 * 采集统计看板：按日/月/年 × 数据源统计采集条数。
 *
 * 口径与后端一致：所有数字都在同一个时间窗内，不再出现「总数全量、趋势近 N 天」的错位。
 */
export function SiteStatsPanel() {
  const [granularity, setGranularity] = useState<SiteStatsGranularity>('day')
  const [selectedSource, setSelectedSource] = useState<string>('')

  const statsQuery = useQuery({
    queryFn: ({ signal }) => fetchSiteOverviewStats({ granularity }, signal),
    queryKey: ['collection-site-stats', granularity],
  })

  const stats = statsQuery.data ?? null

  const visibleSources = useMemo(() => {
    if (!stats) return []
    return selectedSource
      ? stats.bySource.filter((row) => row.sourceId === selectedSource)
      : stats.bySource
  }, [stats, selectedSource])

  /**
   * 图表最多画 5 个数据源：再多颜色会重复、柱子也挤在一起，
   * 后面的一律合并成「其他 N 个数据源」；要看单个源就改上面的筛选。
   */
  const chart = useMemo(() => {
    if (!stats) {
      return {
        data: [],
        series: [] as Array<{
          key: string
          name: string
          fill: string
          dot: string
        }>,
      }
    }
    const head = visibleSources.slice(0, MAX_SERIES)
    const tail = visibleSources.slice(MAX_SERIES)
    const series = head.map((source, index) => ({
      key: source.sourceId,
      name: source.name,
      fill: SERIES_COLORS[index % SERIES_COLORS.length]!,
      dot: SERIES_DOT[index % SERIES_DOT.length]!,
    }))
    if (tail.length > 0) {
      series.push({
        key: 'other',
        name: `其他 ${tail.length} 个数据源`,
        fill: 'var(--muted-foreground)',
        dot: 'bg-muted-foreground',
      })
    }
    const data = stats.buckets.map((bucket, index) => {
      const row: Record<string, string | number> = {
        bucket,
        标签: shortBucket(bucket, stats.granularity),
      }
      for (const source of head) {
        row[source.sourceId] = source.cells[index]?.success ?? 0
      }
      if (tail.length > 0) {
        row.other = tail.reduce(
          (sum, source) => sum + (source.cells[index]?.success ?? 0),
          0
        )
      }
      row['失败'] = stats.daily[index]?.failed ?? 0
      return row
    })
    return { data, series }
  }, [stats, visibleSources])

  const successRate =
    stats && stats.totals.records > 0
      ? Math.round((stats.totals.success / stats.totals.records) * 100)
      : null

  return (
    <div className='flex flex-col gap-4'>
      <PageCard className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-sm font-medium'>采集趋势</span>
          <span className='text-xs text-muted-foreground tabular-nums'>
            {stats
              ? `${stats.range.from} ~ ${stats.range.to}`
              : '统计区间加载中'}
          </span>
          {statsQuery.isFetching ? (
            <Loader2 className='size-3 animate-spin text-muted-foreground' />
          ) : null}
        </div>
        {/* 粒度用标签栏而不是三个描边按钮：和页面级「采集记录 / 统计看板」同一套视觉语言 */}
        <Tabs
          value={granularity}
          onValueChange={(value) =>
            setGranularity(value as SiteStatsGranularity)
          }
        >
          <TabsList className='h-8'>
            {GRANULARITY_OPTIONS.map((option) => (
              <TabsTrigger
                className='px-2.5 text-xs'
                key={option.value}
                value={option.value}
              >
                {option.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </PageCard>

      {statsQuery.isPending ? (
        <PageCard>
          <div className='flex h-40 items-center justify-center text-sm text-muted-foreground'>
            <Loader2 className='me-2 size-4 animate-spin' />
            正在汇总采集数据…
          </div>
        </PageCard>
      ) : statsQuery.isError ? (
        <PageCard>
          <ListState
            description={errorMessage(statsQuery.error)}
            variant='error'
            onRetry={() => void statsQuery.refetch()}
          />
        </PageCard>
      ) : !stats ? null : stats.totals.records === 0 ? (
        <PageCard>
          <ListState
            description='换个时间粒度，或先执行一次采集'
            title='这个区间还没有采集记录'
            variant='empty'
          />
        </PageCard>
      ) : (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <MetricCard label='采集记录' value={stats.totals.records} />
            <MetricCard
              label='成功'
              value={stats.totals.success}
              tone='success'
            />
            <MetricCard
              label='失败'
              value={stats.totals.failed}
              tone={stats.totals.failed > 0 ? 'destructive' : 'muted'}
            />
            <MetricCard
              label='运行次数'
              hint={successRate === null ? undefined : `成功率 ${successRate}%`}
              value={stats.totals.runs}
            />
          </div>

          <PageCard className='flex flex-col gap-3 p-4'>
            <div className='flex flex-wrap items-baseline justify-between gap-2'>
              <h2 className='text-sm font-medium'>各数据源采集量</h2>
              <span className='text-xs text-muted-foreground'>
                堆叠为成功条数，红色折线为失败条数
              </span>
            </div>
            <div className='h-64 w-full'>
              <ResponsiveContainer height='100%' width='100%'>
                <ComposedChart
                  data={chart.data}
                  margin={{ bottom: 0, left: -16, right: 8, top: 8 }}
                >
                  <CartesianGrid
                    stroke='var(--split)'
                    strokeDasharray='3 3'
                    vertical={false}
                  />
                  <XAxis
                    axisLine={false}
                    dataKey='标签'
                    fontSize={12}
                    interval='preserveStartEnd'
                    minTickGap={24}
                    stroke='var(--fg-tertiary)'
                    tickLine={false}
                    tickMargin={6}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    fontSize={12}
                    stroke='var(--fg-tertiary)'
                    tickLine={false}
                    width={44}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--popover)',
                      border: '1px solid var(--split)',
                      borderRadius: 8,
                      boxShadow: 'var(--elevation-elevated)',
                      color: 'var(--foreground)',
                      fontSize: 12,
                    }}
                    cursor={{ fill: 'var(--fill)' }}
                  />
                  {chart.series.map((item, index) => (
                    <Bar
                      dataKey={item.key}
                      fill={item.fill}
                      key={item.key}
                      name={item.name}
                      maxBarSize={56}
                      radius={
                        index === chart.series.length - 1 ? [3, 3, 0, 0] : 0
                      }
                      stackId='success'
                    />
                  ))}
                  <Line
                    dataKey='失败'
                    dot={false}
                    name='失败'
                    stroke='var(--destructive)'
                    strokeDasharray='4 3'
                    strokeWidth={2}
                    type='monotone'
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground'>
              {chart.series.map((item) => (
                <span
                  className='inline-flex items-center gap-1.5'
                  key={item.key}
                >
                  <span className={cn('size-2 rounded-sm', item.dot)} />
                  <span className='line-clamp-1'>{item.name}</span>
                </span>
              ))}
              <span className='inline-flex items-center gap-1.5'>
                <span className='h-0 w-4 border-t border-dashed border-destructive' />
                失败
              </span>
            </div>
          </PageCard>

          <PageCard className='flex flex-col overflow-hidden p-0'>
            <div className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-3'>
              <div className='flex flex-wrap items-baseline gap-2'>
                <h2 className='text-sm font-medium'>数据源 × 时间分布</h2>
                <span className='text-xs text-muted-foreground'>
                  色块越深采集越多，悬停看具体条数
                </span>
              </div>
              <Select
                items={SOURCE_OPTIONS_ALL.concat(
                  stats.bySource.map((source) => ({
                    value: source.sourceId,
                    label: source.name,
                  }))
                )}
                value={selectedSource || ALL_SOURCES}
                onValueChange={(next) =>
                  setSelectedSource(
                    String(next) === ALL_SOURCES ? '' : String(next)
                  )
                }
              >
                <SelectTrigger
                  aria-label='筛选数据源'
                  className='max-w-56'
                  size='sm'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_SOURCES}>全部数据源</SelectItem>
                  {stats.bySource.map((source) => (
                    <SelectItem key={source.sourceId} value={source.sourceId}>
                      {source.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='overflow-x-auto px-2 py-2'>
              <table className='w-full border-collapse text-xs'>
                <thead>
                  <tr className='text-muted-foreground'>
                    <th className='sticky inset-s-0 z-1 bg-card px-2 py-2 text-start font-medium whitespace-nowrap'>
                      数据源
                    </th>
                    {stats.buckets.map((bucket) => (
                      <th
                        className='px-1 py-2 text-center text-[11px] font-medium whitespace-nowrap'
                        key={bucket}
                      >
                        {shortBucket(bucket, stats.granularity)}
                      </th>
                    ))}
                    <th className='px-2 py-2 text-end font-medium whitespace-nowrap'>
                      合计
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSources.map((source) => (
                    <tr className='border-t border-split' key={source.sourceId}>
                      <td className='sticky inset-s-0 z-1 max-w-56 truncate bg-card px-2 py-2 text-start text-foreground'>
                        {source.name}
                      </td>
                      {source.cells.map((cell) => (
                        <td className='px-1 py-1.5' key={cell.bucket}>
                          <HeatCell cell={cell} />
                        </td>
                      ))}
                      <td className='px-2 py-2 text-end font-medium whitespace-nowrap'>
                        <CellValue
                          failed={source.failed}
                          success={source.success}
                        />
                      </td>
                    </tr>
                  ))}
                  <tr className='border-t border-split text-muted-foreground'>
                    <td className='sticky inset-s-0 z-1 bg-card px-2 py-2 text-start whitespace-nowrap'>
                      合计
                    </td>
                    {stats.daily.map((cell) => (
                      <td className='px-1 py-1.5' key={cell.bucket}>
                        <HeatCell cell={cell} />
                      </td>
                    ))}
                    <td className='px-2 py-2 text-end whitespace-nowrap'>
                      <CellValue
                        failed={stats.totals.failed}
                        success={stats.totals.success}
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className='flex items-center gap-2 border-t border-split px-4 py-2 text-xs text-muted-foreground'>
              <span>少</span>
              {HEAT_LEVELS.map((level) => (
                <span
                  className={cn('size-3 rounded-sm', level.className)}
                  key={level.label}
                />
              ))}
              <span>多</span>
              <span className='ms-3 inline-flex items-center gap-1.5'>
                <span className='size-3 rounded-sm bg-destructive/50' />
                有失败
              </span>
            </div>
          </PageCard>
        </>
      )}
    </div>
  )
}

function MetricCard({
  label,
  value,
  hint,
  tone = 'muted',
}: {
  label: string
  value: number
  hint?: string
  tone?: 'muted' | 'success' | 'destructive'
}) {
  return (
    <PageCard className='flex flex-col gap-1 px-4 py-3'>
      <span className='text-xs text-muted-foreground'>{label}</span>
      <span
        className={cn(
          'text-2xl leading-8 font-medium tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'destructive' && 'text-destructive',
          tone === 'muted' && 'text-foreground'
        )}
      >
        {value}
      </span>
      {hint ? <span className='text-xs text-fg-tertiary'>{hint}</span> : null}
    </PageCard>
  )
}

export type { SiteOverviewStats }
