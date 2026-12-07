import type { LibraryDocumentDetail } from '@/api/modules/library'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test as nodeTest } from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'

interface HostNode { text: string, children: HostNode[], parent: HostNode | null }
function node(text = ''): HostNode {
  return { text, children: [], parent: null }
}

function insert(item: HostNode, parent: HostNode, anchor: HostNode | null = null) {
  if (item.parent)
    item.parent.children.splice(item.parent.children.indexOf(item), 1)
  item.parent = parent
  const index = anchor ? parent.children.indexOf(anchor) : -1
  if (index >= 0)
    parent.children.splice(index, 0, item)
  else
    parent.children.push(item)
}

function treeText(item: HostNode): string {
  return [item.text, ...item.children.map(treeText)].join('')
}

function fixture(overrides: Partial<LibraryDocumentDetail> = {}): LibraryDocumentDetail {
  return {
    id: 'doc-1',
    title: '华北节能图集',
    summary: '公开资料摘要',
    categoryId: 'cat-1',
    categoryName: '验收分类',
    region: '华北',
    year: 2026,
    fileName: '图集.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    hasCover: false,
    publishedAt: '2026-10-14T00:00:00.000Z',
    description: null,
    ...overrides,
  }
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve))

async function setup(options: { platform?: string, doc?: LibraryDocumentDetail | null, detailError?: string, pageId?: string } = {}) {
  const show: Array<() => void> = []
  const hide: Array<() => void> = []
  const hashListeners = new Set<() => void>()
  const browserWindow = { location: { hash: `#/pages/library-detail/index?id=${options.pageId ?? 'doc-1'}` }, addEventListener: (_name: string, listener: () => void) => hashListeners.add(listener), removeEventListener: (_name: string, listener: () => void) => hashListeners.delete(listener) }
  const actions: string[] = []
  const signs: string[] = []
  const detailRequests: string[] = []
  const buttons: Array<{ label: string, click: () => Promise<void> }> = []
  const sheetButtons: Array<{ label: string, click: () => void }> = []
  const toasts: string[] = []
  const auth = vue.reactive({ user: { id: 'user-1' } })
  const doc = options.doc === undefined ? fixture() : options.doc
  const modules: Record<string, any> = {
    'vue': vue,
    '@/components/PdfPagesViewer.vue': { default: vue.defineComponent({
      props: ['active', 'resourceId', 'userId', 'fetchPage'],
      render() {
        return vue.h('div', `viewer:${this.active}:${this.resourceId}`)
      },
    }) },
    '@/components/FileKindIcon.vue': { default: vue.defineComponent({ render: () => vue.h('div', 'file-icon') }) },
    '@/api/modules/library': { libraryApi: {
      detail: (id: string) => ({ send: async () => {
        detailRequests.push(id)
        if (options.detailError)
          throw new Error(options.detailError)
        return { data: { document: doc } }
      } }),
      previewUrl: () => ({ send: async () => {
        signs.push('preview')
        return { data: { url: 'fixture-preview', expiresIn: 60 } }
      } }),
      downloadUrl: () => ({ send: async () => {
        signs.push('download')
        return { data: { url: 'fixture-download', expiresIn: 60 } }
      } }),
      getPdfPage: () => ({ send: async () => ({ data: { pageNumber: 1, pageCount: 1, imageDataUrl: 'data:image/png;base64,cG5n', pdfSha256: 'sha' } }) }),
    } },
    '@/composables/useAuthGate': { useAuthGate: () => ({ requireLogin: () => true }) },
    '@/composables/useBackNavigation': { useBackNavigation: () => ({ goBack: () => {} }) },
    '@/store/auth': { useAuthStore: () => auth },
    '@/services/platform': { getPlatformInfo: () => ({ platform: options.platform ?? 'h5' }) },
    '@/services/files/openOriginalFile': { openOriginalFile: async (input: { getUrl: () => Promise<unknown>, mode: string }) => {
      actions.push(input.mode)
      await input.getUrl()
    } },
  }
  const { descriptor } = parse(readFileSync(new URL('./index.vue', import.meta.url), 'utf8'))
  const source = compileScript(descriptor, { id: 'library-detail-test', inlineTemplate: true, templateOptions: { compilerOptions: { isCustomElement: tag => ['view', 'text', 'image'].includes(tag) } } }).content
  const exports: Record<string, any> = {}
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports,
    window: browserWindow,
    URLSearchParams,
    require: (id: string) => modules[id] ?? {},
    definePage: () => {},
    useGlobalToast: () => ({ error: () => {}, success: (message: string) => toasts.push(message) }),
    onLoad: (callback: (payload: Record<string, string>) => void) => callback({ id: options.pageId ?? 'doc-1' }),
    onShow: (callback: () => void) => show.push(callback),
    onHide: (callback: () => void) => hide.push(callback),
    onUnload: () => {},
  })
  // 生命周期/响应式竞态必须使用持续挂载的 Vue host；SSR 完成后 computed 不再参与页面更新。
  const renderer = vue.createRenderer<HostNode, HostNode>({
    createElement: () => node(),
    createText: text => node(text),
    createComment: () => node(),
    setText: (item, text) => { item.text = text },
    setElementText: (item, text) => {
      item.text = text
      item.children = []
    },
    patchProp: () => {},
    parentNode: item => item.parent,
    nextSibling: item => item.parent?.children[item.parent.children.indexOf(item) + 1] ?? null,
    insert,
    insertStaticContent: (text, parent, anchor) => {
      const item = node(text)
      insert(item, parent, anchor)
      return [item, item]
    },
    remove: (item) => {
      if (item.parent)
        item.parent.children.splice(item.parent.children.indexOf(item), 1)
    },
  })
  const root = node()
  const app = renderer.createApp(exports.default)
  const vnodeText = (nodes: vue.VNode[]): string => nodes.map(item => typeof item.children === 'string' ? item.children : Array.isArray(item.children) ? vnodeText(item.children as vue.VNode[]) : '').join('')
  app.component('wd-button', vue.defineComponent({ setup(_props, { attrs, slots }) {
    return () => {
      const children = slots.default?.() ?? []
      buttons.push({ label: vnodeText(children).trim(), click: attrs.onClick as () => Promise<void> })
      return vue.h('button', attrs, children)
    }
  } }))
  app.component('wd-action-sheet', vue.defineComponent({ setup(_props, { attrs }) {
    return () => vue.h('div', ((attrs.actions as Array<{ name: string, value?: string }>) ?? []).map((action) => {
      sheetButtons.push({ label: action.name, click: () => (attrs.onSelect as ((event: unknown) => void) | undefined)?.({ item: action }) })
      return vue.h('button', {}, action.name)
    }))
  } }))
  const emptyStub = vue.defineComponent({ props: ['tip'], render() {
    return vue.h('div', String(this.tip ?? ''))
  } })
  app.component('wd-empty', emptyStub)
  app.component('AppEmpty', emptyStub)
  app.component('wd-popup', vue.defineComponent({ props: ['modelValue'], setup(props, { slots }) {
    return () => props.modelValue ? vue.h('div', slots.default?.()) : vue.h('div')
  } }))
  for (const name of ['wd-navbar', 'wd-icon', 'wd-loading'])
    app.component(name, { render: () => vue.h('div') })
  app.mount(root)
  return {
    show,
    hide,
    actions,
    signs,
    detailRequests,
    buttons,
    sheetButtons,
    toasts,
    auth,
    text: () => treeText(root),
    unmount: () => app.unmount(),
    hashChange: (hash: string) => {
      browserWindow.location.hash = hash
      hashListeners.forEach(listener => listener())
    },
  }
}

