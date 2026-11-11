import type {
  FileRecord,
  FileStatus,
  UploadPurpose,
} from '@/api/modules/files'

export type UploadPhase =
  | 'pending'
  | 'hashing'
  | 'requesting'
  | 'uploading'
  | 'completing'
  | 'processing'
  | 'success'
  | 'failed'
  | 'canceled'

/** 队列项：本地态（phase/progress/preview）与服务端态（fileId/status）合并 */
export interface UploadedFile {
  /** 队列内稳定 id，React key 用它 */
  id: string
  name: string
  size: number
  /** 提交给后端的 MIME；无法解析时为空串，仅按扩展名显示图标 */
  mime: string
  /** 本地新增项持有原始 File；服务端回填项为 null */
  file: File | null
  fileId?: string
  serverFile?: FileRecord
  taskId?: string
  /** 命中后端已有文件（秒传） */
  reused?: boolean
  serverStatus?: FileStatus
  phase: UploadPhase
  /** 0-100 */
  progress: number
  error?: string
  /** 本地 objectURL，仅图片；创建后立即显示，不调 preview 接口 */
  previewUrl?: string
  /** 该 objectURL 是否由本组件创建、需要在移除时 revoke */
  ownsPreviewUrl?: boolean
}

export type RejectionCode =
  | 'type'
  | 'size'
  | 'count'
  | 'total'
  | 'duplicate'
  | 'custom'

export interface UploadRejection {
  fileName: string
  reason: string
  code: RejectionCode
}

export interface CustomUploaderInput {
  file: File
  mime: string
  purpose: UploadPurpose
  projectId?: string
  signal: AbortSignal
  onProgress: (percent: number) => void
}

export interface CustomUploaderResult {
  fileId: string
  status?: FileStatus
  taskId?: string
}

export type CustomUploader = (
  input: CustomUploaderInput
) => Promise<CustomUploaderResult>

export interface FileUploadLabels {
  close: string
  select: string
  uploading: string
  completed: string
  retry: string
  cancel: string
  remove: string
  preview: string
  copyId: string
  copied: string
}

export interface FileUploadProps
  extends Omit<
    React.HTMLAttributes<HTMLDivElement>,
    | 'children'
    | 'onChange'
    | 'onError'
    | 'onProgress'
    | 'defaultValue'
    | 'title'
  > {
  variant?: 'dropzone' | 'button' | 'compact'
  value?: UploadedFile[]
  defaultValue?: UploadedFile[]
  /** 仅在成员或终态变化时触发，进度请用 onProgress */
  onChange?: (files: UploadedFile[]) => void
  /** 实时进度（约 100ms 节流） */
  onProgress?: (files: UploadedFile[]) => void
  multiple?: boolean
  /** MIME 或扩展名（`.pdf`），默认取 purpose 白名单 */
  accept?: string[]
  maxSize?: number
  maxFiles?: number
  maxTotalSize?: number
  draggable?: boolean
  allowPaste?: boolean
  disabled?: boolean
  purpose?: UploadPurpose
  projectId?: string
  autoUpload?: boolean
  customUploader?: CustomUploader
  onUploaded?: (file: UploadedFile) => void
  onError?: (file: UploadedFile) => void
  onRemove?: (file: UploadedFile) => void | Promise<void>
  beforeUpload?: (file: File) => string | void
  showPreview?: boolean
  /** 仅当 onUploaded 需要等解析完成时开启 */
  pollStatus?: boolean
  pollIntervalMs?: number
  pollTimeoutMs?: number
  maxConcurrent?: number
  maxRetries?: number
  sha256Mode?: 'auto' | 'always' | 'never'
  title?: React.ReactNode
  description?: React.ReactNode
  labels?: Partial<FileUploadLabels>
}
