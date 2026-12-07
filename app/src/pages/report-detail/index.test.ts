import type { ReportDetail } from '@/api/types'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test as nodeTest } from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { formatReportDate, reportTypeLabel } from '../../constants/reports'
import { reportResult } from '../../test/fixtures/report'
import * as reportTask from '../../utils/aiReportTask'

function fixture(status = 'READY', formats: ReportDetail['availableFormats'] = ['PDF']): ReportDetail {
  return { report: { ...reportResult().report, status }, project: null, sources: [], availableFormats: formats, task: null, solutionSnapshotId: 'snapshot-1' }
}

async function render(detail: ReportDetail | null, options: { platform?: string, status?: string, error?: string, pageId?: string } = {}) {
  const load: Array<(options: Record<string, string>) => void> = []
  let resourceContext: (() => { id: string }) | undefined
  const show: Array<() => void> = []
  const hide: Array<() => void> = []
  const mounted: Array<() => void> = []
  const hashListeners = new Set<() => void>()
  const browserWindow = { location: { hash: `#/pages/report-detail/index?id=${options.pageId ?? 'report-1'}` }, addEventListener: (_name: string, listener: () => void) => hashListeners.add(listener), removeEventListener: (_name: string, listener: () => void) => hashListeners.delete(listener) }
  const actions: string[] = []
  const signs: string[] = []
  const removed: string[] = []
  const backs: string[] = []
  const dialogs: string[] = []
  const buttons: Array<{ label: string, click: () => Promise<void> }> = []
  const sheetButtons: Array<{ label: string, click: () => void }> = []
  const resource = { detail: vue.ref(detail), status: vue.ref(options.status ?? 'success'), errorMessage: vue.ref(options.error ?? ''), refreshing: vue.ref(false), retrying: vue.ref(false), start: async () => {}, stop: () => actions.push('stop'), reset: () => {}, refresh: async () => {}, retry: async () => false }
  const source = readFileSync(new URL('./index.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source)
  const compiled = compileScript(descriptor, { id: 'report-detail-test', inlineTemplate: true, templateOptions: { compilerOptions: { isCustomElement: tag => ['view', 'text'].includes(tag) } } }).content
  const exports: Record<string, any> = {}
  const modules: Record<string, any> = {
    '@/components/FileKindIcon.vue': { default: vue.defineComponent({ render: () => null }) },
    '@/components/PdfPagesViewer.vue': { default: vue.defineComponent({ render: () => null }) },
    '@/components/report/ReportSharePanel.vue': { default: vue.defineComponent({ render: () => null }) },
    'vue': { ...vue, onMounted: (callback: () => void) => mounted.push(callback) },
    '@/api/modules/reports': { reportApi: {
      getArtifactPreviewUrl: () => ({ send: async () => {
        signs.push('preview')
        return { data: { url: 'fixture-preview', expiresIn: 60 } }
      } }),
      getArtifactDownloadUrl: () => ({ send: async () => {
        signs.push('download')
        return { data: { url: 'fixture-download', expiresIn: 60 } }
      } }),
      remove: (id: string) => ({ send: async () => {
        removed.push(id)
        return { data: { message: '报告已删除' } }
      } }),
    } },
    '@/composables/useAuthGate': { useAuthGate: () => ({ requireLogin: () => true }) },
    '@/composables/useBackNavigation': { useBackNavigation: () => ({ goBack: () => backs.push('back') }) },
    '@/composables/useReportDetail': { useReportDetail: (context: () => { id: string }) => {
      resourceContext = context
      return resource
    } },
    '@/constants/reports': { formatReportDate, reportTypeLabel },
    '@/store/auth': { useAuthStore: () => ({ user: { id: 'user-1' } }) },
    '@/store/reportTypes': { useReportTypeStore: () => ({ ensureLoaded: async () => {} }) },
    '@/services/platform': { getPlatformInfo: () => ({ platform: options.platform ?? 'h5' }) },
    '@/services/files/openOriginalFile': { openOriginalFile: async (input: { getUrl: () => Promise<unknown>, mode: string }) => {
      actions.push(input.mode)
      await input.getUrl()
    } },
    '@/utils/aiReportTask': reportTask,
  }
  runInNewContext(ts.transpileModule(compiled, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports,
    window: browserWindow,
    URLSearchParams,
    require: (id: string) => modules[id] ?? {},
    definePage: () => {},
    useRoute: () => ({ query: { id: 'report-1' }, params: {} }),
    useRouter: () => ({ push: () => {} }),
    useGlobalToast: () => ({ error: () => {}, success: () => {} }),
    useGlobalDialog: () => ({ confirm: (options: { title?: string, success?: () => void }) => {
      dialogs.push(options.title ?? '')
      options.success?.()
    } }),
    onLoad: (callback: (options: Record<string, string>) => void) => {
      load.push(callback)
      callback({ id: options.pageId ?? 'report-1' })
    },
    onShow: (callback: () => void) => show.push(callback),
    onHide: (callback: () => void) => hide.push(callback),
    onUnload: () => {},
    onShareAppMessage: () => {},
  })
  const app = vue.createSSRApp(exports.default)
  const text = (nodes: vue.VNode[]): string => nodes.map(node => typeof node.children === 'string' ? node.children : Array.isArray(node.children) ? text(node.children as vue.VNode[]) : '').join('')
  app.component('wd-button', vue.defineComponent({ setup(_props, { attrs, slots }) {
    return () => {
      const children = slots.default?.() ?? []
      buttons.push({ label: text(children).trim(), click: attrs.onClick as () => Promise<void> })
      return vue.h('button', attrs, children)
    }
  } }))
  app.component('wd-action-sheet', vue.defineComponent({ setup(_props, { attrs }) {
    return () => vue.h('div', ((attrs.actions as Array<{ name: string }>) ?? []).map((action) => {
      sheetButtons.push({ label: action.name, click: () => (attrs.onSelect as ((event: unknown) => void) | undefined)?.({ item: action }) })
      return vue.h('button', {}, action.name)
    }))
  } }))
  for (const name of ['wd-navbar', 'wd-icon', 'wd-loading'])
    app.component(name, { render() { return vue.h('div') } })
  const html = await renderToString(app)
  return { html, buttons, sheetButtons, dialogs, removed, backs, show, hide, actions, signs, load, reportId: () => resourceContext?.().id, mount: () => mounted.forEach(callback => callback()), hashChange: (hash: string) => {
    browserWindow.location.hash = hash
    hashListeners.forEach(listener => listener())
  } }
}

nodeTest('PDF 为主体：无冗余状态面板，关联项目仅一处入口；生成中、失败与审核态明确区分', async () => {
  const ready = await render(fixture())
  for (const label of ['下载 PDF']) assert.ok(ready.html.includes(label), label)
  for (const label of ['PDF 已就绪', '已保存你确认的方案', '未发布', '未关联项目']) assert.ok(!ready.html.includes(label), label)
  assert.equal(ready.sheetButtons.filter(button => button.label === '关联项目').length, 1)
  const missing = await render(fixture('READY', []))
  assert.ok(missing.html.includes('PDF 尚未生成或文件已失效'))
  assert.ok(!missing.html.includes('下载 PDF'))
  const pending = await render({ ...fixture('GENERATING', []), task: { id: 'task', status: 'ACTIVE', progress: 35, errorMessage: null } })
  for (const label of ['正在生成报告', '35%', '正在等待生成']) assert.ok(pending.html.includes(label), label)
  const failed = await render({ ...fixture('FAILED', []), report: { ...fixture().report, status: 'FAILED', errorMessage: '模板已失效' } })
  assert.ok(failed.html.includes('重新生成'))
  assert.ok(failed.html.includes('模板已失效'))
  for (const [status, label] of [['PENDING_REVIEW', '审核中'], ['APPROVED', '审核通过'], ['REJECTED', '审核未通过']]) {
    const view = await render(fixture(status))
    assert.ok(view.html.includes(label))
    assert.ok(!view.html.includes('重新生成'))
  }
  const published = await render({ ...fixture('APPROVED'), report: { ...fixture('APPROVED').report, publishedAt: '2026-10-14' } })
  assert.ok(published.html.includes('审核通过'))
  assert.ok(!published.html.includes('已发布'))
})

nodeTest('旧 AI/历史技术 JSON 章节保持展示，权限失败只展示后端原因', async () => {
  for (const reportType of ['ai_conversation', 'technical_scheme']) {
    const old = await render({ ...fixture('READY', []), solutionSnapshotId: null, report: { ...fixture().report, reportType, contentJson: { summary: '旧摘要', sections: [{ heading: '旧章节', content: '旧内容' }], risks: ['旧风险'], disclaimer: '旧免责声明' } } })
    for (const label of ['旧摘要', '旧章节', '旧内容', '旧风险', '旧免责声明']) assert.ok(old.html.includes(label), label)
  }
  const denied = await render(null, { status: 'error', error: '报告尚未发布或无权查看' })
  assert.ok(denied.html.includes('报告尚未发布或无权查看'))
  assert.ok(!denied.html.includes('预览 PDF'))
})

nodeTest('H5主体内嵌预览，菜单只签发下载；App/微信正文打开预览、菜单下载 PDF', async () => {
  for (const platform of ['h5', 'app', 'mp-weixin']) {
    const page = await render(fixture(), { platform })
    page.show.forEach(callback => callback())
    if (platform === 'h5') {
      page.sheetButtons.find(button => button.label === '下载 PDF')!.click()
    }
    else {
      await page.buttons.find(button => button.label === '打开 PDF')!.click()
      page.sheetButtons.find(button => button.label === '下载 PDF')!.click()
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(page.signs, platform === 'h5' ? ['download'] : ['preview', 'download'])
    assert.deepEqual(page.actions, platform === 'h5' ? ['download'] : ['preview', 'download'])
    page.hide.forEach(callback => callback())
    assert.equal(page.actions.at(-1), 'stop')
  }
})

nodeTest('删除报告需二次确认，成功后返回上一页', async () => {
  const page = await render(fixture())
  page.show.forEach(callback => callback())
  page.sheetButtons.find(button => button.label === '删除报告')!.click()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(page.dialogs, ['删除报告'])
  assert.deepEqual(page.removed, ['report-1'])
  assert.deepEqual(page.backs, ['back'])
})

nodeTest('分享入口只在能给出公开链接且有 PDF 时出现', async () => {
  for (const platform of ['h5', 'mp-weixin']) {
    const page = await render(fixture(), { platform })
    assert.ok(page.sheetButtons.some(button => button.label === '分享 PDF'), platform)
  }
  // App 端拿不到 H5 站点地址，给不出可打开的公开链接。
  const native = await render(fixture(), { platform: 'app' })
  assert.ok(!native.sheetButtons.some(button => button.label === '分享 PDF'))
  const missing = await render(fixture('READY', []))
  assert.ok(!missing.sheetButtons.some(button => button.label === '分享 PDF'))
})

nodeTest('有 PDF 时文字内容默认收起，没有 PDF 时它就是正文直接展开', async () => {
  const withContent = {
    ...fixture('READY', ['PDF']),
    solutionSnapshotId: null,
    report: { ...fixture().report, reportType: 'ai_conversation', contentJson: { summary: '对话摘要', sections: [{ heading: '核对内容', content: '整体法25mm' }] } },
  }
  const collapsed = await render(withContent)
  assert.ok(collapsed.html.includes('报告文字内容'))
  assert.ok(!collapsed.html.includes('整体法25mm'))
  const expanded = await render({ ...withContent, availableFormats: [] })
  assert.ok(expanded.html.includes('对话摘要'))
  assert.ok(expanded.html.includes('整体法25mm'))
})

nodeTest('同路径打开第二份报告以本次onLoad为准，不复用全局旧query；缺ID不回退旧报告', async () => {
  const page = await render(fixture(), { pageId: 'report-two' })
  assert.equal(page.reportId(), 'report-two')
  page.load.forEach(callback => callback({ id: 'report-three' }))
  await vue.nextTick()
  assert.equal(page.reportId(), 'report-three')
  page.load.forEach(callback => callback({}))
  await vue.nextTick()
  assert.equal(page.reportId(), '')
})

nodeTest('H5浏览器同页切换query没有onLoad时也切换真实报告；缺ID清空，其他页面不改本页身份', async () => {
  const page = await render(fixture(), { pageId: 'report-two' })
  page.mount()
  page.hashChange('#/pages/report-detail/index?id=report-three')
  await vue.nextTick()
  assert.equal(page.reportId(), 'report-three')
  page.hashChange('#/pages/assistant/index?id=unrelated')
  assert.equal(page.reportId(), 'report-three')
  page.hashChange('#/pages/report-detail/index')
  await vue.nextTick()
  assert.equal(page.reportId(), '')
  const nativePage = await render(fixture(), { platform: 'app', pageId: 'native-report' })
  nativePage.mount()
  nativePage.hashChange('#/pages/report-detail/index?id=web-report')
  assert.equal(nativePage.reportId(), 'native-report')
})

nodeTest('历史报告优先展示后端客户投影，原始技术内容不进入页面', async () => {
  const page = await render({ ...fixture('READY', []), solutionSnapshotId: null, report: { ...fixture().report, reportType: 'ai_conversation', contentJson: { title: 'VICP-OVERALL', summary: '内部快照 875d0be8-ca55-4a81-a63e-fe362c1b6642', sections: [{ heading: 'raw', content: 'VICP-LAYERED' }] } }, displayContent: { 标题: '参考方案说明', 摘要: '按已确认条件整理', 报告章节: [{ 章节标题: '核对内容', 内容: '整体法25mm，K=0.2322' }] } })
  for (const value of ['参考方案说明', '按已确认条件整理', '整体法25mm，K=0.2322']) assert.ok(page.html.includes(value))
  for (const value of ['VICP-OVERALL', 'VICP-LAYERED', '875d0be8-ca55-4a81-a63e-fe362c1b6642']) assert.ok(!page.html.includes(value))
})