nodeTest('H5 PDF 页内预览为主体：不签发地址，菜单只有下载', async () => {
  const page = await setup()
  page.show[0]()
  await flush()
  assert.deepEqual(page.detailRequests, ['doc-1'])
  assert.ok(page.text().includes('viewer:true:doc-1'))
  for (const text of ['华北节能图集', '公开资料摘要', '发布于 2026-10-14', '验收分类 · 华北 · 2026 年'])
    assert.ok(page.text().includes(text), text)
  assert.ok(!page.text().includes('查看全文'))
  assert.deepEqual(page.signs, [])
  assert.ok(!page.buttons.some(button => button.label === '打开 PDF'))
  assert.ok(page.sheetButtons.some(button => button.label === '下载'))
  page.sheetButtons.find(button => button.label === '下载')!.click()
  await flush()
  assert.deepEqual(page.signs, ['download'])
  assert.deepEqual(page.toasts, ['文件已开始下载'])
  page.hide[0]()
  page.unmount()
})

nodeTest('原生 PDF 走系统阅读器：正文打开预览、菜单保存并打开', async () => {
  for (const platform of ['app', 'mp-weixin']) {
    const page = await setup({ platform })
    page.show[0]()
    await flush()
    assert.ok(!page.text().includes('viewer:'), platform)
    assert.ok(page.text().includes('图集.pdf'), platform)
    await page.buttons.find(button => button.label === '打开 PDF')!.click()
    assert.deepEqual(page.signs, ['preview'], platform)
    assert.deepEqual(page.actions, ['preview'], platform)
    page.sheetButtons.find(button => button.label === '保存并打开')!.click()
    await flush()
    assert.deepEqual(page.signs, ['preview', 'download'], platform)
    assert.deepEqual(page.toasts, ['文件已保存到应用并打开'], platform)
    page.hide[0]()
    page.unmount()
  }
})

