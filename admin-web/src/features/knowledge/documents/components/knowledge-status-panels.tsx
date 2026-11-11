import { formatBytes } from '@/lib/format-bytes'
import {
  knowledgeParsingStageLabel,
  knowledgeUserStatusMeta,
} from '@/lib/knowledge'
import type { KnowledgeWorkspace } from '@/types/knowledge'
import { PageCard } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/** 解析中：进度与阶段完全取后端 job，前端不按页数估算 */
export function KnowledgeParseStatusCard({
  workspace,
}: {
  workspace: KnowledgeWorkspace | null
}) {
  const job = workspace?.parsing.lastJob
  const progress = job?.progress ?? 0
  const file = workspace?.primaryFile

  return (
    <PageCard className='p-6'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='min-w-0'>
          <h2 className='text-sm font-semibold'>正在解析资料</h2>
          <p className='mt-1 text-sm text-muted-foreground'>
            {knowledgeParsingStageLabel(job?.stage)}
          </p>
          {file && (
            <p className='mt-1 truncate text-xs text-muted-foreground'>
              {file.name}
              {file.sizeBytes != null ? ` · ${formatBytes(file.sizeBytes)}` : ''}
            </p>
          )}
        </div>
        <Badge dot variant='info'>
          {knowledgeUserStatusMeta(workspace?.currentVersion?.userStatus).label}
        </Badge>
      </div>

      <div className='mt-4 flex items-center gap-3'>
        <div className='h-2 flex-1 overflow-hidden rounded-full bg-muted'>
          <div
            className='h-full rounded-full bg-primary transition-[width]'
            style={{ width: `${Math.min(Math.max(progress, 0), 100)}%` }}
          />
        </div>
        <span className='shrink-0 text-sm tabular-nums text-muted-foreground'>
          {progress}%
        </span>
      </div>
      {job?.attempts ? (
        <p className='mt-2 text-xs text-muted-foreground'>
          第 {job.attempts} 次尝试
        </p>
      ) : null}
      <p className='mt-3 text-xs text-muted-foreground'>
        解析完成后页面会自动出现，无需手动刷新。
      </p>
    </PageCard>
  )
}

/** 解析失败：错误文案取后端 userMessage，技术错误只做折叠提示 */
export function KnowledgeFailurePanel({
  workspace,
  canRetry,
  canReplace,
  onRetry,
  onReplace,
}: {
  workspace: KnowledgeWorkspace | null
  canRetry: boolean
  canReplace: boolean
  onRetry: () => void
  onReplace: () => void
}) {
  const job = workspace?.parsing.lastJob
  const message =
    job?.userMessage || job?.errorMessage || '系统在解析文件时遇到问题。'

  return (
    <PageCard className='p-6'>
      <h2 className='text-sm font-semibold text-destructive'>资料解析失败</h2>
      <p className='mt-2 text-sm text-muted-foreground'>{message}</p>
      {job?.errorCode && (
        <p className='mt-1 text-xs text-muted-foreground'>
          错误码：{job.errorCode}
          {job.attempts ? ` · 已尝试 ${job.attempts} 次` : ''}
        </p>
      )}
      <div className='mt-4 flex flex-wrap items-center gap-2'>
        {canRetry && (
          <Button variant='outline' onClick={onRetry}>
            重新解析
          </Button>
        )}
        {canReplace && (
          <Button variant='outline' onClick={onReplace}>
            更换文件
          </Button>
        )}
      </div>
      <p className='mt-3 text-xs text-muted-foreground'>
        扫描件没有文字层时，请更换为带文字层的 PDF，或补充可搜索文件。
      </p>
    </PageCard>
  )
}

/** 需要可搜索文字：只给两条出口，不在这里猜解析原因 */
export function KnowledgeSearchablePanel({
  canReplace,
  onReplace,
  onBrowseOnly,
}: {
  canReplace: boolean
  onReplace: () => void
  onBrowseOnly: () => void
}) {
  return (
    <PageCard className='p-6'>
      <h2 className='text-sm font-semibold text-amber-600'>
        需要补充可搜索文字
      </h2>
      <p className='mt-2 text-sm text-muted-foreground'>
        这份资料没有可提取的文字层，系统无法据此回答问题。可以更换带文字层的版本，
        或先设为仅浏览，等文件补齐后再发布。
      </p>
      <div className='mt-4 flex flex-wrap items-center gap-2'>
        {canReplace && (
          <Button variant='outline' onClick={onReplace}>
            更换为带文字层的文件
          </Button>
        )}
        <Button variant='outline' onClick={onBrowseOnly}>
          设为仅浏览
        </Button>
      </div>
    </PageCard>
  )
}
