import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type {
  SiteRecord,
  SiteRecordDetail,
  SiteTaskListItem,
} from '@/types/collection'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import {
  createSiteTask,
  deleteSiteRecords,
  deleteSiteTask,
  fetchSiteRecord,
  fetchSiteRecords,
  fetchSiteOverviewStats,
  fetchSiteTasks,
  reviewSiteRecords,
} from '@/api/modules/collection'
import { useAuthStore } from '@/stores/auth-store'
import CollectionSitePage from './index'

vi.mock('@/components/layout/page-breadcrumb', () => ({
  PageBreadcrumb: () => null,
}))

vi.mock('@/api/modules/collection', () => ({
  createSiteTask: vi.fn(),
  deleteSiteRecord: vi.fn(),
  deleteSiteTask: vi.fn(),
  deleteSiteRecords: vi.fn(),
  reviewSiteRecords: vi.fn(),
  fetchSiteRecord: vi.fn(),
  fetchSiteOverviewStats: vi.fn(),
  fetchSiteRecords: vi.fn(),
  fetchSiteTasks: vi.fn(),
  runEnabledSiteTasks: vi.fn(),
  runSiteTask: vi.fn(),
  updateSiteTask: vi.fn(),
}))

const task: SiteTaskListItem = {
  id: 'task-1',
  name: '安徽省公共资源交易中心',
  sourceUrl: 'https://ggzy.ah.gov.cn/kyqcr/list',
  remark: null,
  skillMarkdown: '关键词：土地、出让、土地位置、土地用途',
  enabled: true,
  frequency: 'DAILY',
  nextRunAt: null,
  aiQueryEnabled: false,
  aiSummaryEnabled: false,
  visibility: 'PRIVATE',
  limits: {},
  createdById: 'user-1',
  createdByName: '管理员',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  lastCollectedAt: '2026-11-02T01:00:00.000Z',
  lastRunAt: '2026-11-02T01:00:00.000Z',
  latestTaskId: 'run-task-1',
  latestTaskStatus: 'COMPLETED',
  latestRun: {
    id: 'run-1',
    taskId: 'run-task-1',
    sourceId: 'task-1',
    status: 'COMPLETED',
    currentUrl: null,
    discoveredCount: 12,
    processedCount: 12,
    successCount: 10,
    failedCount: 2,
    duplicateCount: 1,
    errorMessage: null,
    cancelRequestedAt: null,
    retryOfRunId: null,
    startedAt: '2026-11-02T01:00:00.000Z',
    finishedAt: '2026-11-02T01:05:00.000Z',
  },
  startedAt: '2026-11-02T01:00:00.000Z',
  finishedAt: '2026-11-02T01:05:00.000Z',
  recordTotal: 9,
}

const record: SiteRecord = {
  id: 'record-1',
  taskId: 'task-1',
  runId: 'run-1',
  title: '芜湖市鸠江区某地块国有建设用地使用权出让公告',
  url: 'https://ggzy.ah.gov.cn/kyqcr/detail/1',
  publishedAt: '2026-11-01T02:00:00.000Z',
  collectedAt: '2026-11-02T01:03:00.000Z',
  summary: '出让位于鸠江区的地块，土地用途为工业用地。',
  contentHash: null,
  version: 1,
  runStatus: 'SUCCESS',
  failureReason: null,
  reviewStatus: 'UNREVIEWED',
  visibility: 'PRIVATE',
  httpStatus: 200,
  keywords: ['土地', '出让', '土地用途'],
  taskName: '安徽省公共资源交易中心',
}

const detail: SiteRecordDetail = {
  ...record,
  // 贴近真实采集结果：面包屑 + 重复标题 + 段落 + 页脚控件混在同一串纯文本里
  contentText: [
    '安徽省发展改革委',
    '全国公共资源交易服务平台',
    '出让公告',
    '芜湖市鸠江区某地块国有建设用地使用权出让公告（鸠自然资规告字〔2026〕26号）',
    '公告时间： 2026-11-01 09:30:00',
    '根据国家有关法律、法规规定，经鸠江区人民政府批准，决定以挂牌方式出让 1 宗地块的国有建设用地使用权。',
    '一、出让地块的基本情况',
    '土地位置：鸠江区某路东侧',
    '土地用途：工业用地',
    '原文链接',
  ].join('\n'),
  keywords: ['土地', '出让', '土地用途'],
  rawData: null,
  // 数据源开启「AI 识别摘要」后，后端会带回模型摘要与关键词命中信息
  aiSummary: {
    summary:
      '鸠江区公开出让一宗工业用地，公告编号鸠自然资规告字〔2026〕26号，挂牌出让 1 宗地块。',
    findings: [
      { keyword: '土地位置', value: '鸠江区某路东侧' },
      { keyword: '土地用途', value: '工业用地' },
    ],
    model: 'deepseek-chat',
  },
  sourceType: 'COLLECTED_WEB',
  reviewed: false,
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})