nodeTest('Word 文档 H5 给空态提醒不内嵌预览；原生仍可系统阅读器打开', async () => {
  const word = fixture({ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileName: '说明.docx' })
  const h5 = await setup({ doc: word })
  h5.show[0]()
  await flush()
  assert.ok(!h5.text().includes('viewer:'))
  assert.ok(h5.text().includes('该格式暂不支持在线预览'))
  assert.ok(h5.text().includes('可在右上角「更多」菜单中下载后查看'))
  assert.ok(!h5.buttons.some(button => button.label === '打开文档'))
  assert.deepEqual(h5.signs, [])
  h5.hide[0]()
  h5.unmount()

  const native = await setup({ platform: 'app', doc: word })
  native.show[0]()
  await flush()
  assert.ok(native.text().includes('说明.docx'))
  await native.buttons.find(button => button.label === '打开文档')!.click()
  assert.deepEqual(native.signs, ['preview'])
  assert.deepEqual(native.actions, ['preview'])
  native.hide[0]()
  native.unmount()
})

nodeTest('长摘要只在页头露出节选，全文不铺在预览上方', async () => {
  const sentence = '本图集说明外墙外保温的适用范围、构造层次和施工要点。'
  const tail = '文末唯一标记不应出现在页头。'
  const page = await setup({ doc: fixture({ summary: `${sentence.repeat(8)}${tail}` }) })
  page.show[0]()
  await flush()
  assert.ok(page.text().includes('本图集说明'))
  assert.ok(page.text().includes('查看全文'))
  assert.ok(!page.text().includes(tail))
  assert.ok(page.text().includes('viewer:true:doc-1'))
  page.hide[0]()
  page.unmount()
})

nodeTest('已下架资料显示明确提示并可返回文库', async () => {
  const page = await setup({ detailError: '公开文库资料不存在或已下架' })
  page.show[0]()
  await flush()
  assert.ok(page.text().includes('该资料已下架或不存在'))
  assert.ok(page.buttons.some(button => button.label === '返回文库'))
  assert.ok(!page.sheetButtons.some(button => button.label === '下载'))
  page.hide[0]()
  page.unmount()
})

nodeTest('同路径切 query 换资料并重新取数；缺 ID 清空；其他页面不改本页身份', async () => {
  const page = await setup({ pageId: 'doc-2' })
  page.show[0]()
  await flush()
  assert.deepEqual(page.detailRequests, ['doc-2'])
  assert.ok(page.text().includes('viewer:true:doc-2'))
  page.hashChange('#/pages/library-detail/index?id=doc-3')
  await flush()
  assert.deepEqual(page.detailRequests, ['doc-2', 'doc-3'])
  assert.ok(page.text().includes('viewer:true:doc-3'))
  page.hashChange('#/pages/library/index')
  await flush()
  assert.deepEqual(page.detailRequests, ['doc-2', 'doc-3'])
  page.hashChange('#/pages/library-detail/index')
  await flush()
  assert.ok(page.text().includes('缺少资料标识'))
  page.hide[0]()
  page.unmount()
})
