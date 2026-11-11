import type { CSSProperties } from 'react'
import type { WorkbenchSearchHeat } from '@/types/workbench'
import { cn } from '@/lib/utils'
import { formatCompactNumber, formatPercent, shareOfMax } from '@/lib/workbench'
import { Badge } from '@/components/ui/badge'
import { Panel } from './panel'
import { PanelPlaceholder, PanelSkeleton } from './panel-state'

/** 摘要口径：5 行 × 32px + 4 × 10px 间距 = 200px，落在统一视觉区 208px 内 */
const SEARCH_HEAT_LIMIT = 5

export interface SearchHeatPanelProps {
  searchHeat: WorkbenchSearchHeat | null
  loading?: boolean
  className?: string
}

function shortenQuery(query: string): string {
  const text = query.trim()
  return text.length > 14 ? `${text.slice(0, 14)}…` : text
}

/** 知识检索热度：高频查询 Top 5 + 零结果占比 */
export function SearchHeatPanel({
  searchHeat,
  loading = false,
  className,
}: SearchHeatPanelProps) {
  const top = searchHeat?.top ?? []
  const max = top.reduce((value, item) => Math.max(value, item.count), 0)
  const zeroRateText = formatPercent(searchHeat?.zeroResultRate ?? null)
  const zeroRateWarning = (searchHeat?.zeroResultRate ?? 0) >= 0.3

  return (
    <Panel
      title='知识检索热度'
      description='高频查询 Top 5'
      className={className}
      actions={
        <>
          {searchHeat ? (
            <span className='tabular-nums'>
              近 30 天 {formatCompactNumber(searchHeat.total)} 次
            </span>
          ) : null}
          {zeroRateText ? (
            <Badge variant={zeroRateWarning ? 'warning' : 'secondary'}>
              零结果 {zeroRateText}
            </Badge>
          ) : null}
        </>
      }
    >
      {loading ? (
        <PanelSkeleton />
      ) : top.length === 0 ? (
        <PanelPlaceholder
          message={
            searchHeat === null
              ? '当前没有检索日志查看权限，或该部分取数失败'
              : '这段时间还没有检索记录'
          }
        />
      ) : (
        <ol className='grid min-h-0 flex-1 content-start gap-2.5'>
          {top.slice(0, SEARCH_HEAT_LIMIT).map((item) => {
            const ratio = shareOfMax(item.count, max)
            return (
              <li className='grid gap-1.5' key={item.query}>
                <div className='flex items-baseline justify-between gap-3'>
                  <span
                    className='truncate text-sm leading-5 text-foreground'
                    title={item.query}
                  >
                    {shortenQuery(item.query)}
                  </span>
                  <span className='shrink-0 text-xs text-muted-foreground tabular-nums'>
                    {formatCompactNumber(item.count)}
                  </span>
                </div>
                <div className='h-1.5 w-full overflow-hidden rounded-full bg-fill'>
                  <div
                    className={cn(
                      'h-full w-(--bar) rounded-full bg-primary',
                      ratio === 0 && 'w-0'
                    )}
                    style={
                      {
                        '--bar': `${Math.max(ratio * 100, 2)}%`,
                      } as CSSProperties
                    }
                  />
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Panel>
  )
}
