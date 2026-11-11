import type { PdfPageImage } from './usePdfPages'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick, reactive } from 'vue'
import { usePdfPages } from './usePdfPages'

const page = (n = 1, hash = 'a'): PdfPageImage => ({ pageNumber: n, pageCount: 3, imageDataUrl: 'data:image/png;base64,cG5n', pdfSha256: hash })
async function settle() {
  await nextTick()
  for (let i = 0; i < 12; i++)
    await Promise.resolve()
  await nextTick()
}

test('逐页串行加载全部页面；换资源时迟到的旧响应不落地', async () => {
  const context = reactive({ visible: true, resourceId: 'a', userId: 'u' as string | null })
  const scope = effectScope()
  const calls: number[] = []
  const pending: Array<(p: PdfPageImage) => void> = []
  const reader = scope.run(() => usePdfPages(() => context, (_id, n) => {
    calls.push(n)
    return new Promise(resolve => pending.push(resolve))
  }))!
  await settle()
  assert.deepEqual(calls, [1])
  pending[0](page(1))
  await settle()
  assert.deepEqual(calls, [1, 2])
  context.resourceId = 'b'
  await settle()
  assert.deepEqual(calls, [1, 2, 1])
  pending[1](page(2, 'old'))
  await settle()
  assert.equal(reader.pages.value.length, 0)
  pending[2](page(1, 'new'))
  await settle()
  assert.deepEqual(reader.pages.value.map(item => item.pdfSha256), ['new'])
  assert.deepEqual(calls, [1, 2, 1, 2])
  context.visible = false
  await settle()
  pending[3](page(2, 'new'))
  await settle()
  assert.equal(reader.pages.value.length, 0)
  assert.equal(reader.loading.value, false)
  scope.stop()
})

test('切换账号清空已加载页面且不再取数', async () => {
  const context = reactive({ visible: true, resourceId: 'a', userId: 'u' as string | null })
  const scope = effectScope()
  let reads = 0
  const reader = scope.run(() => usePdfPages(() => context, async (_id, n) => {
    reads++
    return page(n)
  }))!
  await settle()
  assert.deepEqual(reader.pages.value.map(item => item.pageNumber), [1, 2, 3])
  assert.equal(reader.pageCount.value, 3)
  context.userId = null
  await settle()
  assert.equal(reads, 3)
  assert.equal(reader.pages.value.length, 0)
  assert.equal(reader.loading.value, false)
  scope.stop()
})

test('跨页文件指纹变化丢弃旧页，重试从头加载', async () => {
  const context = reactive({ visible: true, resourceId: 'a', userId: 'u' })
  const scope = effectScope()
  const calls: number[] = []
  let changed = true
  const reader = scope.run(() => usePdfPages(() => context, async (_id, n) => {
    calls.push(n)
    if (n === 2 && changed) {
      changed = false
      return page(2, 'changed')
    }
    return page(n)
  }))!
  await settle()
  assert.match(reader.error.value, /文件已更新/)
  assert.equal(reader.pages.value.length, 0)
  assert.deepEqual(calls, [1, 2])
  reader.retry()
  await settle()
  assert.deepEqual(calls, [1, 2, 1, 2, 3])
  assert.deepEqual(reader.pages.value.map(item => item.pageNumber), [1, 2, 3])
  assert.equal(reader.error.value, '')
  scope.stop()
})

test('中途失败保留已加载页面，重试从失败页继续不重复', async () => {
  const context = reactive({ visible: true, resourceId: 'a', userId: 'u' })
  const scope = effectScope()
  const calls: number[] = []
  let failOnce = true
  const reader = scope.run(() => usePdfPages(() => context, async (_id, n) => {
    calls.push(n)
    if (n === 2 && failOnce) {
      failOnce = false
      throw new Error('网络异常')
    }
    return page(n)
  }))!
  await settle()
  assert.deepEqual(reader.pages.value.map(item => item.pageNumber), [1])
  assert.match(reader.error.value, /网络异常/)
  reader.retry()
  await settle()
  assert.deepEqual(calls, [1, 2, 2, 3])
  assert.deepEqual(reader.pages.value.map(item => item.pageNumber), [1, 2, 3])
  scope.stop()
})

test('无账号不读页面；错误响应不能显示为PDF，退出作用域释放内容', async () => {
  const context = reactive({ visible: true, resourceId: 'a', userId: null as string | null })
  const scope = effectScope()
  let reads = 0
  const reader = scope.run(() => usePdfPages(() => context, async () => {
    reads++
    return { ...page(), imageDataUrl: 'https://wrong-file' }
  }))!
  await settle()
  assert.equal(reads, 0)
  context.userId = 'u'
  await settle()
  assert.match(reader.error.value, /无法显示/)
  assert.equal(reader.pages.value.length, 0)
  scope.stop()
  assert.equal(reader.pages.value.length, 0)
})
