import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRESIGN_EXPIRED_CODE, PresignPutError, putObjectWithProgress } from './files'

/** 极简 XHR 替身：记录 setRequestHeader / send，手动触发 onload / onprogress / onabort */
class FakeXhr {
  static last: FakeXhr | null = null

  headers: Record<string, string> = {}
  status = 200
  withCredentials = true
  sentBody: unknown = null

  upload = {
    onprogress: null as ((event: ProgressEvent) => void) | null,
  }

  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  constructor() {
    FakeXhr.last = this
  }

  open() {}

  setRequestHeader(key: string, value: string) {
    this.headers[key] = value
  }

  send(body: unknown) {
    this.sentBody = body
  }

  abort() {
    this.onabort?.()
  }

  /** 测试辅助：推进度 */
  emitProgress(loaded: number, total: number) {
    this.upload.onprogress?.({
      lengthComputable: true,
      loaded,
      total,
    } as ProgressEvent)
  }

  finish(status: number) {
    this.status = status
    this.onload?.()
  }
}

beforeEach(() => {
  FakeXhr.last = null
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('putObjectWithProgress', () => {
  it('只发送后端给的头，不追加任何默认头', async () => {
    const promise = putObjectWithProgress({
      blob: new Blob(['x']),
      headers: { 'content-type': 'application/pdf' },
      url: 'https://oss.example.com/a.pdf?sig=1',
    })

    const xhr = FakeXhr.last!
    expect(xhr.headers).toEqual({ 'content-type': 'application/pdf' })
    expect(xhr.withCredentials).toBe(false)

    xhr.finish(200)
    await expect(promise).resolves.toBeUndefined()
  })

  it('把 blob 原样作为 body 发送，不做额外拷贝', async () => {
    const blob = new Blob(['payload'])
    const promise = putObjectWithProgress({
      blob,
      headers: {},
      url: 'https://oss.example.com/x',
    })
    expect(FakeXhr.last!.sentBody).toBe(blob)
    FakeXhr.last!.finish(200)
    await promise
  })

  it('上传进度只上报可计算的区间', async () => {
    const onProgress = vi.fn()
    const promise = putObjectWithProgress({
      blob: new Blob(['x']),
      headers: {},
      onProgress,
      url: 'https://oss.example.com/x',
    })

    FakeXhr.last!.emitProgress(50, 100)
    expect(onProgress).toHaveBeenCalledWith(50, 100)

    FakeXhr.last!.finish(200)
    await promise
  })

  it('403 标记为凭证过期，便于上层重新申请 intent', async () => {
    const promise = putObjectWithProgress({
      blob: new Blob(['x']),
      headers: {},
      url: 'https://oss.example.com/x',
    })
    FakeXhr.last!.finish(403)

    await expect(promise).rejects.toBeInstanceOf(PresignPutError)
    await promise.catch((error: PresignPutError) => {
      expect(error.reason).toBe(PRESIGN_EXPIRED_CODE)
      expect(error.status).toBe(403)
    })
  })

  it('网络错误给出可读文案', async () => {
    const promise = putObjectWithProgress({
      blob: new Blob(['x']),
      headers: {},
      url: 'https://oss.example.com/x',
    })
    FakeXhr.last!.onerror?.()
    await expect(promise).rejects.toThrow('文件直传失败')
  })

  it('signal 取消时抛 AbortError', async () => {
    const controller = new AbortController()
    const promise = putObjectWithProgress({
      blob: new Blob(['x']),
      headers: {},
      signal: controller.signal,
      url: 'https://oss.example.com/x',
    })

    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('已取消的 signal 不会发起请求', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      putObjectWithProgress({
        blob: new Blob(['x']),
        headers: {},
        signal: controller.signal,
        url: 'https://oss.example.com/x',
      })
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(FakeXhr.last).toBeNull()
  })
})
