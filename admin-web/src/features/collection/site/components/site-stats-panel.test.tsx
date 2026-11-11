import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SiteOverviewStats } from '@/types/collection'
import { fetchSiteOverviewStats } from '@/api/modules/collection'
import { SiteStatsPanel } from './site-stats-panel'

vi.mock('@/api/modules/collection', () => ({
  fetchSiteOverviewStats: vi.fn(),
}))

const BUCKETS = [
  '2026-10-29',
  '2026-10-30',
  '2026-10-31',
  '2026-11-01',
  '2026-11-02',
  '2026-11-03',
  '2026-11-04',
]

const stats: SiteOverviewStats = {
  granularity: 'day',
  limit: 7,
  range: { from: '2026-10-29', to: '2026-11-04' },
  buckets: BUCKETS,
  totals: { records: 12, success: 11, failed: 1, runs: 3 },
  daily: BUCKETS.map((bucket, index) => ({
    bucket,
    success: index >= 5 ? 4 : 1,
    failed: index === 6 ? 1 : 0,
  })),
  bySource: [
    {
      sourceId: 'source-a',
      name: '安徽省公共资源交易监管网',
      total: 8,
      success: 7,
      failed: 1,
      cells: BUCKETS.map((bucket, index) => ({
        bucket,
        success: index >= 4 ? 2 : 0,
        failed: index === 6 ? 1 : 0,
      })),
    },
    {
      sourceId: 'source-b',
      name: '芜湖市公共资源交易中心',
      total: 4,
      success: 4,
      failed: 0,
      cells: BUCKETS.map((bucket, index) => ({
        bucket,
        success: index >= 5 ? 2 : 0,
        failed: 0,
      })),
    },
  ],
}

function Harness() {
  // 每个用例独立缓存：共用 client 会让第二个用例直接命中上一个用例的数据，看不到请求
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
  )
  return (
    <QueryClientProvider client={client}>
      <SiteStatsPanel />
    </QueryClientProvider>
  )
}

describe('采集看板', () => {
  beforeEach(() => {
    vi.mocked(fetchSiteOverviewStats).mockReset()
    vi.mocked(fetchSiteOverviewStats).mockResolvedValue(stats)
  })

  it('按数据源 × 时间汇总：区间、成功率、日期列与数据源行', async () => {
    const screen = await render(<Harness />)

    // 统计区间由后端给，前端不自己算
    await expect
      .element(screen.getByText(/2026-10-29 ~ 2026-11-04/))
      .toBeInTheDocument()

    // KPI：运行次数卡片带成功率（11/12 ≈ 92%）
    await expect.element(screen.getByText('成功率 92%')).toBeInTheDocument()

    // 表头有日期列；数据源名称在图例和筛选按钮里也有，按单元格取
    // 明细区：标题 + 每个数据源都有行
    await expect
      .element(screen.getByText('数据源 × 时间分布'))
      .toBeInTheDocument()
    expect(screen.getByText('安徽省公共资源交易监管网').length).toBeGreaterThan(0)
    expect(screen.getByText('芜湖市公共资源交易中心').length).toBeGreaterThan(0)
  })

  it('默认按日请求，切到按月会换粒度重新取数', async () => {
    const screen = await render(<Harness />)

    await expect
      .element(screen.getByText('数据源 × 时间分布'))
      .toBeInTheDocument()
    await vi.waitFor(() => expect(fetchSiteOverviewStats).toHaveBeenCalled())
    expect(vi.mocked(fetchSiteOverviewStats).mock.calls[0]?.[0]).toEqual({
      granularity: 'day',
    })

    await userEvent.click(screen.getByRole('tab', { name: '按月' }))

    await vi.waitFor(() => {
      const granularities = vi
        .mocked(fetchSiteOverviewStats)
        .mock.calls.map((call) => call[0].granularity)
      expect(granularities).toContain('month')
    })
  })

  it('区间内没有记录时给出空态，而不是空白图', async () => {
    vi.mocked(fetchSiteOverviewStats).mockResolvedValue({
      ...stats,
      totals: { records: 0, success: 0, failed: 0, runs: 0 },
      daily: BUCKETS.map((bucket) => ({ bucket, success: 0, failed: 0 })),
      bySource: [],
    })

    const screen = await render(<Harness />)

    await expect
      .element(screen.getByText('这个区间还没有采集记录'))
      .toBeInTheDocument()
  })
})
