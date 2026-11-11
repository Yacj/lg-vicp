import type {
  KnowledgeVersionIndex,
  KnowledgeWorkspace,
} from '@/types/knowledge'
import {
  formatKnowledgeDateTime,
  knowledgeIndexMeta,
  knowledgeVersionStatusMeta,
} from '@/lib/knowledge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

export interface KnowledgePublishDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspace: KnowledgeWorkspace | null
  index: KnowledgeVersionIndex | undefined
  canApprove: boolean
  canPublish: boolean
  canEdit: boolean
  busy: boolean
  onApprove: () => void
  onPublish: () => void
  onDisable: () => void
  onEnable: () => void
  onBrowseOnly: () => void
}

/**
 * 发布设置：把「审核 → 发布 → 停用/启用 → 仅浏览」放在一处。
 * 能不能发布只看后端 `canPublish` 与 `publishBlockers`，前端不自行判断。
 */
export function KnowledgePublishDrawer({
  open,
  onOpenChange,
  workspace,
  index,
  canApprove,
  canPublish,
  canEdit,
  busy,
  onApprove,
  onPublish,
  onDisable,
  onEnable,
  onBrowseOnly,
}: KnowledgePublishDrawerProps) {
  const status = workspace?.currentVersion?.status
  const versionStatus = knowledgeVersionStatusMeta(status)
  const indexMeta = knowledgeIndexMeta(index)
  const blockers = workspace?.summary.publishBlockers ?? []
  const published = status === 'PUBLISHED'
  const canPublishNow = Boolean(workspace?.summary.canPublish)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className='w-full sm:max-w-md'>
        <SheetHeader>
          <SheetTitle>发布设置</SheetTitle>
          <SheetDescription>
            发布后内容才参与问答检索；停用会立即从检索中移除，但保留原文与页面。
          </SheetDescription>
        </SheetHeader>

        <div className='grid gap-4 overflow-y-auto px-4 pb-4'>
          <div className='grid gap-2 rounded-lg border p-3 text-sm'>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground'>当前版本</span>
              <span className='font-medium'>
                V{workspace?.currentVersion?.versionNo ?? '—'} ·{' '}
                {versionStatus.label}
              </span>
            </div>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground'>问答内容</span>
              <Badge dot variant={indexMeta.tone}>
                {indexMeta.label}
              </Badge>
            </div>
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground'>上次更新</span>
              <span>{formatKnowledgeDateTime(index?.indexBuiltAt)}</span>
            </div>
          </div>

          {!canPublishNow && blockers.length > 0 && (
            <div className='rounded-lg border border-amber-500/30 bg-amber-500/5 p-3'>
              <h4 className='text-sm font-medium text-amber-700 dark:text-amber-500'>
                发布前还需完成
              </h4>
              <ul className='mt-1 grid gap-1'>
                {blockers.map((item) => (
                  <li
                    key={item}
                    className='text-sm break-words text-amber-700 dark:text-amber-500'
                  >
                    · {item}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className='grid gap-2'>
            {canApprove && status === 'DRAFT' && (
              <Button disabled={busy} onClick={onApprove}>
                审核通过
              </Button>
            )}
            {canPublish && status === 'APPROVED' && (
              <Button disabled={busy || !canPublishNow} onClick={onPublish}>
                发布
              </Button>
            )}
            {canPublish && published && (
              <Button disabled={busy} variant='outline' onClick={onDisable}>
                停用
              </Button>
            )}
            {canPublish && status === 'DISABLED' && (
              <Button disabled={busy} onClick={onEnable}>
                重新启用
              </Button>
            )}
            {canEdit && status === 'DRAFT' && (
              <Button disabled={busy} variant='outline' onClick={onBrowseOnly}>
                设为仅浏览（暂不参与问答）
              </Button>
            )}
          </div>

          {status === 'PUBLISHED' && (
            <p className='text-xs text-muted-foreground'>
              已发布版本不可直接编辑，修改内容请在「更多 → 修改内容」派生新草稿。
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