function Harness() {
  return (
    <QueryClientProvider client={queryClient}>
      <CollectionSitePage />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  useAuthStore.setState({
    permissions: [
      'system:collection:list',
      'system:collection:auto:create',
      'system:collection:auto:update',
      'system:collection:manual:create',
      'system:collection:record:list',
      'system:collection:record:review',
      'system:collection:record:remove',
      'system:collection:auto:remove',
    ],
    isSuperAdmin: false,
    user: { id: 'user-1' } as never,
  })
  vi.mocked(fetchSiteTasks).mockResolvedValue({
    items: [task],
    page: 1,
    pageSize: 100,
    total: 1,
  })
  vi.mocked(fetchSiteRecords).mockResolvedValue({
    items: [record],
    page: 1,
    pageSize: 10,
    total: 1,
  })
  vi.mocked(fetchSiteRecord).mockResolvedValue(detail)
  vi.mocked(createSiteTask).mockResolvedValue(task)
  vi.mocked(deleteSiteRecords).mockResolvedValue({ deleted: 1 })
  vi.mocked(deleteSiteTask).mockResolvedValue({ deleted: true, records: 9 })
  vi.mocked(reviewSiteRecords).mockResolvedValue({
    updated: 1,
    ids: [record.id],
  })
})

describe('网站采集页', () => {
  it('按真实字段渲染记录卡片：标题、摘要、命中关键词、来源与分页文案', async () => {
    const screen = await render(<Harness />)

    await expect
      .element(screen.getByRole('heading', { name: '网站采集' }))
      .toBeInTheDocument()
    await expect.element(screen.getByText(record.title)).toBeInTheDocument()
    await expect.element(screen.getByText(record.summary!)).toBeInTheDocument()
    await expect.element(screen.getByText('土地用途')).toBeInTheDocument()
    await expect
      .element(screen.getByText('来源：安徽省公共资源交易中心'))
      .toBeInTheDocument()
    await expect
      .element(screen.getByText('共 1 条采集记录'))
      .toBeInTheDocument()
    await expect.element(screen.getByText(/最近一次采集/)).toBeInTheDocument()
  })

  it('点「查看详情」打开抽屉并补出正文', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: '查看详情' }))

    await expect
      .element(screen.getByText(/土地位置：鸠江区某路东侧/))
      .toBeInTheDocument()
    // AI 摘要标记 + 「按关键词找到了什么」
    await expect.element(screen.getByText('AI 生成')).toBeInTheDocument()
    await expect.element(screen.getByText('关键词命中信息')).toBeInTheDocument()
    await expect.element(screen.getByText('鸠江区某路东侧')).toBeInTheDocument()
  })

  it('「配置数据源」弹窗列出数据源与其关键词、频率', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))

    await expect
      .element(screen.getByRole('heading', { name: '数据源与技能配置' }))
      .toBeInTheDocument()
    await expect.element(screen.getByText('每天')).toBeInTheDocument()
    // 标题下的说明文字与左侧列表、底部统计都已去掉
    await expect
      .element(screen.getByRole('textbox', { name: '搜索数据源' }))
      .toBeInTheDocument()
    expect(screen.container.textContent).not.toContain('对当前企业成员生效')
    await expect
      .element(screen.getByRole('dialog'))
      .not.toHaveTextContent('已启用 1')
  })

  it('搜索框按名称过滤数据源，无命中时给出空态', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    const search = screen.getByRole('textbox', { name: '搜索数据源' })

    await userEvent.type(search, '不存在的站点')
    await expect
      .element(screen.getByText('没有匹配的数据源'))
      .toBeInTheDocument()
  })

  it('新增数据源表单包含名称、地址、关键词与频率', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    await userEvent.click(screen.getByRole('button', { name: '新增数据源' }))

    await expect
      .element(screen.getByRole('textbox', { name: '网站名称' }))
      .toBeInTheDocument()
    await expect
      .element(screen.getByRole('textbox', { name: '网站地址' }))
      .toBeInTheDocument()
    await expect
      .element(screen.getByRole('textbox', { name: '采集关键词' }))
      .toBeInTheDocument()
    await expect
      .element(screen.getByRole('combobox', { name: '采集频率' }))
      .toBeInTheDocument()
  })

  it('新建时空备注不提交 remark 字段（新建接口不接受 null）', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    await userEvent.click(screen.getByRole('button', { name: '新增数据源' }))

    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站名称' }),
      '安徽省公共资源交易监管网'
    )
    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站地址' }),
      'https://ggzy.ah.gov.cn/kyqcr/list'
    )
    const keywordInput = screen.getByRole('textbox', { name: '采集关键词' })
    await userEvent.fill(keywordInput, '土地')
    await userEvent.keyboard('{Enter}')

    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(createSiteTask).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createSiteTask).mock.calls[0]?.[0]
    expect(payload).toMatchObject({
      name: '安徽省公共资源交易监管网',
      sourceUrl: 'https://ggzy.ah.gov.cn/kyqcr/list',
      skillMarkdown: '关键词：土地',
      enabled: true,
      frequency: 'MANUAL',
      // 默认关闭：不逐条调用模型
      aiSummaryEnabled: false,
    })
    expect(payload).not.toHaveProperty('remark')
  })

  it('填写分页与正文后生成的 skill 含分页指令', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    await userEvent.click(screen.getByRole('button', { name: '新增数据源' }))

    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站名称' }),
      '安徽省公共资源交易监管网'
    )
    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站地址' }),
      'https://ggzy.ah.gov.cn/kyqcr/list'
    )
    const keywordInput = screen.getByRole('textbox', { name: '采集关键词' })
    await userEvent.fill(keywordInput, '土地')
    await userEvent.keyboard('{Enter}')

    await userEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    await userEvent.fill(
      screen.getByRole('textbox', { name: '翻页地址' }),
      '/kyqcr/list?currentPage={page}'
    )
    await userEvent.fill(
      screen.getByRole('textbox', { name: '翻到第几页' }),
      '2'
    )
    await userEvent.fill(
      screen.getByRole('textbox', { name: '正文范围' }),
      '#crgg'
    )

    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(createSiteTask).toHaveBeenCalledTimes(1))
    const payload = vi.mocked(createSiteTask).mock.calls[0]?.[0]
    expect(payload?.skillMarkdown).toBe(
      [
        '关键词：土地',
        '分页：/kyqcr/list?currentPage={page}',
        '页数：2',
        '正文：#crgg',
      ].join('\n')
    )
  })
})

