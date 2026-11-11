import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  PURPOSE_LIMITS,
  type SupportedMime,
  type UploadPurpose,
} from '@/api/modules/files'
import { BusinessError, HttpRequestError } from '@/types/error'
import { isImageMime } from './lib/file-kind'
import { resolveUploadMime } from './lib/mime'
import { validateFiles } from './lib/validate'
import type {
  CustomUploader,
  UploadedFile,
  UploadPhase,
  UploadRejection,
} from './types'
import { isAbortError, runUploadTask } from './uploader'

const ACTIVE_PHASES: UploadPhase[] = [
  'hashing',
  'requesting',
  'uploading',
  'completing',
  'processing',
]

const PROGRESS_THROTTLE_MS = 80

export interface UseFileUploadOptions {
  accept?: string[]
  autoUpload?: boolean
  beforeUpload?: (file: File) => string | void
  customUploader?: CustomUploader
  defaultValue?: UploadedFile[]
  maxConcurrent?: number
  maxFiles?: number
  maxRetries?: number
  maxSize?: number
  maxTotalSize?: number
  multiple?: boolean
  onError?: (file: UploadedFile) => void
  onProgress?: (files: UploadedFile[]) => void
  onRemove?: (file: UploadedFile) => void | Promise<void>
  onUploaded?: (file: UploadedFile) => void
  onChange?: (files: UploadedFile[]) => void
  pollStatus?: boolean
  projectId?: string
  purpose?: UploadPurpose
  sha256Mode?: 'auto' | 'always' | 'never'
  value?: UploadedFile[]
}

