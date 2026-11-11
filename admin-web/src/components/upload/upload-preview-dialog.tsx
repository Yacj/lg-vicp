import { useEffect, useState } from 'react'
import { fetchFileDownloadUrl, fetchFilePreview } from '@/api/modules/files'
import { formatBytes } from '@/lib/format-bytes'
import { isPdfMime } from './lib/file-kind'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import type { FileUploadLabels, UploadedFile } from './types'

type UploadPreviewDialogProps = {
  file: UploadedFile | null
  labels: FileUploadLabels
  open: boolean
  onOpenChange: (open: boolean) => void
}

type PreviewState =
  | { status: 'inline'; url: string }
  | { status: 'download' }

/**
 * 预览：图片与 SVG 一律用 <img>（<img> 内脚本不执行，规避 SVG 内联 XSS），
 * PDF 用 iframe，其余类型后端只给 DOWNLOAD，退回下载按钮。
 */
function PreviewBody({ file }: { file: UploadedFile }) {
  const [state, setState] = useState<PreviewState | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!file.fileId) {
      return
    }
    let cancelled = false
    fetchFilePreview(file.fileId)
      .then((result) => {
        if (cancelled) {
          return
        }
        if (result.mode === 'INLINE' && result.url) {
          setState({ status: 'inline', url: result.url })
        } else {
          setState({ status: 'download' })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('预览加载失败，请重试')
        }
      })
    return () => {
      cancelled = true
    }
  }, [file.fileId])

  if (file.previewUrl) {
    return (
      <img
        src={file.previewUrl}
        alt={file.name}
        className='mx-auto max-h-[70svh] w-auto rounded-md object-contain'
      />
    )
  }

  if (!file.fileId) {
    return (
      <Alert variant='destructive'>
        <AlertTitle>无法预览</AlertTitle>
        <AlertDescription>文件尚未上传完成，暂不能预览。</AlertDescription>
      </Alert>
    )
  }

  if (error) {
    return (
      <Alert variant='destructive'>
        <AlertTitle>无法预览</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  }

  if (!state) {
    return <Skeleton className='h-64 w-full' />
  }

  if (state.status === 'download') {
    return (
      <Alert>
        <AlertTitle>该类型不支持在线预览</AlertTitle>
        <AlertDescription>可以下载后用本地应用打开。</AlertDescription>
      </Alert>
    )
  }

  return isPdfMime(file.mime, file.name) ? (
    <iframe
      src={state.url}
      title={`${file.name} 预览`}
      className='h-[70svh] w-full rounded-md border border-split bg-fill'
    />
  ) : (
    <img
      src={state.url}
      alt={file.name}
      className='mx-auto max-h-[70svh] w-auto rounded-md object-contain'
    />
  )
}

export function UploadPreviewDialog({
  file,
  labels,
  open,
  onOpenChange,
}: UploadPreviewDialogProps) {
  const handleDownload = async () => {
    if (!file?.fileId) {
      return
    }
    const { url } = await fetchFileDownloadUrl(file.fileId)
    window.open(url, '_blank', 'noopener')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle className='truncate'>
            {file?.name ?? '文件预览'}
          </DialogTitle>
          <DialogDescription>
            {file
              ? `${formatBytes(file.size)} · ${file.mime || '未知类型'}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className='min-h-40'>
          {file ? <PreviewBody key={file.id} file={file} /> : null}
        </div>

        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            disabled={!file?.fileId}
            onClick={() => void handleDownload()}
          >
            下载文件
          </Button>
          <Button type='button' onClick={() => onOpenChange(false)}>
            {labels.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
