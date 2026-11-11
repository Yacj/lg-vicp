import {
  Copy,
  Eye,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react'
import { formatBytes } from '@/lib/format-bytes'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { fileKindOf } from './lib/file-kind'
import { isActivePhase, phaseBadgeOf } from './lib/phase'
import type { FileUploadLabels, UploadedFile } from './types'
import { UploadProgress } from './upload-progress'

type UploadFileRowProps = {
  file: UploadedFile
  disabled?: boolean
  labels: FileUploadLabels
  showPreview?: boolean
  onCopy?: (file: UploadedFile) => void
  onPreview?: (file: UploadedFile) => void
  onRemove: (file: UploadedFile) => void
  onRetry: (file: UploadedFile) => void
  onCancel: (file: UploadedFile) => void
}

export function UploadFileRow({
  file,
  disabled,
  labels,
  showPreview = true,
  onCopy,
  onPreview,
  onRemove,
  onRetry,
  onCancel,
}: UploadFileRowProps) {
  const kind = fileKindOf(file.mime, file.name)
  const badge = phaseBadgeOf(file)
  const active = isActivePhase(file.phase)
  const canRetry = file.phase === 'failed' || file.phase === 'canceled'
  const canPreview = showPreview && Boolean(file.fileId || file.previewUrl)

  return (
    <li
      data-phase={file.phase}
      data-slot='upload-file-row'
      className={cn(
        'flex items-center gap-3 rounded-md border border-split bg-card p-2.5 transition-colors duration-(--motion-duration)',
        'data-[phase=failed]:border-destructive-border'
      )}
    >
      <div
        className={cn(
          'relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-md border border-split',
          kind.tileClass
        )}
      >
        {file.previewUrl ? (
          <img
            src={file.previewUrl}
            alt=''
            className='absolute inset-0 size-full object-cover'
          />
        ) : (
          <kind.Icon className='size-4' aria-hidden='true' />
        )}
      </div>

      <div className='min-w-0 flex-1'>
        <div className='flex items-center gap-2'>
          <p className='truncate text-sm leading-5 text-foreground'>
            {file.name}
          </p>
          <Badge dot variant={badge.variant}>
            {badge.label}
          </Badge>
        </div>
        <p className='text-xs leading-5 text-fg-tertiary'>
          {formatBytes(file.size)} · {kind.label}
          {file.fileId ? ` · ${file.fileId.slice(0, 8)}` : ''}
        </p>
        {active ? (
          <UploadProgress
            className='mt-1.5'
            label={`${file.name} 上传进度`}
            phase={file.phase}
            value={file.progress}
          />
        ) : null}
        {file.error ? (
          <p className='mt-1 text-xs leading-5 text-destructive'>
            {file.error}
          </p>
        ) : null}
      </div>

      <div className='flex shrink-0 items-center gap-0.5'>
        {canPreview ? (
          <Button
            type='button'
            variant='ghost'
            size='icon'
            aria-label={`${labels.preview} ${file.name}`}
            disabled={disabled}
            onClick={() => onPreview?.(file)}
          >
            <Eye />
          </Button>
        ) : null}
        {file.fileId && onCopy ? (
          <Button
            type='button'
            variant='ghost'
            size='icon'
            aria-label={labels.copyId}
            disabled={disabled}
            onClick={() => onCopy(file)}
          >
            <Copy />
          </Button>
        ) : null}
        {canRetry ? (
          <Button
            type='button'
            variant='ghost'
            size='icon'
            aria-label={`${labels.retry} ${file.name}`}
            disabled={disabled}
            onClick={() => onRetry(file)}
          >
            <RotateCw />
          </Button>
        ) : null}
        {active ? (
          <Button
            type='button'
            variant='ghost'
            size='icon'
            aria-label={`${labels.cancel} ${file.name}`}
            disabled={disabled}
            onClick={() => onCancel(file)}
          >
            <X />
          </Button>
        ) : null}
        <Button
          type='button'
          variant='ghost'
          size='icon'
          aria-label={`${labels.remove} ${file.name}`}
          disabled={disabled}
          onClick={() => onRemove(file)}
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  )
}
