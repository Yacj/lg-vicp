import {
  confirmedReportBody,
  isInProgressReportStatus,
  isTerminalReportStatus,
  mapReportTaskStatus,
  REPORT_COMPLETED_MESSAGE,
  reportDetailPresentation,
  reportTaskTitle,
  shouldPollReportStatus,
} from './aiReportTask.ts'

let failed = 0
let passed = 0

function assert(condition: unknown, name: string) {
  if (condition) {
    passed += 1
    console.log(`ok  ${name}`)
    return
  }
  failed += 1
  console.error(`FAIL  ${name}`)
}

assert(mapReportTaskStatus('QUEUED') === 'QUEUED', 'QUEUED')
assert(mapReportTaskStatus('DRAFT') === 'QUEUED', 'DRAFT 视为进入队列')
assert(reportTaskTitle('QUEUED') === '报告已进入生成队列', 'QUEUED 文案')

assert(mapReportTaskStatus('GENERATING') === 'GENERATING', 'GENERATING')
assert(mapReportTaskStatus('PROCESSING') === 'GENERATING', '旧 PROCESSING 不闪失败')
assert(reportTaskTitle('GENERATING') === '正在生成报告…', 'GENERATING 文案')
assert(isInProgressReportStatus('GENERATING'), '内部 retry 保持生成中')
assert(shouldPollReportStatus('GENERATING'), '生成中继续轮询')
assert(mapReportTaskStatus('GENERATING') !== 'FAILED', '内部 retry 不展示失败')

assert(mapReportTaskStatus('READY') === 'READY', 'READY')
assert(mapReportTaskStatus('PENDING_REVIEW') === 'READY', '审核中仍视为已生成')
assert(reportTaskTitle('READY') === '报告已生成', 'READY 文案')
assert(REPORT_COMPLETED_MESSAGE === '报告已生成。', '聊天正文不塞报告全文')
assert(isTerminalReportStatus('READY'), 'READY 后停止轮询')

assert(mapReportTaskStatus('FAILED') === 'FAILED', 'FAILED')
assert(reportTaskTitle('FAILED') === '报告生成失败', 'FAILED 文案')
assert(isTerminalReportStatus('FAILED'), 'FAILED 后停止轮询，允许 retry')

assert(mapReportTaskStatus('QUEUED') === 'QUEUED', 'retry 后回到 QUEUED')
assert(mapReportTaskStatus('CANCELLED') === 'CANCELLED', 'CANCELLED')
assert(!shouldPollReportStatus('CANCELLED'), '页面退出后终态不再轮询')
assert(shouldPollReportStatus('QUEUED'), '页面回来后恢复 QUEUED 轮询')

const referenceView = reportDetailPresentation({ report: { id: 'reference-report', projectId: null, reportType: 'reference_scheme', status: 'READY' }, availableFormats: ['PDF'] } as any)
assert(referenceView.reference && !referenceView.formal, '参考PDF不展示正式方案确认状态')
assert(referenceView.canPreviewPdf && referenceView.pdfLabel === 'PDF 已就绪', '参考报告复用真实PDF预览入口')
const formalView = reportDetailPresentation({ report: { id: 'formal-report', projectId: null, reportType: 'technical_scheme', status: 'READY' }, availableFormats: ['PDF'] } as any)
assert(formalView.formal && !formalView.reference, '正式报告保持原有展示身份')

// 报告名称：只有客户真的填了才随请求发出去，否则交给后端按规则生成
const confirmedState = { conversationId: 'c1', stage: 'CONFIRMED', confirmedSnapshotId: 's1' } as any
assert(confirmedReportBody(confirmedState, 'c1')?.title === undefined, '不填名称时不传 title，由后端按规则生成')
assert(confirmedReportBody(confirmedState, 'c1', '  ')?.title === undefined, '空白名称按未填处理')
assert(confirmedReportBody(confirmedState, 'c1', ' 滨江花园外墙方案 ')?.title === '滨江花园外墙方案', '客户改过的名称去空白后随请求提交')
assert(confirmedReportBody({ ...confirmedState, stage: 'READY_TO_CONFIRM' }, 'c1', 'x') === null, '未确认方案仍不能生成报告')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed) {
  throw new Error(`aiReportTask tests failed: ${failed}`)
}
