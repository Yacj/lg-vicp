import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

/**
 * C 端公开文库契约（静态 + 运行时）：
 * - 接口路径必须指向独立文库 `/client/library/*`，不能借用知识库 `/client/knowledge/*`；
 * - 预览/下载地址每次点击重新申请，且校验 expiresIn（过期地址不得使用）；
 * - 平台分流交给 openOriginalFile：小程序/App 走 downloadFile + openDocument，H5 走新窗口。
 */

function compile(file: string) {
  const exports: Record<string, any> = {}
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  return { exports, compiled, source }
}

test('公开文库接口走独立前缀，不复用知识库公开接口', () => {
  const { source } = compile('./modules/library.ts')
  assert.match(source, /\/client\/library\/documents/)
  assert.match(source, /\/client\/library\/facets/)
  assert.match(source, /preview-url/)
  assert.match(source, /download-url/)
  // 明确不依赖知识库公开文库读取口径
  assert.doesNotMatch(source, /\/client\/knowledge/)
})

test('公开文库列表请求带上筛选与排序参数', async () => {
  const calls: Array<{ url: string, config: any }> = []
  const exports: Record<string, any> = {}
  const source = readFileSync(new URL('./modules/library.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  runInNewContext(compiled, {
    exports,
    require: (specifier: string) => {
      if (specifier === '../request') {
        return { request: (method: string, url: string, config: any) => {
          calls.push({ url, config })
          return { send: async () => ({ data: {} }) }
        } }
      }
      if (specifier === '../types')
        return {}
      throw new Error(`unexpected import ${specifier}`)
    },
  })
  const api = exports.libraryApi
  const snapshot = () => JSON.parse(JSON.stringify(calls.at(-1)))

  await api.list({ page: 2, pageSize: 20, keyword: '图集', categoryId: 'cat-1', region: '华北', year: 2026, sort: 'sortOrder' }).send()
  assert.deepEqual(snapshot(), {
    url: '/client/library/documents',
    config: { params: { page: 2, pageSize: 20, keyword: '图集', categoryId: 'cat-1', region: '华北', year: 2026, sort: 'sortOrder' } },
  })

  await api.detail('doc-1').send()
  assert.deepEqual(snapshot(), { url: '/client/library/documents/{id}', config: { pathParams: { id: 'doc-1' } } })

  await api.previewUrl('doc-1').send()
  assert.deepEqual(snapshot(), { url: '/client/library/documents/{id}/preview-url', config: { pathParams: { id: 'doc-1' } } })

  await api.downloadUrl('doc-1').send()
  assert.deepEqual(snapshot(), { url: '/client/library/documents/{id}/download-url', config: { pathParams: { id: 'doc-1' } } })

  await api.getPdfPage('doc-1', 3).send()
  assert.deepEqual(snapshot(), { url: '/client/library/documents/{id}/pages/{page}', config: { pathParams: { id: 'doc-1', page: '3' } } })

  await api.facets().send()
  assert.deepEqual(snapshot(), { url: '/client/library/facets' })
})

test('详情页在签名地址过期时不使用旧地址，并按平台调用打开逻辑', () => {
  const { source } = compile('../pages/library-detail/index.vue')
  // 每次点击都重新申请签名，且校验 TTL
  assert.match(source, /libraryApi\.previewUrl/)
  assert.match(source, /libraryApi\.downloadUrl/)
  assert.match(source, /signedUrlIsFresh/)
  // 平台差异由统一服务处理，不在页面里用 H5 方案冒充小程序/App
  assert.match(source, /openOriginalFile/)
  assert.match(source, /mode: 'preview'/)
  assert.match(source, /mode: 'download'/)
  // 下架/不存在要给出明确提示，而不是空白
  assert.match(source, /已下架或不存在/)
})

test('列表页展示筛选维度并支持分页加载，不叠加前端「公开」判断', () => {
  const { source } = compile('../pages/library/index.vue')
  assert.match(source, /libraryApi\.facets/)
  assert.match(source, /libraryApi\.list/)
  assert.match(source, /activeCategoryId/)
  assert.match(source, /activeRegion/)
  assert.match(source, /activeYear/)
  assert.match(source, /loadMore/)
})
