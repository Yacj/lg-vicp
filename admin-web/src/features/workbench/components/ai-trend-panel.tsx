import type { WorkbenchAiUsage } from '@/types/workbench'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatCompactNumber } from '@/lib/workbench'
import { Panel } from './panel'
import { PanelPlaceholder, PanelSkeleton } from './panel-state'

export interface AiTrendPanelProps {
  aiUsage: WorkbenchAiUsage | null
  loading?: boolean
  className?: string
}

/** AI 使用趋势：新增会话与 AI 回答双线，配色取主题主色，避免引入第二套色板 */
export function AiTrendPanel({
  aiUsage,
  loading = false,
  className,
}: AiTrendPanelProps) {
  const items = aiUsage?.items ?? []
  const totals = aiUsage?.totals
  const hasData = items.length > 0

  return (
    <Panel
      title='AI 使用趋势'
      description='新增会话与 AI 回答数'
      className={className}
      actions={
        totals ? (
          <span className='tabular-nums'>
            会话 {formatCompactNumber(totals.conversations)} · 回答{' '}
            {formatCompactNumber(totals.answers)}
          </span>
        ) : null
      }
    >
      {loading ? (
        <PanelSkeleton />
      ) : !hasData ? (
        <PanelPlaceholder
          message={
            aiUsage === null
              ? '当前没有 AI 会话查看权限，或该部分取数失败'
              : '这段时间还没有 AI 会话'
          }
        />
      ) : (
        /* 图例先占固定高度，图表吃掉剩余空间，图例永不被挤压 */
        <div className='flex min-h-0 flex-1 flex-col'>
          <div className='min-h-0 flex-1'>
            <ResponsiveContainer height='100%' width='100%'>
              <LineChart
                data={items.map((item) => ({
                  answers: item.answers,
                  conversations: item.conversations,
                  date: item.date.slice(5),
                }))}
                margin={{ bottom: 0, left: -12, right: 8, top: 8 }}
              >
                <CartesianGrid
                  stroke='var(--split)'
                  strokeDasharray='3 3'
                  vertical={false}
                />
                <XAxis
                  axisLine={false}
                  dataKey='date'
                  fontSize={12}
                  interval='preserveStartEnd'
                  minTickGap={28}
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
                  cursor={{ stroke: 'var(--split)' }}
                />
                <Line
                  dataKey='conversations'
                  dot={false}
                  name='新增会话'
                  stroke='var(--primary)'
                  strokeWidth={2}
                  type='monotone'
                />
                <Line
                  dataKey='answers'
                  dot={false}
                  name='AI 回答'
                  stroke='var(--primary)'
                  strokeDasharray='4 3'
                  strokeOpacity={0.45}
                  strokeWidth={2}
                  type='monotone'
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className='mt-2 flex h-5 shrink-0 items-center gap-4 text-xs text-muted-foreground'>
            <span className='inline-flex items-center gap-1.5'>
              <span className='h-0.5 w-4 rounded-full bg-primary' />
              新增会话
            </span>
            <span className='inline-flex items-center gap-1.5'>
              <span className='h-0 w-4 border-t border-dashed border-primary/50' />
              AI 回答
            </span>
          </div>
        </div>
      )}
    </Panel>
  )
}
