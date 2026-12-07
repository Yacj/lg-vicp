import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchPagesMissingTitle,
  fillPageTitles,
  type MissingTitlePage,
} from '@/api/modules/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '写入失败，请稍后重试'
}

const CONFIDENCE_META: Record<
  MissingTitlePage['suggestions'][number]['confidence'],
  { label: string; variant: 'success' | 'info' | 'warning' }
> = {
  HIGH: { label: '原文标题', variant: 'success' },
  MEDIUM: { label: '编号匹配', variant: 'info' },
  LOW: { label: '待核对', variant: 'warning' },
}

interface Draft {
  checked: boolean
  title: string
  systemName: string | null
}

export interface KnowledgePageTitleFillDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onApplied?: () => void
}

/**
 * 无标题页批量补标题。
 *
 * 为什么需要这个工具：参考页顶部的体系名只来自 `page_title`，
 * 识别时漏了标题，客户在推荐表上就只能看到「外墙D4-1 / 外墙D4-2」这种构造编号。
 *
 * 候选标题有两个来源：页面原文首行的表标题（最可靠）、按构造编号反查体系（备用）。
 * 写入只改展示标题，不改任何热工数值；写完会回填历史消息里已存的参考页标题。
 */
export function KnowledgePageTitleFillDialog({
  open,
  onOpenChange,
  onApplied,
}: KnowledgePageTitleFillDialogProps) {
  const queryClient = useQueryClient()
  const [changed, setChanged] = useState<Record<string, Draft>>({})

  const listQuery = useQuery({
    enabled: open,
    queryFn: ({ signal }) => fetchPagesMissingTitle(signal),
    queryKey: ['knowledge-pages-missing-title'],
  })

  const items = listQuery.data?.items ?? []

  useEffect(() => {
    if (!open) return
    setChanged({})
  }, [open])

  const drafts = useMemo(() => {
    const next: Record<string, Draft> = {}
    for (const item of items) {
      next[item.pageId] =
        changed[item.pageId] ?? {
          checked: true,
          title: item.defaultTitle,
          systemName: item.suggestions[0]?.systemName ?? null,
        }
    }
    return next
  }, [changed, items])

  const selected = items.filter(
    (item) => drafts[item.pageId]?.checked && drafts[item.pageId]?.title.trim()
  )

  const patch = (pageId: string, next: Partial<Draft>) => {
    setChanged((prev) => ({
      ...prev,
      [pageId]: { ...drafts[pageId]!, ...next },
    }))
  }

  const applyMutation = useMutation({
    mutationFn: () =>
      fillPageTitles(
        selected.map((item) => ({
          pageId: item.pageId,
          title: drafts[item.pageId]!.title.trim(),
          systemName: drafts[item.pageId]!.systemName,
        }))
      ),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(
        `已补写 ${result.updated} 页标题${
          result.skipped.length ? `，${result.skipped.length} 页跳过` : ''
        }`
      )
      const affected = result.items.reduce(
        (sum, item) => sum + item.affectedMessages,
        0
      )
      if (affected) {
        toast.message(`同时回填了 ${affected} 条历史消息里的参考页标题`)
      }
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-pages-missing-title'],
      })
      onApplied?.()
      onOpenChange(false)
    },
  })

  const toggleAll = (next: boolean) => {
    const all: Record<string, Draft> = {}
    for (const item of items) all[item.pageId] = { ...drafts[item.pageId]!, checked: next }
    setChanged((prev) => ({ ...prev, ...all }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>补全页面标题</DialogTitle>
          <DialogDescription>
            下面这些页已经有确认数据，但没有页标题，所以推荐表上只显示构造编号。
            候选标题来自页面原文首行；确认后写回标题，不影响任何热工数值。
          </DialogDescription>
        </DialogHeader>

        {listQuery.isPending ? (
          <div className='flex h-40 items-center justify-center text-sm text-muted-foreground'>
            <Loader2 className='mr-2 size-4 animate-spin' />
            正在扫描发布版本……
          </div>
        ) : listQuery.isError ? (
          <div className='flex h-40 flex-col items-center justify-center gap-3 text-sm text-muted-foreground'>
            <span>{errorMessage(listQuery.error)}</span>
            <Button size='sm' variant='outline' onClick={() => void listQuery.refetch()}>
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className='flex h-40 flex-col items-center justify-center gap-2 text-sm text-muted-foreground'>
            <Sparkles className='size-5' />
            当前发布版本里的页面都有标题了
          </div>
        ) : (
          <div className='flex max-h-[58vh] flex-col gap-2 overflow-y-auto pr-1'>
            <div className='flex items-center gap-3 border-b pb-2 text-xs text-muted-foreground'>
              <Checkbox
                aria-label='全选'
                checked={items.every((item) => drafts[item.pageId]?.checked)}
                onCheckedChange={(next) => toggleAll(Boolean(next))}
              />
              <span>共 {items.length} 页待补标题</span>
            </div>
            {items.map((item) => {
              const draft = drafts[item.pageId]!
              return (
                <div
                  key={item.pageId}
                  className='grid gap-2 rounded-md border bg-card p-3'
                >
                  <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                    <Checkbox
                      aria-label={`选择第 ${item.physicalPageNumber} 页`}
                      checked={draft.checked}
                      onCheckedChange={(next) =>
                        patch(item.pageId, { checked: Boolean(next) })
                      }
                    />
                    <span className='font-medium text-foreground'>
                      {item.documentTitle}
                    </span>
                    <span>
                      第 {item.pageLabel || item.physicalPageNumber} 页
                    </span>
                    {item.constructionCodes.length ? (
                      <span>构造 {item.constructionCodes.join(' / ')}</span>
                    ) : null}
                    {item.specClass ? <Badge variant='outline'>{item.specClass} 型</Badge> : null}
                    {item.applicationPart ? (
                      <Badge variant='outline'>
                        {item.applicationPart === 'ROOF' ? '屋面' : '外墙'}
                      </Badge>
                    ) : null}
                  </div>

                  <Input
                    value={draft.title}
                    placeholder='填写页面标题，例如：建筑外墙热工计算参考选用表（…系统）'
                    onChange={(event) =>
                      patch(item.pageId, {
                        title: event.target.value,
                        systemName: null,
                      })
                    }
                  />

                  <div className='flex flex-wrap items-center gap-2'>
                    {item.suggestions.length ? (
                      item.suggestions.map((suggestion) => {
                        const meta = CONFIDENCE_META[suggestion.confidence]
                        const active = draft.title === suggestion.title
                        return (
                          <Button
                            key={`${suggestion.source}-${suggestion.title}`}
                            className='h-auto max-w-full justify-start py-1 text-left text-xs font-normal whitespace-normal'
                            size='sm'
                            title={suggestion.reason}
                            variant={active ? 'secondary' : 'outline'}
                            onClick={() =>
                              patch(item.pageId, {
                                title: suggestion.title,
                                systemName: suggestion.systemName,
                              })
                            }
                          >
                            <Badge variant={meta.variant}>{meta.label}</Badge>
                            <span className='ml-1'>
                              {suggestion.systemName ?? suggestion.title}
                            </span>
                          </Button>
                        )
                      })
                    ) : (
                      <span className='text-xs text-muted-foreground'>
                        没有自动命中的候选，请手动填写
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            disabled={!selected.length || applyMutation.isPending}
            onClick={() => applyMutation.mutate()}
          >
            {applyMutation.isPending ? <Loader2 className='animate-spin' /> : null}
            写入 {selected.length} 页
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
