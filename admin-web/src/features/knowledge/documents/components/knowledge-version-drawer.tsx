import type { KnowledgeDocumentVersion } from '@/types/knowledge'
import {
  formatKnowledgeDate,
  knowledgeParseStatusMeta,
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

export interface KnowledgeVersionDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  versions: readonly KnowledgeDocumentVersion[]
  currentVersionId: string | null
  canClone: boolean
  canEnable: boolean
  onClone: (version: KnowledgeDocumentVersion) => void
  onEnable: (version: KnowledgeDocumentVersion) => void
}

/** 历史版本：只读流水；派生草稿与启用是唯一写操作，其余走「发布设置」 */
export function KnowledgeVersionDrawer({
  open,
  onOpenChange,
  versions,
  currentVersionId,
  canClone,
  canEnable,
  onClone,
  onEnable,
}: KnowledgeVersionDrawerProps) {
  const hasDraft = versions.some((version) => version.status === 'DRAFT')

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className='w-full sm:max-w-md'>
        <SheetHeader>
          <SheetTitle>历史版本</SheetTitle>
          <SheetDescription>
            已发布版本不可直接编辑；修改内容会派生一份继承页面与识别结果的新草稿。
          </SheetDescription>
        </SheetHeader>

        <div className='grid gap-3 overflow-y-auto px-4 pb-4'>
          {versions.length === 0 ? (
            <p className='text-sm text-muted-foreground'>还没有版本</p>
          ) : (
            versions.map((version) => {
              const status = knowledgeVersionStatusMeta(version.status)
              const parse = knowledgeParseStatusMeta(version.parseStatus)
              const isCurrent = version.id === currentVersionId
              return (
                <article key={version.id} className='rounded-lg border p-3'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='font-medium tabular-nums'>
                      V{version.version}
                    </span>
                    <Badge dot variant={status.tone}>
                      {status.label}
                    </Badge>
                    <Badge dot variant={parse.tone}>
                      {parse.label}
                    </Badge>
                    {isCurrent && <Badge variant='info'>当前</Badge>}
                  </div>
                  <div className='mt-1 text-xs text-muted-foreground'>
                    {version.pageCount ?? 0} 页 · 更新于{' '}
                    {formatKnowledgeDate(version.updatedAt)}
                    {version.approvedAt
                      ? ` · 审核于 ${formatKnowledgeDate(version.approvedAt)}`
                      : ''}
                  </div>
                  {version.changeNote && (
                    <p className='mt-1 line-clamp-2 text-sm text-muted-foreground'>
                      {version.changeNote}
                    </p>
                  )}
                  <div className='mt-2 flex flex-wrap items-center gap-3'>
                    {canClone &&
                      !hasDraft &&
                      (version.status === 'PUBLISHED' ||
                        version.status === 'DISABLED') && (
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => onClone(version)}
                        >
                          修改内容
                        </Button>
                      )}
                    {canEnable && version.status === 'DISABLED' && (
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => onEnable(version)}
                      >
                        启用
                      </Button>
                    )}
                  </div>
                </article>
              )
            })
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
