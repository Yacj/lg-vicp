import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Loader2, RefreshCw } from 'lucide-react'
import {
  fetchWorkbenchInsights,
  fetchWorkbenchOverview,
} from '@/api/modules/workbench'
import { useAuthStore } from '@/stores/auth-store'
import { useMenuStore } from '@/stores/menu-store'
import { hasMenuComponent } from '@/lib/component-registry'
import { findProjectedRoute } from '@/lib/route-resolution'
import { cn } from '@/lib/utils'
import {
  buildMetricViews,
  buildTimeline,
  describeUnavailable,
  formatTodayLabel,
  greetingOf,
} from '@/lib/workbench'
import { Button } from '@/components/ui/button'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { ActivityTimeline } from './components/activity-timeline'
import { AiTrendPanel } from './components/ai-trend-panel'
import { MetricStrip } from './components/metric-strip'
import { SearchHeatPanel } from './components/search-heat-panel'
import { ThermalPanel } from './components/thermal-panel'

const INSIGHTS_DAYS = 30 as const

/**
 * 工作台：静态首页（不入后端菜单，侧栏入口由 `lib/local-menus.ts` 提供）。
 *
 * 数据规则照旧版：
 * - 分区为 null 表示无权限或该部分取数失败，不渲染、不当 0；
 * - 路由不可达的条目只展示数据，不给点击；
 * - 首屏失败才整页报错，刷新失败保留旧数据。
 */
