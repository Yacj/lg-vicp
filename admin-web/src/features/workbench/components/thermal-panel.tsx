import type { WorkbenchThermal } from '@/types/workbench'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { formatCompactNumber, formatPercent } from '@/lib/workbench'
import { Badge } from '@/components/ui/badge'
import { Panel } from './panel'
import { PanelPlaceholder, PanelSkeleton } from './panel-state'

/**
 * 品牌单色系切片：主色逐级降低不透明度，和主题换色保持一致，
 * 不引入第二套图表色板。
 */
const SLICE_COLORS = [
  'var(--primary)',
  'color-mix(in oklab, var(--primary) 72%, var(--background))',
  'color-mix(in oklab, var(--primary) 48%, var(--background))',
  'color-mix(in oklab, var(--primary) 30%, var(--background))',
  'color-mix(in oklab, var(--primary) 16%, var(--background))',
] as const

export interface ThermalPanelProps {
  thermal: WorkbenchThermal | null
  loading?: boolean
  className?: string
}

/** 热工计算分布：按计算模式的环形图 + 合规率 */
export function ThermalPanel({
  thermal,
  loading = false,
  className,
}: ThermalPanelProps) {
  const items = (thermal?.byMode ?? [])
    .filter((item) => item.count > 0)
    .map((item) => ({ name: item.label, value: item.count }))
  const rateText = formatPercent(thermal?.compliantRate ?? null)
  const rateWarning =
    thermal?.compliantRate !== null &&
    thermal?.compliantRate !== undefined &&
    thermal.compliantRate < 0.6

  return (
    <Panel
      title='热工计算分布'
      description='按计算模式分布与合规率'
      className={className}
      actions={
        <>
          {thermal ? (
            <span className='tabular-nums'>
              共 {formatCompactNumber(thermal.total)} 次
            </span>
          ) : null}
          {rateText ? (
            <Badge variant={rateWarning ? 'warning' : 'success'}>
              合规率 {rateText}
            </Badge>
          ) : null}
        </>
      }
    >
      {loading ? (
        <PanelSkeleton />
      ) : items.length === 0 ? (
        <PanelPlaceholder
          message={
            thermal === null
              ? '当前没有热工模块查看权限，或该部分取数失败'
              : '还没有计算记录'
          }
        />
      ) : (
        /*
          容器必须是正方形：recharts 百分比半径以 min(宽, 高)/2 为基准，
          非正方形容器会让环缩水。w 取统一视觉区高度，环随卡片等比缩放。
        */
        <div className='flex min-h-0 flex-1 items-center gap-3 sm:gap-4'>
          <div className='aspect-square w-32 shrink-0 sm:w-(--workbench-insight-content)'>
            <ResponsiveContainer height='100%' width='100%'>
              <PieChart>
                <Pie
                  cx='50%'
                  cy='50%'
                  data={items}
                  dataKey='value'
                  innerRadius='45%'
                  nameKey='name'
                  outerRadius='76%'
                  paddingAngle={1}
                  stroke='var(--card)'
                  strokeWidth={2}
                >
                  {items.map((item, index) => (
                    <Cell
                      fill={SLICE_COLORS[index % SLICE_COLORS.length]}
                      key={item.name}
                    />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: 'var(--popover)',
                    border: '1px solid var(--split)',
                    borderRadius: 8,
                    boxShadow: 'var(--elevation-elevated)',
                    color: 'var(--foreground)',
                    fontSize: 12,
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          {/* 模式数量超出时只在卡内滚动，不把卡片顶高 */}
          <ul className='flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2 overflow-y-auto'>
            {items.map((item, index) => (
              <li
                className='flex min-w-0 items-center gap-2 text-sm'
                key={item.name}
              >
                <span
                  className='size-2 shrink-0 rounded-full'
                  style={{
                    background: SLICE_COLORS[index % SLICE_COLORS.length],
                  }}
                />
                <span className='truncate text-foreground'>{item.name}</span>
                <span className='ms-auto shrink-0 text-muted-foreground tabular-nums'>
                  {formatCompactNumber(item.value)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}
