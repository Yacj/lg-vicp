import type { ReportListViewItem } from '@/utils/aiReportTask'
import assert from 'node:assert/strict'
import { test as nodeTest } from 'node:test'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import ReportListCard from './ReportListCard.vue'

async function render(status: string, publishedAt?: string | null) {
  const item: ReportListViewItem = { id: 'report', title: '历史技术报告', reportType: 'technical_scheme', status, createdAt: '2026-10-14', project: null, publishedAt }
  return renderToString(createSSRApp({ render: () => h(ReportListCard, { item }) }))
}

nodeTest('历史报告卡只保留标题与日期，不堆叠生成/审核/发布状态文案', async () => {
  for (const status of ['QUEUED', 'GENERATING', 'FAILED', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']) {
    const html = await render(status)
    for (const text of ['历史技术报告', '2026-10-14']) assert.ok(html.includes(text), text)
    for (const text of ['报告已进入生成队列', '正在生成报告', '报告生成失败', '审核中', '审核通过', '审核未通过', '未发布', '已发布']) assert.ok(!html.includes(text), text)
  }
  assert.ok(!(await render('APPROVED', '2026-10-14')).includes('已发布'))
  assert.ok(!(await render('APPROVED', null)).includes('未发布'))
})