export function Workbench() {
  const user = useAuthStore((state) => state.user)
  const projection = useMenuStore((state) => state.projection)
  const navigate = useNavigate()

  const overviewQuery = useQuery({
    queryFn: ({ signal }) => fetchWorkbenchOverview(signal),
    queryKey: ['workbench-overview'],
    staleTime: 60 * 1000,
  })

  const insightsQuery = useQuery({
    queryFn: ({ signal }) => fetchWorkbenchInsights(INSIGHTS_DAYS, signal),
    queryKey: ['workbench-insights', INSIGHTS_DAYS],
    staleTime: 60 * 1000,
  })

  /** 只跳真实可达的路径：静态首页、项目详情、已登记组件的动态菜单页 */
  const canNavigate = useCallback(
    (path: string) => {
      if (path === '/' || /^\/project\/[^/]+$/.test(path)) {
        return true
      }
      const route = projection
        ? findProjectedRoute(projection.routes, path)
        : null
      return Boolean(route && hasMenuComponent(route.componentKey))
    },
    [projection]
  )

  const openPath = useCallback(
    (path: string) => {
      const detail = /^\/project\/([^/]+)$/.exec(path)
      if (detail?.[1]) {
        void navigate({ params: { id: detail[1] }, to: '/project/$id' })
        return
      }
      if (path === '/') {
        void navigate({ to: '/' })
        return
      }
      void navigate({
        params: { _splat: path.replace(/^\//, '') },
        to: '/$',
      })
    },
    [navigate]
  )

  const overview = overviewQuery.data ?? null
  const insights = insightsQuery.data ?? null

  const metrics = useMemo(
    () => buildMetricViews(overview, canNavigate),
    [canNavigate, overview]
  )

  const timelineRows = useMemo(
    () => buildTimeline(overview?.recent.items ?? null, canNavigate),
    [canNavigate, overview]
  )

  const timelineUnavailable =
    overview !== null && overview.recent.items === null

  const unavailable = describeUnavailable([
    ...(overview?.unavailable ?? []),
    ...(insights?.unavailable ?? []),
  ])

  const refreshing = overviewQuery.isFetching || insightsQuery.isFetching
  const refreshAll = () => {
    void overviewQuery.refetch()
    void insightsQuery.refetch()
  }

  const hasInsightPanel = Boolean(
    insights?.aiUsage || insights?.searchHeat || insights?.thermal
  )
  const insightsPending = insightsQuery.isPending

  /** 分区为 null（无权限/取数失败）时整张卡不渲染，栅格按实际张数取 */
  const showAi = insightsPending || Boolean(insights?.aiUsage)
  const showHeat = insightsPending || Boolean(insights?.searchHeat)
  const showThermal = insightsPending || Boolean(insights?.thermal)
  const panelCount = Number(showAi) + Number(showHeat) + Number(showThermal)

  /** 只有三张齐全时才在 lg 用两列并让第三张跨满整行，避免半格空洞 */
  const insightGridClass =
    panelCount === 3
      ? 'grid-cols-1 lg:grid-cols-2 xl:grid-cols-3'
      : panelCount === 2
        ? 'grid-cols-1 lg:grid-cols-2'
        : 'grid-cols-1'
  const trailingSpanClass =
    panelCount === 3 ? 'lg:col-span-2 xl:col-span-1' : undefined

  const now = new Date()
  const displayName = user?.displayName?.trim() || '管理员'

  return (
    <Page>
      <PageHeader
        title={`${greetingOf(now.getHours())}，${displayName}`}
        actions={
          <Button disabled={refreshing} variant='outline' onClick={refreshAll}>
            {refreshing ? <Loader2 className='animate-spin' /> : <RefreshCw />}
            刷新
          </Button>
        }
      >
        <p className='mt-1 text-sm leading-5 text-muted-foreground'>
          {formatTodayLabel(now)}
        </p>
      </PageHeader>

      {overviewQuery.isError ? (
        <PageCard className='grid justify-items-start gap-3 p-6'>
          <div>
            <p className='text-sm font-medium text-foreground'>
              工作台数据加载失败
            </p>
            <p className='mt-1 text-sm text-muted-foreground'>
              首屏指标获取失败，请检查网络后重试。
            </p>
          </div>
          <Button
            variant='outline'
            onClick={() => void overviewQuery.refetch()}
          >
            重新加载
          </Button>
        </PageCard>
      ) : (
        <>
          <MetricStrip
            loading={overviewQuery.isPending}
            metrics={metrics}
            onOpen={openPath}
          />

          {unavailable.length > 0 && (
            <p className='text-xs leading-5 text-warning'>
              部分数据未能加载：{unavailable.join('、')}
            </p>
          )}

          {insightsQuery.isError ? (
            <PageCard className='flex flex-wrap items-center justify-between gap-3 p-4'>
              <div>
                <p className='text-sm font-medium text-foreground'>
                  分析面板加载失败
                </p>
                <p className='mt-1 text-sm text-muted-foreground'>
                  AI 使用趋势、检索热度与热工分布获取失败。
                </p>
              </div>
              <Button
                variant='outline'
                onClick={() => void insightsQuery.refetch()}
              >
                重试
              </Button>
            </PageCard>
          ) : insightsPending || hasInsightPanel ? (
            <div className={cn('grid min-w-0 gap-4', insightGridClass)}>
              {showAi && (
                <AiTrendPanel
                  aiUsage={insights?.aiUsage ?? null}
                  loading={insightsPending}
                />
              )}
              {showHeat && (
                <SearchHeatPanel
                  loading={insightsPending}
                  searchHeat={insights?.searchHeat ?? null}
                />
              )}
              {showThermal && (
                <ThermalPanel
                  className={trailingSpanClass}
                  loading={insightsPending}
                  thermal={insights?.thermal ?? null}
                />
              )}
            </div>
          ) : (
            <PageCard className='p-4'>
              <p className='text-sm text-muted-foreground'>
                当前账号没有 AI 会话、检索日志或热工计算的查看权限
              </p>
            </PageCard>
          )}

          <ActivityTimeline
            loading={overviewQuery.isPending}
            rows={timelineRows}
            unavailable={timelineUnavailable}
            onOpen={openPath}
          />
        </>
      )}
    </Page>
  )
}

export default Workbench
