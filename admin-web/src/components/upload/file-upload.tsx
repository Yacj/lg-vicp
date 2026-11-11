import { useMemo, useRef, useState } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { PURPOSE_LIMITS } from '@/api/modules/files'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { fileKindOf } from './lib/file-kind'
import { buildAcceptAttr } from './lib/mime'
import { UploadDropzone } from './upload-dropzone'
import { UploadFileRow } from './upload-file-row'
import { UploadPreviewDialog } from './upload-preview-dialog'
import { UploadProgress } from './upload-progress'
import { useFileUpload } from './use-file-upload'
import { DEFAULT_LABELS } from './labels'
import type { FileUploadProps, UploadedFile } from './types'
import { formatBytes } from '@/lib/format-bytes'


export function FileUpload({
  variant = 'dropzone',
  value,
  defaultValue,
  onChange,
  onProgress,
  multiple = true,
  accept,
  maxSize,
  maxFiles,
  maxTotalSize,
  draggable,
  allowPaste = false,
  disabled = false,
  purpose = 'GENERAL',
  projectId,
  autoUpload = true,
  customUploader,
  onUploaded,
  onError,
  onRemove,
  beforeUpload,
  showPreview = true,
  pollStatus = true,
  maxConcurrent,
  maxRetries,
  sha256Mode,
  title,
  description,
  labels,
  className,
  ...rest
}: FileUploadProps) {
  const text = useMemo(() => ({ ...DEFAULT_LABELS, ...labels }), [labels])
  const canDrag = draggable ?? true
  const inputRef = useRef<HTMLInputElement>(null)
  const [previewFile, setPreviewFile] = useState<UploadedFile | null>(null)

  const {
    items,
    addFiles,
    remove,
    retry,
    cancel,
    rejections,
    dismissRejections,
    isUploading,
  } = useFileUpload({
    accept,
    autoUpload,
    beforeUpload,
    customUploader,
    defaultValue,
    maxConcurrent,
    maxFiles,
    maxRetries,
    maxSize,
    maxTotalSize,
    multiple,
    onChange,
    onError,
    onProgress,
    onRemove,
    onUploaded,
    pollStatus,
    projectId,
    purpose,
    sha256Mode,
    value,
  })

  const resolvedAccept = accept ?? PURPOSE_LIMITS[purpose].mimes
  const acceptAttr = buildAcceptAttr(resolvedAccept)

  const openPicker = () => {
    if (disabled) {
      return
    }
    inputRef.current?.click()
  }

  const handlePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (files && files.length > 0) {
      addFiles(files)
    }
    // 允许再次选择同一个文件
    event.target.value = ''
  }

  const handleCopy = async (file: UploadedFile) => {
    if (!file.fileId) {
      return
    }
    try {
      await navigator.clipboard.writeText(file.fileId)
      toast.success(text.copied)
    } catch {
      toast.error('复制失败，请手动选择')
    }
  }

  // 只播报最近一个终态，不随进度刷屏
  const announcement = useMemo(() => {
    const settled = [...items]
      .reverse()
      .find((item) => item.phase === 'success' || item.phase === 'failed')
    if (!settled) {
      return ''
    }
    return settled.phase === 'success'
      ? `${settled.name} 上传完成`
      : `${settled.name} 上传失败`
  }, [items])

  const listVisible = variant !== 'compact' && items.length > 0
  const firstItem = items[0]

  const summary = useMemo(() => {
    const maxLabel = formatBytes(maxSize ?? PURPOSE_LIMITS[purpose].maxBytes)
    const typeLabels = resolvedAccept
      .map((item) =>
        item.startsWith('.')
          ? item.slice(1).toUpperCase()
          : (fileKindOf(item).label === '文件' ? item : fileKindOf(item).label)
      )
      .join('、')
    return {
      description:
        description ??
        `支持 ${typeLabels}，单个文件不超过 ${maxLabel}`,
      title: title ?? '点击或拖拽文件到此处上传',
    }
  }, [description, maxSize, purpose, resolvedAccept, title])

  const uploadPercent = firstItem?.progress ?? 0

  return (
    <div
      data-disabled={disabled}
      data-slot='file-upload'
      data-variant={variant}
      className={cn('grid gap-3 data-[disabled=true]:opacity-60', className)}
      {...rest}
    >
      <input
        ref={inputRef}
        type='file'
        multiple={multiple}
        accept={acceptAttr}
        disabled={disabled}
        aria-label={text.select}
        className='sr-only'
        tabIndex={-1}
        onChange={handlePick}
      />

      {variant === 'dropzone' ? (
        <UploadDropzone
          id={rest.id}
          allowPaste={allowPaste}
          description={summary.description}
          disabled={disabled || !canDrag}
          onFiles={addFiles}
          onOpen={openPicker}
          title={summary.title}
          aria-describedby={rest['aria-describedby']}
          aria-invalid={rest['aria-invalid']}
        />
      ) : null}

      {variant === 'button' ? (
        <Button
          type='button'
          id={rest.id}
          data-slot='file-upload-trigger'
          variant='outline'
          disabled={disabled || isUploading}
          aria-describedby={rest['aria-describedby']}
          aria-invalid={rest['aria-invalid']}
          onClick={openPicker}
          className='w-fit'
        >
          {isUploading ? (
            <Loader2 className='animate-spin motion-reduce:animate-none' />
          ) : (
            <Upload />
          )}
          {isUploading ? `${text.uploading} ${Math.round(uploadPercent)}%` : text.select}
        </Button>
      ) : null}

      {variant === 'compact' ? (
        <button
          type='button'
          id={rest.id}
          data-slot='file-upload-trigger'
          disabled={disabled}
          aria-describedby={rest['aria-describedby']}
          aria-invalid={rest['aria-invalid']}
          aria-label={text.select}
          onClick={openPicker}
          className={cn(
            'group relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-full border border-dashed border-input bg-card text-fg-tertiary outline-none',
            'transition-colors duration-(--motion-duration)',
            'hover:border-ring/60 hover:text-primary',
            'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
            'disabled:opacity-60',
            'data-[phase=failed]:border-destructive'
          )}
          data-phase={firstItem?.phase ?? 'idle'}
        >
          {firstItem?.previewUrl ? (
            <img
              src={firstItem.previewUrl}
              alt=''
              className='absolute inset-0 size-full object-cover'
            />
          ) : (
            <Upload className='size-5' aria-hidden='true' />
          )}
          {firstItem && firstItem.phase !== 'success' ? (
            <span className='absolute inset-x-0 bottom-0 h-0.5 bg-fill-strong'>
              <UploadProgress
                className='h-0.5 rounded-none bg-transparent'
                label={`${firstItem.name} 上传进度`}
                phase={firstItem.phase}
                value={firstItem.progress}
              />
            </span>
          ) : null}
        </button>
      ) : null}

      {listVisible ? (
        <ul
          data-slot='upload-file-list'
          className={cn(
            'grid gap-2',
            items.length > 4 && 'max-h-80 overflow-y-auto pe-1'
          )}
        >
          {items.map((item) => (
            <UploadFileRow
              key={item.id}
              file={item}
              disabled={disabled}
              labels={text}
              showPreview={showPreview}
              onCancel={(target) => cancel(target.id)}
              onCopy={(target) => void handleCopy(target)}
              onPreview={setPreviewFile}
              onRemove={(target) => void remove(target.id)}
              onRetry={(target) => retry(target.id)}
            />
          ))}
        </ul>
      ) : null}

      {rejections.length > 0 ? (
        <div
          role='alert'
          data-slot='upload-rejections'
          className='rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-xs leading-5 text-destructive'
        >
          <div className='flex items-start justify-between gap-2'>
            <ul className='grid gap-0.5'>
              {rejections.slice(0, 3).map((item) => (
                <li key={`${item.fileName}-${item.code}-${item.reason}`}>
                  {item.fileName}：{item.reason}
                </li>
              ))}
              {rejections.length > 3 ? (
                <li>另有 {rejections.length - 3} 个文件未被接受</li>
              ) : null}
            </ul>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-6 shrink-0 text-destructive hover:text-destructive'
              aria-label='关闭提示'
              onClick={dismissRejections}
            >
              ×
            </Button>
          </div>
        </div>
      ) : null}

      <span className='sr-only' aria-live='polite' aria-atomic='true'>
        {announcement}
      </span>

      <UploadPreviewDialog
        file={previewFile}
        labels={text}
        open={Boolean(previewFile)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewFile(null)
          }
        }}
      />
    </div>
  )
}

