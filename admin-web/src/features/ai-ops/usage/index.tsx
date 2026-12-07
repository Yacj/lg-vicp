import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { AiUsageDays, AiUsageSummary } from '@/types/ai-usage'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fetchAiUsageRecords, fetchAiUsageSummary } from '@/api/modules/ai-usage'
import { formatCompactNumber } from '@/lib/workbench'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard } from '@/components/layout/page'
import { formatDateTime, formatDuration } from '../lib/labels'

const PAGE_SIZE = 20
const RECORD_COLUMNS = 7

const RANGES: { days: AiUsageDays; label: string }[] = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
  { days: 0, label: '全部' },
]

const CHART_TOOLTIP = {
  background: 'var(--popover)',
  border: '1px solid var(--split)',
  borderRadius: 8,
  boxShadow: 'var(--elevation-elevated)',
  color: 'var(--foreground)',
  fontSize: 12,
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatExact(value: number): string {
  return value.toLocaleString('zh-CN')
}

function tokenSum(item: { tokensInput: number; tokensOutput: number }): number {
  return item.tokensInput + item.tokensOutput
}

function RangeSwitch({
  value,
  onChange,
}: {
  value: AiUsageDays
  onChange: (days: AiUsageDays) => void
}) {
  return (
    <div className='inline-flex rounded-md border border-input p-0.5'>
      {RANGES.map((option) => (
        <button
          key={option.days}
          type='button'
          className={cn(
            'rounded-sm px-2.5 py-1 text-xs',
            value === option.days
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
          onClick={() => onChange(option.days)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function MetricCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint: string
}) {
  return (
    <PageCard className='p-4'>
      <p className='text-sm leading-5 text-muted-foreground'>{label}</p>
      <p className='mt-1 text-2xl leading-8 font-semibold text-foreground tabular-nums'>
        {value}
      </p>
      <p className='mt-1 text-xs leading-5 text-muted-foreground'>{hint}</p>
    </PageCard>
  )
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className='flex h-64 items-center justify-center px-4 text-sm text-muted-foreground'>
      {message}
    </div>
  )
}

function DailyChart({ summary }: { summary: AiUsageSummary }) {
  const hasAnswers = summary.totals.answers > 0
  return (
    <PageCard className='flex flex-col'>
      <div className='flex items-center justify-between gap-3 px-4 py-3'>
        <h2 className='text-sm font-medium text-foreground'>每日 Token</h2>
        <span className='text-xs text-muted-foreground'>
          {summary.dailyNote ?? '输入与输出分开统计'}
        </span>
      </div>
      {hasAnswers ? (
        <div className='px-2 pb-4'>
          <div className='h-64'>
            <ResponsiveContainer height='100%' width='100%'>
              <BarChart
                data={summary.daily.map((item) => ({
                  ...item,
                  label: item.date.slice(5),
                }))}
                margin={{ bottom: 0, left: 4, right: 12, top: 8 }}
              >
                <CartesianGrid
                  stroke='var(--split)'
                  strokeDasharray='3 3'
                  vertical={false}
                />
                <XAxis
                  axisLine={false}
                  dataKey='label'
                  fontSize={12}
                  interval='preserveStartEnd'
                  minTickGap={24}
                  stroke='var(--fg-tertiary)'
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  fontSize={12}
                  stroke='var(--fg-tertiary)'
                  tickFormatter={(value) => formatCompactNumber(Number(value))}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP}
                  cursor={{ fill: 'var(--fill)' }}
                />
                <Bar
                  dataKey='tokensInput'
                  fill='var(--primary)'
                  name='输入'
                  radius={[2, 2, 0, 0]}
                />
                <Bar
                  dataKey='tokensOutput'
                  fill='var(--primary)'
                  fillOpacity={0.45}
                  name='输出'
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className='mt-2 flex h-5 items-center gap-4 px-2 text-xs text-muted-foreground'>
            <span className='inline-flex items-center gap-1.5'>
              <span className='size-2 rounded-sm bg-primary' />
              输入
            </span>
            <span className='inline-flex items-center gap-1.5'>
              <span className='size-2 rounded-sm bg-primary/45' />
              输出
            </span>
          </div>
        </div>
      ) : (
        <ChartEmpty message='这段时间还没有主回答' />
      )}
    </PageCard>
  )
}

function SceneChart({ summary }: { summary: AiUsageSummary }) {
  const useAnswers = summary.byScene.every((item) => tokenSum(item) === 0)
  const slices = summary.byScene
    .map((item) => ({
      ...item,
      value: useAnswers ? item.answers : tokenSum(item),
    }))
    .filter((item) => item.value > 0)
  const total = slices.reduce((sum, item) => sum + item.value, 0)

  return (
    <PageCard className='flex flex-col'>
      <div className='px-4 py-3'>
        <h2 className='text-sm font-medium text-foreground'>场景占比</h2>
      </div>
      {total === 0 ? (
        <ChartEmpty message='这段时间还没有可分组的回答' />
      ) : (
        <div className='flex flex-col gap-4 px-4 pb-4 lg:flex-row lg:items-center'>
          <div className='relative mx-auto h-56 w-full max-w-64'>
            <ResponsiveContainer height='100%' width='100%'>
              <PieChart>
                <Pie
                  data={slices}
                  dataKey='value'
                  innerRadius='62%'
                  nameKey='label'
                  outerRadius='88%'
                  paddingAngle={2}
                  stroke='var(--card)'
                >
                  {slices.map((item, index) => (
                    <Cell
                      key={item.scene}
                      fill='var(--primary)'
                      fillOpacity={Math.max(0.28, 1 - index * 0.12)}
                    />
                  ))}
                </Pie>
                <Tooltip contentStyle={CHART_TOOLTIP} />
              </PieChart>
            </ResponsiveContainer>
            <div className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center'>
              <span className='text-lg leading-6 font-semibold text-foreground tabular-nums'>
                {formatCompactNumber(
                  useAnswers ? summary.totals.answers : tokenSum(summary.totals)
                )}
              </span>
              <span className='text-xs text-muted-foreground'>
                {useAnswers ? '回答次数' : '总 Token'}
              </span>
            </div>
          </div>
          <ul className='min-w-0 flex-1 space-y-2'>
            {slices.map((item) => (
              <li
                key={item.scene}
                className='flex items-center justify-between gap-3 text-sm'
              >
                <span className='truncate text-foreground'>{item.label}</span>
                <span className='shrink-0 text-muted-foreground tabular-nums'>
                  {formatExact(item.answers)} 次 ·{' '}
                  {Math.round((item.value / total) * 1000) / 10}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </PageCard>
  )
}

/**
 * 平台 Token 用量。菜单页不重复渲染标题。
 * 数字只来自用量聚合接口，费用和缓存命中没有字段，页面不展示。
 */
export function AiUsagePage() {
  const navigate = useNavigate()
  const [days, setDays] = useState<AiUsageDays>(30)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const summaryQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => fetchAiUsageSummary(days, signal),
    queryKey: ['ai-usage-summary', days],
    staleTime: 60 * 1000,
  })

  const recordsQuery = useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchAiUsageRecords({ days, page, pageSize }, signal),
    queryKey: ['ai-usage-records', days, page, pageSize],
    staleTime: 60 * 1000,
  })

  const summary = summaryQuery.data
  const records = recordsQuery.data?.items ?? []
  const total = recordsQuery.data?.total ?? 0

  const changeDays = (next: AiUsageDays) => {
    setDays(next)
    setPage(1)
  }

  return (
    <Page className='gap-6'>
      <div className='flex justify-end'>
        <RangeSwitch value={days} onChange={changeDays} />
      </div>

      {summaryQuery.isPending && !summary ? (
        <div className='grid gap-4 md:grid-cols-3'>
          <Skeleton className='h-24' />
          <Skeleton className='h-24' />
          <Skeleton className='h-24' />
        </div>
      ) : summaryQuery.isError && !summary ? (
        <PageCard className='flex items-center justify-between gap-3 p-4'>
          <p className='text-sm text-muted-foreground'>
            {errorMessage(summaryQuery.error)}
          </p>
          <Button
            size='sm'
            variant='outline'
            onClick={() => void summaryQuery.refetch()}
          >
            重试
          </Button>
        </PageCard>
      ) : summary ? (
        <div className='grid gap-4 md:grid-cols-3'>
          <MetricCard
            hint={summary.note}
            label='回答次数'
            value={formatCompactNumber(summary.totals.answers)}
          />
          <MetricCard
            hint={summary.scope.label}
            label='输入 Token'
            value={formatCompactNumber(summary.totals.tokensInput)}
          />
          <MetricCard
            hint='推理 Token 已含在输出中，不另计'
            label='输出 Token'
            value={formatCompactNumber(summary.totals.tokensOutput)}
          />
        </div>
      ) : null}

      {summary ? (
        <div className='grid gap-4 xl:grid-cols-2'>
          <DailyChart summary={summary} />
          <SceneChart summary={summary} />
        </div>
      ) : null}

      <PageCard>
        <div className='px-4 py-3'>
          <h2 className='text-sm font-medium text-foreground'>按模型</h2>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>模型</TableHead>
              <TableHead className='w-28 text-right'>回答次数</TableHead>
              <TableHead className='w-32 text-right'>输入</TableHead>
              <TableHead className='w-32 text-right'>输出</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {summaryQuery.isPending && !summary ? (
              <DataTableSkeleton columnCount={4} rows={3} />
            ) : summaryQuery.isError && !summary ? (
              <DataTableState
                colSpan={4}
                description={errorMessage(summaryQuery.error)}
                variant='error'
                onRetry={() => void summaryQuery.refetch()}
              />
            ) : !summary || summary.byModel.length === 0 ? (
              <DataTableState
                colSpan={4}
                description='所选时间范围内没有主回答'
                title='暂无模型用量'
                variant='empty'
              />
            ) : (
              summary.byModel.map((item) => (
                <TableRow key={item.model ?? item.label}>
                  <TableCell className='font-medium'>{item.label}</TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatExact(item.answers)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatExact(item.tokensInput)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatExact(item.tokensOutput)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </PageCard>

      <PageCard>
        <div className='px-4 py-3'>
          <h2 className='text-sm font-medium text-foreground'>近期明细</h2>
        </div>
        <Table containerClassName='h-80 overflow-y-auto'>
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>时间</TableHead>
              <TableHead className='w-32'>场景</TableHead>
              <TableHead>模型</TableHead>
              <TableHead className='w-24 text-right'>输入</TableHead>
              <TableHead className='w-24 text-right'>输出</TableHead>
              <TableHead className='w-24 text-right'>耗时</TableHead>
              <TableHead className='w-16'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {recordsQuery.isPending && !recordsQuery.data ? (
              <DataTableSkeleton columnCount={RECORD_COLUMNS} rows={6} />
            ) : recordsQuery.isError ? (
              <DataTableState
                colSpan={RECORD_COLUMNS}
                description={errorMessage(recordsQuery.error)}
                variant='error'
                onRetry={() => void recordsQuery.refetch()}
              />
            ) : records.length === 0 ? (
              <DataTableState
                colSpan={RECORD_COLUMNS}
                description='所选时间范围内没有主回答'
                title='暂无明细'
                variant='empty'
              />
            ) : (
              records.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className='text-muted-foreground'>
                    {formatDateTime(item.createdAt)}
                  </TableCell>
                  <TableCell>{item.sceneLabel}</TableCell>
                  <TableCell className='max-w-48 truncate'>
                    {item.modelLabel}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatExact(item.tokenInput)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatExact(item.tokenOutput)}
                  </TableCell>
                  <TableCell className='text-right text-muted-foreground tabular-nums'>
                    {formatDuration(item.durationMs)}
                  </TableCell>
                  <TableCell>
                    <Button
                      size='inline'
                      variant='link'
                      onClick={() =>
                        void navigate({
                          href: `/ai-ops/conversations/${encodeURIComponent(item.conversationId)}`,
                        })
                      }
                    >
                      查看
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={recordsQuery.isFetching}
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>
    </Page>
  )
}

export default AiUsagePage