function itemKey(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`
}

function errorMessageOf(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '上传失败，请稍后重试'
}

function signatureOf(items: UploadedFile[]): string {
  return items.map((item) => `${item.id}:${item.phase}`).join('|')
}

export function useFileUpload(options: UseFileUploadOptions) {
  const {
    accept,
    autoUpload = true,
    beforeUpload,
    customUploader,
    defaultValue,
    maxConcurrent = 3,
    maxFiles,
    maxRetries = 2,
    maxSize,
    maxTotalSize,
    multiple = true,
    onChange,
    onError,
    onProgress,
    onRemove,
    onUploaded,
    pollStatus = true,
    projectId,
    purpose = 'GENERAL',
    sha256Mode = 'auto',
    value,
  } = options

  const isControlled = value !== undefined
  const [items, setItems] = useState<UploadedFile[]>(
    () => value ?? defaultValue ?? []
  )
  const [rejections, setRejections] = useState<UploadRejection[]>([])

  const controllers = useRef(new Map<string, AbortController>())
  const itemsRef = useRef(items)
  const lastProgressAt = useRef(0)
  const lastSignature = useRef(signatureOf(items))

  const callbacks = useRef({ onChange, onError, onProgress, onRemove, onUploaded })

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  useEffect(() => {
    callbacks.current = { onChange, onError, onProgress, onRemove, onUploaded }
  }, [onChange, onError, onProgress, onRemove, onUploaded])

  const limits = PURPOSE_LIMITS[purpose]
  const resolvedAccept = accept ?? limits.mimes
  const resolvedMaxSize = maxSize ?? limits.maxBytes
  const resolvedMaxFiles = maxFiles ?? (multiple ? 10 : 1)

  const updateItem = useCallback(
    (id: string, patch: Partial<UploadedFile>, opts?: { silent?: boolean }) => {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      )
      if (opts?.silent) {
        const now = Date.now()
        if (now - lastProgressAt.current >= PROGRESS_THROTTLE_MS) {
          lastProgressAt.current = now
          queueMicrotask(() => callbacks.current.onProgress?.(itemsRef.current))
        }
      }
    },
    []
  )

  const revoke = useCallback((item: UploadedFile) => {
    if (item.ownsPreviewUrl && item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl)
    }
  }, [])

  /** 受控模式：以外部数组为成员真相，但保留内部运行时字段（进度 / 错误 / 预览） */
  useEffect(() => {
    if (!isControlled) {
      return
    }
    // 受控同步：以外部数组为成员真相，合并保留内部运行时字段
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems((prev) => {
      const byId = new Map(prev.map((item) => [item.id, item]))
      return (value ?? []).map((incoming) => {
        const current = byId.get(incoming.id)
        if (!current) {
          return incoming
        }
        return {
          ...incoming,
          error: current.error,
          ownsPreviewUrl: current.ownsPreviewUrl,
          phase: current.phase,
          previewUrl: current.previewUrl ?? incoming.previewUrl,
          progress: current.progress,
          serverStatus: current.serverStatus,
          taskId: current.taskId,
        }
      })
    })
  }, [isControlled, value])

  // 成员或终态变化才通知外部，避免进度逐帧触发父组件重渲染
  useEffect(() => {
    const next = signatureOf(items)
    if (next !== lastSignature.current) {
      lastSignature.current = next
      callbacks.current.onChange?.(items)
    }
  }, [items])

  const start = useCallback(
    async (item: UploadedFile) => {
      if (!item.file || controllers.current.has(item.id)) {
        return
      }
      const controller = new AbortController()
      controllers.current.set(item.id, controller)

      const mime = resolveUploadMime(item.file)
      if (!mime) {
        updateItem(item.id, {
          error: '暂不支持该文件类型',
          phase: 'failed',
        })
        controllers.current.delete(item.id)
        callbacks.current.onError?.({ ...item, phase: 'failed' })
        return
      }

      try {
        if (customUploader) {
          updateItem(item.id, { phase: 'uploading', progress: 0 })
          const result = await customUploader({
            file: item.file,
            mime,
            onProgress: (percent) =>
              updateItem(item.id, { progress: percent }, { silent: true }),
            projectId,
            purpose,
            signal: controller.signal,
          })
          updateItem(item.id, {
            fileId: result.fileId,
            phase: 'success',
            progress: 100,
            serverStatus: result.status,
            taskId: result.taskId,
          })
          callbacks.current.onUploaded?.({
            ...item,
            fileId: result.fileId,
            phase: 'success',
            progress: 100,
          })
          return
        }

        const outcome = await runUploadTask(item.file, mime as SupportedMime, {
          maxRetries,
          onPhase: (phase) => updateItem(item.id, { phase }),
          onProgress: (percent) =>
            updateItem(item.id, { progress: percent }, { silent: true }),
          pollStatus,
          projectId,
          purpose,
          sha256Mode,
          signal: controller.signal,
        })

        const failed = outcome.status === 'FAILED'
        const nextItem: UploadedFile = {
          ...item,
          error: failed ? '文件解析失败' : undefined,
          fileId: outcome.fileId,
          phase: failed ? 'failed' : 'success',
          progress: 100,
          reused: outcome.reused,
          serverStatus: outcome.status,
          taskId: outcome.taskId,
        }
        updateItem(item.id, nextItem)
        if (failed) {
          callbacks.current.onError?.(nextItem)
        } else {
          callbacks.current.onUploaded?.(nextItem)
        }
      } catch (error) {
        if (isAbortError(error)) {
          updateItem(item.id, { phase: 'canceled' })
          return
        }
        const failedItem: UploadedFile = {
          ...item,
          error: errorMessageOf(error),
          phase: 'failed',
        }
        updateItem(item.id, {
          error: failedItem.error,
          phase: 'failed',
        })
        callbacks.current.onError?.(failedItem)
      } finally {
        controllers.current.delete(item.id)
      }
    },
    [
      customUploader,
      maxRetries,
      pollStatus,
      projectId,
      purpose,
      sha256Mode,
      updateItem,
    ]
  )

  // 并发调度：只在有空位且有待上传项时启动
  useEffect(() => {
    if (!autoUpload) {
      return
    }
    const running = items.filter((item) =>
      ACTIVE_PHASES.includes(item.phase)
    ).length
    const pending = items.filter((item) => item.phase === 'pending')
    const slots = maxConcurrent - running
    if (slots <= 0 || pending.length === 0) {
      return
    }
    // 放到宏任务里启动，避免在 effect 执行栈内同步更新状态
    const timer = setTimeout(() => {
      for (const item of pending.slice(0, slots)) {
        void start(item)
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [autoUpload, items, maxConcurrent, start])

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      const files = Array.from(incoming)
      if (files.length === 0) {
        return
      }

      const { accepted, rejections: localRejections } = validateFiles(
        files,
        itemsRef.current,
        {
          accept: resolvedAccept,
          maxFiles: resolvedMaxFiles,
          maxSize: resolvedMaxSize,
          maxTotalSize,
        }
      )

      const passed: File[] = []
      const customRejections: UploadRejection[] = []
      for (const file of accepted) {
        const reason = beforeUpload?.(file)
        if (typeof reason === 'string' && reason) {
          customRejections.push({ code: 'custom', fileName: file.name, reason })
        } else {
          passed.push(file)
        }
      }

      setRejections([...localRejections, ...customRejections])

      if (passed.length === 0) {
        return
      }

      const created: UploadedFile[] = passed.map((file) => {
        const isImage = isImageMime(file.type, file.name)
        const previewUrl = isImage ? URL.createObjectURL(file) : undefined
        return {
          file,
          id: itemKey(file),
          mime: resolveUploadMime(file) ?? file.type,
          name: file.name,
          ownsPreviewUrl: Boolean(previewUrl),
          phase: 'pending',
          previewUrl,
          progress: 0,
          size: file.size,
        }
      })

      setItems((prev) => {
        const base = multiple ? prev : []
        if (!multiple) {
          prev.forEach(revoke)
        }
        return [...base, ...created]
      })
    },
    [
      beforeUpload,
      maxTotalSize,
      multiple,
      resolvedAccept,
      resolvedMaxFiles,
      resolvedMaxSize,
      revoke,
    ]
  )

  const remove = useCallback(
    async (id: string) => {
      const target = itemsRef.current.find((item) => item.id === id)
      if (!target) {
        return
      }
      try {
        await callbacks.current.onRemove?.(target)
      } catch {
        return
      }
      controllers.current.get(id)?.abort()
      revoke(target)
      setItems((prev) => prev.filter((item) => item.id !== id))
    },
    [revoke]
  )

  const cancel = useCallback((id: string) => {
    controllers.current.get(id)?.abort()
  }, [])

  const retry = useCallback(
    (id: string) => {
      updateItem(id, { error: undefined, phase: 'pending', progress: 0 })
    },
    [updateItem]
  )

  const dismissRejections = useCallback(() => setRejections([]), [])

  // 卸载：中断在途任务并释放本地预览（不删远端文件，避免 StrictMode 误删）
  useEffect(() => {
    const running = controllers.current
    return () => {
      running.forEach((controller) => controller.abort())
      running.clear()
    }
  }, [])

  useEffect(() => {
    return () => {
      itemsRef.current.forEach((item) => {
        if (item.ownsPreviewUrl && item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl)
        }
      })
    }
  }, [])

  const isUploading = useMemo(
    () => items.some((item) => ACTIVE_PHASES.includes(item.phase)),
    [items]
  )

  return {
    addFiles,
    cancel,
    dismissRejections,
    isUploading,
    items,
    rejections,
    remove,
    retry,
  }
}
