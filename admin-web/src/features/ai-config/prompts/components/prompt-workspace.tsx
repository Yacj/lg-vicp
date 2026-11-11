import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Loader2, Save } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteAiPrompt,
  deleteAiPromptVersion,
  disableAiPrompt,
  fetchAiPromptVersions,
  publishAiPrompt,
  rollbackAiPromptVersion,
  updateAiPromptDraft,
} from '@/api/modules/ai'
import type { AiPromptTemplate, AiPromptVersion } from '@/types/ai'
import {
  formatDateTime,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import { diffPromptVersions } from '@/features/ai-config/lib/diff'
import {
  aiPromptVersionMeta,
  aiSceneLabel,
} from '@/features/ai-config/lib/labels'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { cn } from '@/lib/utils'

type PendingAction =
  | { kind: 'publish', version: AiPromptVersion }
  | { kind: 'disable' }
  | { kind: 'rollback', version: AiPromptVersion }
  | { kind: 'deleteVersion', version: AiPromptVersion }
  | { kind: 'deletePrompt' }

export interface PromptWorkspaceProps {
  canEdit: boolean
  canPublish: boolean
  canRemove: boolean
  onOpenChange: (open: boolean) => void
  open: boolean
  prompt: AiPromptTemplate | null
}

/**
 * 提示词工作台：草稿编辑 + 版本列表 + 发布 / 停用 / 回滚 / 版本对比。
 * 草稿编辑走 PATCH /draft（后端在无草稿时会自动基于当前生效版本复制一份新草稿）。
 */
export function PromptWorkspace({
  canEdit,
  canPublish,
  canRemove,
  onOpenChange,
  open,
  prompt,
}: PromptWorkspaceProps) {
  // 关闭动画期间保留面板内容，避免抽屉滑出时里面已经空了
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <SheetContent
        className='w-full gap-0 p-0 sm:max-w-4xl'
        side='right'
      >
        {present && prompt ? (
          <PromptWorkspaceBody
            canEdit={canEdit}
            canPublish={canPublish}
            canRemove={canRemove}
            key={prompt.id}
            onOpenChange={onOpenChange}
            prompt={prompt}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function PromptWorkspaceBody({
  canEdit,
  canPublish,
  canRemove,
  onOpenChange,
  prompt,
}: Omit<PromptWorkspaceProps, 'open'> & { prompt: AiPromptTemplate }) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<PendingAction | null>(null)

  const versionsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiPromptVersions(prompt.id, signal),
    queryKey: ['ai-prompt-versions', prompt.id],
  })

  const versions = useMemo(
    () => versionsQuery.data?.items ?? [],
    [versionsQuery.data]
  )
  const activeVersion =
    versions.find((item) => item.id === prompt.activeVersionId) ?? null
  const draftVersion = versions.find((item) => item.status === 'DRAFT') ?? null
  const onlyDrafts = versions.length > 0 && versions.every((item) => item.status === 'DRAFT')

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['ai-prompt-versions', prompt.id],
    })
    await queryClient.invalidateQueries({ queryKey: ['ai-prompts'] })
  }

  const actionMutation = useMutation({
    mutationFn: async (action: PendingAction) => {
      switch (action.kind) {
        case 'publish':
          return publishAiPrompt(prompt.id, action.version.id)
        case 'disable':
          return disableAiPrompt(prompt.id)
        case 'rollback':
          return rollbackAiPromptVersion(prompt.id, action.version.id)
        case 'deleteVersion':
          return deleteAiPromptVersion(prompt.id, action.version.id)
        case 'deletePrompt':
          return deleteAiPrompt(prompt.id)
      }
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result, action) => {
      toast.success(result.message)
      setPending(null)
      await invalidate()
      if (action.kind === 'deletePrompt') {
        onOpenChange(false)
      }
    },
  })

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    switch (pending.kind) {
      case 'publish':
        return {
          confirmText: '发布',
          desc: `确认发布 v${pending.version.version} 吗？发布后该场景的新请求将立即使用该版本。`,
          destructive: false,
          title: '发布提示词版本',
        }
      case 'disable':
        return {
          confirmText: '停用',
          desc: '确认停用当前生效版本吗？停用后该场景的新请求会提示配置不完整。',
          destructive: true,
          title: '停用提示词版本',
        }
      case 'rollback':
        return {
          confirmText: '回滚',
          desc: `确认基于 v${pending.version.version} 创建新草稿吗？当前草稿内容会被覆盖，新草稿需发布后生效。`,
          destructive: true,
          title: '回滚到历史版本',
        }
      case 'deleteVersion':
        return {
          confirmText: '删除',
          desc: `确认删除草稿 v${pending.version.version} 吗？删除后无法恢复。`,
          destructive: true,
          title: '删除草稿版本',
        }
      default:
        return {
          confirmText: '删除',
          desc: `确认删除提示词「${prompt.name}」吗？该模板从未发布，删除后无法恢复。`,
          destructive: true,
          title: '删除提示词模板',
        }
    }
  })()

  return (
    <>
      <SheetHeader className='border-b border-split px-5 py-3'>
        <SheetTitle className='flex flex-wrap items-center gap-2'>
          {prompt.name}
          <Badge variant={aiPromptVersionMeta(prompt.status).tone}>
            {aiPromptVersionMeta(prompt.status).label}
          </Badge>
          {prompt.enabled ? null : <Badge variant='secondary'>已停用</Badge>}
        </SheetTitle>
        <SheetDescription>
          {aiSceneLabel(prompt.scene)} · {prompt.code}
          {prompt.version ? ` · 当前版本 v${prompt.version}` : ' · 尚无生效版本'}
        </SheetDescription>
        <div className='flex flex-wrap items-center gap-2 pt-2'>
          {canPublish && activeVersion ? (
            <Button
              disabled={actionMutation.isPending}
              size='sm'
              variant='outline'
              onClick={() => setPending({ kind: 'disable' })}
            >
              停用当前版本
            </Button>
          ) : null}
          {canRemove && onlyDrafts ? (
            <Button
              disabled={actionMutation.isPending}
              size='sm'
              variant='outline'
              onClick={() => setPending({ kind: 'deletePrompt' })}
            >
              删除提示词
            </Button>
          ) : null}
        </div>
      </SheetHeader>

      <div className='min-h-0 flex-1 overflow-y-auto px-5 py-4'>
        <div className='grid gap-5'>
          <section className='grid gap-2'>
            <div className='flex items-center justify-between'>
              <h3 className='text-sm font-semibold text-foreground'>
                草稿编辑
                {draftVersion ? (
                  <span className='ms-2 text-xs font-normal text-muted-foreground'>
                    当前草稿 v{draftVersion.version}
                  </span>
                ) : null}
              </h3>
            </div>
            {versionsQuery.isPending ? (
              <div className='grid gap-2'>
                <SkeletonBlock className='h-64 w-full' />
              </div>
            ) : versionsQuery.isError ? (
              <p className='text-sm text-destructive'>
                {resolveErrorMessage(versionsQuery.error)}
              </p>
            ) : (
              <DraftEditor
                baseContent={draftVersion?.content ?? activeVersion?.content ?? prompt.systemPrompt ?? ''}
                baseNote={draftVersion?.changeNote ?? ''}
                canEdit={canEdit}
                key={draftVersion?.id ?? activeVersion?.id ?? 'empty'}
                onSaved={invalidate}
                promptId={prompt.id}
              />
            )}
          </section>

          <section className='grid gap-2'>
            <h3 className='text-sm font-semibold text-foreground'>
              版本列表（{versions.length}）
            </h3>
            <div className='overflow-hidden rounded-md border border-split'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className='w-20'>版本</TableHead>
                    <TableHead className='w-24'>状态</TableHead>
                    <TableHead>变更说明</TableHead>
                    <TableHead className='w-36'>发布时间</TableHead>
                    <TableHead className='w-44'>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {versionsQuery.isPending ? (
                    <DataTableSkeleton columnCount={5} rows={4} />
                  ) : versions.length === 0 ? (
                    <DataTableState
                      colSpan={5}
                      description='点击上方保存草稿后会生成第一个版本'
                      title='暂无版本'
                      variant='empty'
                    />
                  ) : (
                    versions.map((version) => {
                      const meta = aiPromptVersionMeta(version.status)
                      return (
                        <TableRow key={version.id}>
                          <TableCell className='text-sm text-foreground tabular-nums'>
                            v{version.version}
                          </TableCell>
                          <TableCell>
                            <Badge variant={meta.tone}>{meta.label}</Badge>
                          </TableCell>
                          <TableCell>
                            <span className='block max-w-72 truncate text-sm text-muted-foreground'>
                              {version.changeNote || '—'}
                            </span>
                          </TableCell>
                          <TableCell className='text-sm text-muted-foreground'>
                            {formatDateTime(version.publishedAt)}
                          </TableCell>
                          <TableCell>
                            <div className='flex items-center gap-3'>
                              {canPublish && version.status === 'DRAFT' ? (
                                <Button
                                  size='inline'
                                  variant='link'
                                  onClick={() =>
                                    setPending({ kind: 'publish', version })
                                  }
                                >
                                  发布
                                </Button>
                              ) : null}
                              {canEdit && version.status !== 'DISABLED' ? (
                                <Button
                                  size='inline'
                                  variant='link'
                                  onClick={() =>
                                    setPending({ kind: 'rollback', version })
                                  }
                                >
                                  回滚
                                </Button>
                              ) : null}
                              {canRemove && version.status === 'DRAFT' ? (
                                <Button
                                  className='text-destructive hover:text-destructive/80'
                                  size='inline'
                                  variant='link'
                                  onClick={() =>
                                    setPending({ kind: 'deleteVersion', version })
                                  }
                                >
                                  删除
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className='grid gap-2'>
            <h3 className='text-sm font-semibold text-foreground'>版本对比</h3>
            {versions.length < 2 ? (
              <p className='text-sm text-muted-foreground'>
                至少需要两个版本才能对比。
              </p>
            ) : (
              <VersionDiff activeVersionId={prompt.activeVersionId} versions={versions} />
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmCopy.title}
        desc={confirmCopy.desc}
        confirmText={confirmCopy.confirmText}
        destructive={confirmCopy.destructive}
        isLoading={actionMutation.isPending}
        onOpenChange={(open) =>
          !open && !actionMutation.isPending && setPending(null)
        }
        handleConfirm={() => {
          if (pending) {
            actionMutation.mutate(pending)
          }
        }}
      />
    </>
  )
}

function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-fill', className)} />
}

const draftSchema = z.object({
  changeNote: z.string().trim().max(200, '变更说明不能超过 200 个字符'),
  systemPrompt: z
    .string()
    .trim()
    .min(10, '系统指令至少需要 10 个字符')
    .max(20000, '系统指令不能超过 20000 个字符'),
})

type DraftValues = z.infer<typeof draftSchema>

function DraftEditor({
  baseContent,
  baseNote,
  canEdit,
  onSaved,
  promptId,
}: {
  baseContent: string
  baseNote: string
  canEdit: boolean
  onSaved: () => Promise<void>
  promptId: string
}) {
  const form = useForm<DraftValues>({
    defaultValues: { changeNote: baseNote, systemPrompt: baseContent },
    resolver: zodResolver(draftSchema),
  })

  const mutation = useMutation({
    mutationFn: (values: DraftValues) =>
      updateAiPromptDraft(promptId, {
        changeNote: values.changeNote || undefined,
        systemPrompt: values.systemPrompt.trim(),
      }),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      await onSaved()
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <Form {...form}>
      <form className='grid gap-3' onSubmit={submit}>
        <FormField
          control={form.control}
          name='systemPrompt'
          render={({ field }) => (
            <FormItem>
              <FormLabel>系统指令</FormLabel>
              <FormControl>
                <Textarea
                  className='min-h-64 font-mono text-sm leading-6'
                  maxLength={20000}
                  readOnly={!canEdit}
                  {...field}
                />
              </FormControl>
              <FormDescription>
                保存后生成或更新草稿，发布后才会被场景使用；支持 {'{{变量}}'} 占位。
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className='grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end'>
          <FormField
            control={form.control}
            name='changeNote'
            render={({ field }) => (
              <FormItem>
                <FormLabel>变更说明</FormLabel>
                <FormControl>
                  <Input
                    maxLength={200}
                    placeholder='选填：本次调整了什么'
                    readOnly={!canEdit}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button disabled={!canEdit || mutation.isPending} onClick={submit}>
            {mutation.isPending ? <Loader2 className='animate-spin' /> : <Save />}
            保存草稿
          </Button>
        </div>
      </form>
    </Form>
  )
}

function VersionDiff({
  activeVersionId,
  versions,
}: {
  activeVersionId: string | null
  versions: readonly AiPromptVersion[]
}) {
  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')

  const fallbackFrom =
    versions.find((item) => item.id === activeVersionId) ?? versions[1] ?? versions[0]
  const from = versions.find((item) => item.id === fromId) ?? fallbackFrom
  const to = versions.find((item) => item.id === toId) ?? versions[0]

  const diff = useMemo(
    () => (from && to ? diffPromptVersions(from.content, to.content) : []),
    [from, to]
  )

  const items = versions.map((item) => ({
    label: `v${item.version} · ${aiPromptVersionMeta(item.status).label}`,
    value: item.id,
  }))

  return (
    <div className='grid gap-2'>
      <div className='flex flex-wrap items-center gap-2'>
        <Select
          items={items}
          value={from?.id ?? null}
          onValueChange={(value) => setFromId(value ?? '')}
        >
          <SelectTrigger className='w-52'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className='text-sm text-muted-foreground'>对比</span>
        <Select
          items={items}
          value={to?.id ?? null}
          onValueChange={(value) => setToId(value ?? '')}
        >
          <SelectTrigger className='w-52'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {from && to ? (
        <div className='overflow-hidden rounded-md border border-split'>
          <div className='grid grid-cols-2 border-b border-split bg-table-header text-xs font-medium'>
            <span className='px-2 py-1.5'>旧版本 v{from.version}</span>
            <span className='border-s border-split px-2 py-1.5'>新版本 v{to.version}</span>
          </div>
          <div className='max-h-80 overflow-auto font-mono text-xs'>
            {diff.map((line, index) => (
              <div className='grid grid-cols-2' key={`${line.kind}-${index}`}>
                <div
                  className={cn(
                    'flex gap-2 px-2 py-0.5 whitespace-pre-wrap break-all',
                    line.kind === 'removed'
                      ? 'bg-destructive-bg text-destructive'
                      : 'text-muted-foreground'
                  )}
                >
                  <span className='w-8 shrink-0 text-end tabular-nums opacity-60'>
                    {line.oldLine ?? ''}
                  </span>
                  <span className='min-w-0'>{line.text}</span>
                </div>
                <div
                  className={cn(
                    'flex gap-2 border-s border-split px-2 py-0.5 whitespace-pre-wrap break-all',
                    line.kind === 'added'
                      ? 'bg-success-bg text-success'
                      : 'text-muted-foreground'
                  )}
                >
                  <span className='w-8 shrink-0 text-end tabular-nums opacity-60'>
                    {line.newLine ?? ''}
                  </span>
                  <span className='min-w-0'>{line.text}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
