import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * 报告 HTML 预览：后端没有独立预览接口，预览即取 HTML 产物的预签名地址后用 iframe 内嵌。
 * 预签名地址按次生成，因此 iframe 以 url 作为 key，换地址时强制重新加载。
 */
export function ReportPreviewDialog({
  open,
  onOpenChange,
  title,
  url,
  loading = false,
  onRetry,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  url: string
  loading?: boolean
  onRetry?: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='gap-0 p-0 sm:max-w-5xl'>
        <DialogHeader className='border-b border-split px-5 py-3.5'>
          <DialogTitle className='truncate pr-8 text-base'>{title}</DialogTitle>
          <DialogDescription className='truncate text-xs'>
            {url
              ? '在线预览 HTML 产物；内容空白时可点「新窗口打开」'
              : '正在获取预览地址…'}
          </DialogDescription>
        </DialogHeader>
        <div className='h-[70vh] bg-fill/40'>
          {url ? (
            <iframe
              key={url}
              className='size-full border-0 bg-card'
              sandbox='allow-same-origin allow-scripts'
              src={url}
              title='报告预览'
            />
          ) : (
            <div className='flex size-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground'>
              {loading ? (
                <>
                  <Loader2 className='size-5 animate-spin' />
                  正在解析预览地址
                </>
              ) : (
                <>
                  预览地址不可用
                  {onRetry ? (
                    <Button size='sm' variant='outline' onClick={onRetry}>
                      重新获取
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
        <DialogFooter className='border-t border-split px-5 py-3'>
          {url ? (
            <Button
              size='sm'
              variant='outline'
              onClick={() => window.open(url, '_blank', 'noopener')}
            >
              <ExternalLink />
              新窗口打开
            </Button>
          ) : null}
          <Button size='sm' onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
