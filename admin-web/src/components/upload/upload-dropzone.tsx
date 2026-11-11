import { useEffect, useRef, useState } from 'react'
import { UploadCloud } from 'lucide-react'
import { cn } from '@/lib/utils'

type UploadDropzoneProps = {
  id?: string
  title: React.ReactNode
  description?: React.ReactNode
  disabled?: boolean
  allowPaste?: boolean
  'aria-describedby'?: string
  'aria-invalid'?: React.AriaAttributes['aria-invalid']
  onFiles: (files: File[]) => void
  onOpen: () => void
}

/**
 * 原生拖拽投递：文件来自 DataTransfer，不是"可拖拽元素"，因此不需要 dnd-kit。
 * dragDepth 计数避免子元素 dragleave 抖动；拖拽期间在 window 上拦默认行为，防止整页被文件替换。
 */
export function UploadDropzone({
  id,
  title,
  description,
  disabled,
  allowPaste,
  onFiles,
  onOpen,
  ...aria
}: UploadDropzoneProps) {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    if (!dragging) {
      return
    }
    const prevent = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [dragging])

  const hasFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer.types ?? []).includes('Files')

  return (
    <button
      type='button'
      id={id}
      disabled={disabled}
      data-dragging={dragging}
      data-slot='upload-dropzone'
      aria-describedby={aria['aria-describedby']}
      aria-invalid={aria['aria-invalid']}
      onClick={onOpen}
      onDragEnter={(event) => {
        if (disabled || !hasFiles(event)) {
          return
        }
        event.preventDefault()
        depth.current += 1
        setDragging(true)
      }}
      onDragOver={(event) => {
        if (disabled) {
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        if (disabled) {
          return
        }
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) {
          setDragging(false)
        }
      }}
      onDrop={(event) => {
        if (disabled) {
          return
        }
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length > 0) {
          onFiles(files)
        }
      }}
      onPaste={(event) => {
        if (disabled || !allowPaste) {
          return
        }
        const files = Array.from(event.clipboardData.files)
        if (files.length > 0) {
          event.preventDefault()
          onFiles(files)
        }
      }}
      className={cn(
        'group relative flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-input bg-card px-6 py-8 text-center outline-none',
        'transition-colors duration-(--motion-duration)',
        'hover:border-ring/60 hover:bg-fill/60',
        'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20',
        'disabled:pointer-events-none disabled:opacity-60',
        'aria-invalid:border-destructive',
        'data-[dragging=true]:border-ring data-[dragging=true]:bg-primary/5'
      )}
    >
      <span className='grid size-10 place-items-center rounded-full bg-fill text-fg-tertiary transition-colors duration-(--motion-duration) group-hover:text-primary group-data-[dragging=true]:bg-primary/10 group-data-[dragging=true]:text-primary'>
        <UploadCloud className='size-5' aria-hidden='true' />
      </span>
      <span className='text-sm leading-5 font-medium text-foreground'>
        {title}
      </span>
      {description ? (
        <span className='max-w-md text-xs leading-5 text-fg-tertiary'>
          {description}
        </span>
      ) : null}
    </button>
  )
}
