import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BusinessError, HttpRequestError } from '@/types/error'
import { isAbortError, runUploadTask } from './uploader'

vi.mock('@/api/modules/files', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/api/modules/files')>()
  return {
    ...actual,
    completeFileUpload: vi.fn(),
    createUploadIntent: vi.fn(),
    fetchFileStatus: vi.fn(),
    putObjectWithProgress: vi.fn(),
  }
})

const filesApi = await import('@/api/modules/files')
const createUploadIntent = vi.mocked(filesApi.createUploadIntent)
const completeFileUpload = vi.mocked(filesApi.completeFileUpload)
const fetchFileStatus = vi.mocked(filesApi.fetchFileStatus)
const putObject = vi.mocked(filesApi.putObjectWithProgress)

const PDF = 'application/pdf' as const

function pdf(size = 1024): File {
  return new File([new Uint8Array(size)], 'report.pdf', { type: PDF })
}

function businessError(message: string, code = 403): BusinessError {
  return new BusinessError({ code, message }, 'req-1')
}

const uploadIntent = {
  mode: 'UPLOAD' as const,
  message: '上传凭证创建成功',
  fileId: 'f-1',
  uploadUrl: 'https://oss.example.com/f-1.pdf',
  headers: { 'content-type': PDF },
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
}

beforeEach(() => {
  vi.clearAllMocks()
  completeFileUpload.mockResolvedValue({
    fileId: 'f-1',
    message: '文件上传完成',
    status: 'READY',
  })
  putObject.mockResolvedValue(undefined)
  createUploadIntent.mockResolvedValue(uploadIntent)
})

describe('runUploadTask', () => {
  it('秒传时只申请凭证，不发 PUT 也不 complete', async () => {
    createUploadIntent.mockResolvedValue({
      mode: 'REUSE',
      message: '已存在相同文件，已直接使用',
      fileId: 'f-9',
      file: {
        id: 'f-9',
        mimeType: PDF,
        originalName: 'report.pdf',
        sha256: null,
        sizeBytes: 1024,
      },
    })

    const outcome = await runUploadTask(pdf(), PDF, {
      projectId: undefined,
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: new AbortController().signal,
    })

    expect(outcome).toMatchObject({ fileId: 'f-9', reused: true })
    expect(putObject).not.toHaveBeenCalled()
    expect(completeFileUpload).not.toHaveBeenCalled()
  })

  it('正常链路顺序正确，PUT 只带后端给的头', async () => {
    const phases: string[] = []
    const progress: number[] = []

    await runUploadTask(pdf(), PDF, {
      onPhase: (phase) => phases.push(phase),
      onProgress: (percent) => progress.push(percent),
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: new AbortController().signal,
    })

    expect(phases).toEqual([
      'requesting',
      'uploading',
      'completing',
      'success',
    ])
    expect(putObject).toHaveBeenCalledTimes(1)
    expect(putObject.mock.calls[0][0].headers).toEqual({
      'content-type': PDF,
    })
    expect(completeFileUpload).toHaveBeenCalledWith(
      'f-1',
      expect.anything()
    )

    // 进度单调不减且收尾为 100
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(progress[progress.length - 1]).toBe(100)
  })

  it('PUT 403 会重新申请凭证后重传', async () => {
    putObject
      .mockRejectedValueOnce(
        new filesApi.PresignPutError('凭证已失效', 403, 'PRESIGN_EXPIRED')
      )
      .mockResolvedValueOnce(undefined)

    const outcome = await runUploadTask(pdf(), PDF, {
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: new AbortController().signal,
      sleep: async () => undefined,
    })

    expect(createUploadIntent).toHaveBeenCalledTimes(2)
    expect(putObject).toHaveBeenCalledTimes(2)
    expect(outcome.reused).toBe(false)
  })

  it('PUT 一直 403 时超过重试次数后失败', async () => {
    putObject.mockRejectedValue(
      new filesApi.PresignPutError('凭证已失效', 403, 'PRESIGN_EXPIRED')
    )

    await expect(
      runUploadTask(pdf(), PDF, {
        maxRetries: 1,
        purpose: 'GENERAL',
        sha256Mode: 'never',
        signal: new AbortController().signal,
        sleep: async () => undefined,
      })
    ).rejects.toBeInstanceOf(HttpRequestError)

    expect(putObject).toHaveBeenCalledTimes(2)
  })

  it('intent 的业务错误不重试，直接抛出后端原文', async () => {
    createUploadIntent.mockRejectedValue(
      businessError('暂不支持该文件类型', 400)
    )

    await expect(
      runUploadTask(pdf(), PDF, {
        purpose: 'GENERAL',
        sha256Mode: 'never',
        signal: new AbortController().signal,
      })
    ).rejects.toThrow('暂不支持该文件类型')

    expect(createUploadIntent).toHaveBeenCalledTimes(1)
    expect(putObject).not.toHaveBeenCalled()
  })

  it('complete 返回「状态不能确认」时查状态，非 UPLOADING 视为成功', async () => {
    completeFileUpload.mockRejectedValue(
      businessError('文件当前状态不能确认上传', 403)
    )
    fetchFileStatus.mockResolvedValue({
      file: { status: 'READY' } as never,
      task: null,
    })

    const outcome = await runUploadTask(pdf(), PDF, {
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: new AbortController().signal,
      sleep: async () => undefined,
    })

    expect(fetchFileStatus).toHaveBeenCalledWith('f-1', expect.anything())
    expect(outcome.fileId).toBe('f-1')
  })

  it('文档类会轮询到 READY 再收尾', async () => {
    completeFileUpload.mockResolvedValue({
      fileId: 'f-1',
      message: '文件上传完成，已进入解析队列',
      taskId: 't-1',
    })
    fetchFileStatus
      .mockResolvedValueOnce({ file: { status: 'PARSING' } as never, task: null })
      .mockResolvedValueOnce({ file: { status: 'READY' } as never, task: null })

    const phases: string[] = []
    const outcome = await runUploadTask(pdf(), PDF, {
      onPhase: (phase) => phases.push(phase),
      pollIntervalMs: 1,
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: new AbortController().signal,
      sleep: async () => undefined,
    })

    expect(phases).toContain('processing')
    expect(outcome.status).toBe('READY')
  })

  it('取消时抛 AbortError', async () => {
    const controller = new AbortController()
    createUploadIntent.mockImplementation(async () => {
      controller.abort()
      return uploadIntent
    })

    const error = await runUploadTask(pdf(), PDF, {
      purpose: 'GENERAL',
      sha256Mode: 'never',
      signal: controller.signal,
    }).catch((caught: unknown) => caught)

    expect(isAbortError(error)).toBe(true)
    expect(putObject).not.toHaveBeenCalled()
  })
})