describe('采集记录审核与批量操作', () => {
  it('勾选记录后点「通过」，按 id 提交审核', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(
      screen.getByRole('checkbox', { name: /选择「芜湖市/ })
    )
    await expect
      .element(screen.getByText('已选 1 条 / 本页 1 条'))
      .toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '通过' }))

    await vi.waitFor(() =>
      expect(reviewSiteRecords).toHaveBeenCalledWith([record.id], 'REVIEWED')
    )
  })

  it('批量删除走确认框，确认后提交所选 id', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(
      screen.getByRole('checkbox', { name: /选择「芜湖市/ })
    )
    await userEvent.click(
      screen.getByRole('button', { name: '批量删除所选记录' })
    )
    await userEvent.click(screen.getByRole('button', { name: '删除' }))

    await vi.waitFor(() =>
      expect(deleteSiteRecords).toHaveBeenCalledWith([record.id])
    )
  })
})

describe('数据源删除', () => {
  it('先出告警行说明会连带删除采集记录，确认后才调用接口', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    await userEvent.click(
      screen.getByRole('button', {
        name: '删除数据源「安徽省公共资源交易中心」',
      })
    )

    await expect
      .element(screen.getByText(/会同时删除该数据源的/))
      .toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '确认删除' }))

    await vi.waitFor(() => expect(deleteSiteTask).toHaveBeenCalledWith(task.id))
  })
})

describe('AI 识别摘要开关', () => {
  it('默认关闭，打开后随表单提交 aiSummaryEnabled', async () => {
    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('button', { name: /配置数据源/ }))
    await userEvent.click(screen.getByRole('button', { name: '新增数据源' }))

    const toggle = screen.getByRole('switch', { name: /AI 识别摘要/ })
    await expect.element(toggle).toHaveAttribute('aria-checked', 'false')

    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站名称' }),
      '安徽省公共资源交易监管网'
    )
    await userEvent.fill(
      screen.getByRole('textbox', { name: '网站地址' }),
      'https://ggzy.ah.gov.cn/kyqcr/list'
    )
    const keywordInput = screen.getByRole('textbox', { name: '采集关键词' })
    await userEvent.fill(keywordInput, '土地')
    await userEvent.keyboard('{Enter}')

    await userEvent.click(toggle)
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    await vi.waitFor(() => expect(createSiteTask).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createSiteTask).mock.calls[0]?.[0]).toMatchObject({
      aiSummaryEnabled: true,
    })
  })
})

describe('统计看板入口', () => {
  it('顶部切到「统计看板」时展示看板，不再显示记录列表', async () => {
    vi.mocked(fetchSiteOverviewStats).mockResolvedValue({
      granularity: 'day',
      limit: 14,
      range: { from: '2026-10-22', to: '2026-11-04' },
      buckets: ['2026-11-04'],
      totals: { records: 0, success: 0, failed: 0, runs: 0 },
      daily: [{ bucket: '2026-11-04', success: 0, failed: 0 }],
      bySource: [],
    })

    const screen = await render(<Harness />)

    await userEvent.click(screen.getByRole('tab', { name: '统计看板' }))

    await expect
      .element(screen.getByText('这个区间还没有采集记录'))
      .toBeInTheDocument()
    // 记录列表的筛选区在看板下不应出现
    expect(screen.container.textContent).not.toContain('开始日期')
  })
})
