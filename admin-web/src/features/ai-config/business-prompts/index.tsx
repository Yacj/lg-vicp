import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Loader2, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchBusinessPrompts,
  resetBusinessPrompt,
  updateBusinessPrompt,
} from '@/api/modules/ai'
import type { BusinessPromptItem } from '@/types/business-prompt'
import { usePermissions } from '@/hooks/use-permissions'
import {
  formatDateTime,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

const QUERY_KEY = ['ai-business-prompts'] as const

const schema = z.object({
  content: z
    .string()
    .trim()
    .min(10, '提示词内容至少需要 10 个字符')
    .max(20000, '提示词内容不能超过 20000 个字符'),
})

type Values = z.infer<typeof schema>

/**
 * 业务提示词：平台预置的提示词目录，只能编辑正文或恢复默认。
 * 权限沿用后端 `system:ai:prompt:list|edit`（旧管理端使用 edit，这里兼容 update）。
 */
export function AiBusinessPromptsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canUpdate = can(['system:ai:prompt:update', 'system:ai:prompt:edit'])

  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [overrides, setOverrides] = useState<Record<string, BusinessPromptItem>>({})
  const [resetNonce, setResetNonce] = useState(0)
  const [resetTarget, setResetTarget] = useState<BusinessPromptItem | null>(null)

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchBusinessPrompts(signal),
    queryKey: QUERY_KEY,
  })

  const items = useMemo(() => {
    const source = listQuery.data?.items ?? []
    return source.map((item) => overrides[item.code] ?? item)
  }, [listQuery.data, overrides])

  const selected = items.find((item) => item.code === selectedCode) ?? items[0] ?? null

  const resetMutation = useMutation({
    mutationFn: (code: string) => resetBusinessPrompt(code),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setOverrides((prev) => ({ ...prev, [result.prompt.code]: result.prompt }))
      setResetNonce((prev) => prev + 1)
      setResetTarget(null)
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })

  return (
    <Page>
      <PageHeader
        title='业务提示词'
        actions={
          <Button
            disabled={listQuery.isFetching}
            variant='outline'
            onClick={() => void listQuery.refetch()}
          >
            <RotateCcw />
            刷新
          </Button>
        }
      />

      <div className='grid min-h-0 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]'>
        <PageCard className='flex min-h-0 flex-col overflow-hidden p-0'>
          <div className='border-b border-split px-4 py-3'>
            <p className='text-sm font-medium text-foreground'>提示词目录</p>
            <p className='text-xs text-muted-foreground'>共 {items.length} 项</p>
          </div>
          <div className='min-h-0 flex-1 overflow-y-auto p-2'>
            {listQuery.isPending ? (
              <div className='grid gap-2 p-2'>
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton className='h-12 w-full' key={index} />
                ))}
              </div>
            ) : listQuery.isError ? (
              <div className='p-2 text-sm text-destructive'>
                {resolveErrorMessage(listQuery.error)}
              </div>
            ) : items.length === 0 ? (
              <div className='p-2 text-sm text-muted-foreground'>暂无提示词</div>
            ) : (
              <ul className='grid gap-1'>
                {items.map((item) => {
                  const active = selected?.code === item.code
                  return (
                    <li key={item.code}>
                      <button
                        className={cn(
                          'flex w-full flex-col items-start gap-1 rounded-md px-3 py-2 text-start transition-colors',
                          active
                            ? 'bg-fill-strong text-foreground'
                            : 'text-muted-foreground hover:bg-fill hover:text-foreground'
                        )}
                        onClick={() => setSelectedCode(item.code)}
                        type='button'
                      >
                        <span className='flex w-full items-center justify-between gap-2'>
                          <span className='truncate text-sm font-medium'>
                            {item.name}
                          </span>
                          {item.enabled ? null : (
                            <Badge variant='secondary'>停用</Badge>
                          )}
                        </span>
                        <span className='truncate font-mono text-xs text-muted-foreground'>
                          {item.code}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </PageCard>

        <PageCard className='min-h-0 p-0'>
          {selected ? (
            <BusinessPromptEditor
              canUpdate={canUpdate}
              item={selected}
              key={`${selected.code}:${resetNonce}`}
              onRequestReset={setResetTarget}
            />
          ) : (
            <div className='flex min-h-60 flex-col items-center justify-center gap-1 p-6 text-center'>
              <p className='text-sm text-foreground'>暂无提示词</p>
              <p className='text-xs text-muted-foreground'>
                提示词目录由平台预置，无需新增。
              </p>
            </div>
          )}
        </PageCard>
      </div>

      <ConfirmDialog
        open={Boolean(resetTarget)}
        title='恢复默认提示词'
        desc={
          resetTarget
            ? `确认将「${resetTarget.name}」恢复为系统内置默认内容吗？当前已保存的自定义内容会被覆盖。`
            : ''
        }
        confirmText='恢复默认'
        destructive
        isLoading={resetMutation.isPending}
        onOpenChange={(open) =>
          !open && !resetMutation.isPending && setResetTarget(null)
        }
        handleConfirm={() => {
          if (resetTarget) {
            resetMutation.mutate(resetTarget.code)
          }
        }}
      />
    </Page>
  )
}

function BusinessPromptEditor({
  canUpdate,
  item,
  onRequestReset,
}: {
  canUpdate: boolean
  item: BusinessPromptItem
  onRequestReset: (item: BusinessPromptItem) => void
}) {
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: { content: item.content },
    resolver: zodResolver(schema),
  })

  const content = useWatch({ control: form.control, name: 'content' })

  const saveMutation = useMutation({
    mutationFn: (values: Values) =>
      updateBusinessPrompt(item.code, { content: values.content.trim() }),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
  })

  const submit = form.handleSubmit((values) => saveMutation.mutate(values))

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex flex-wrap items-start justify-between gap-3 border-b border-split px-4 py-3'>
        <div className='min-w-0'>
          <div className='flex items-center gap-2'>
            <h2 className='truncate text-base font-semibold text-foreground'>
              {item.name}
            </h2>
            <Badge variant={item.enabled ? 'success' : 'secondary'}>
              {item.enabled ? '启用' : '停用'}
            </Badge>
          </div>
          <p className='mt-1 text-xs text-muted-foreground'>
            {item.description || '平台内置业务提示词'}
          </p>
          <p className='mt-1 text-xs text-muted-foreground'>
            {item.code} · 最近更新 {formatDateTime(item.updatedAt)}
            {item.updatedBy ? ` · ${item.updatedBy}` : ''}
          </p>
        </div>
        <div className='flex items-center gap-2'>
          <Button
            disabled={!canUpdate || saveMutation.isPending}
            variant='outline'
            onClick={() => onRequestReset(item)}
          >
            恢复默认
          </Button>
          <Button disabled={!canUpdate || saveMutation.isPending} onClick={submit}>
            {saveMutation.isPending ? <Loader2 className='animate-spin' /> : <Save />}
            保存
          </Button>
        </div>
      </div>

      <Form {...form}>
        <form
          className='flex min-h-0 flex-1 flex-col gap-3 px-4 py-4'
          onSubmit={submit}
        >
          <FormField
            control={form.control}
            name='content'
            render={({ field }) => (
              <FormItem className='flex min-h-0 flex-1 flex-col'>
                <div className='flex items-center justify-between'>
                  <FormLabel>提示词正文</FormLabel>
                  <span className='text-xs text-muted-foreground tabular-nums'>
                    {content.trim().length} 字符
                  </span>
                </div>
                <FormControl>
                  <Textarea
                    className='min-h-80 flex-1 font-mono text-sm leading-6'
                    maxLength={20000}
                    readOnly={!canUpdate}
                    {...field}
                  />
                </FormControl>
                <FormDescription>
                  只需描述该场景要关注什么，不必重复全局回答规则。
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </div>
  )
}

export default AiBusinessPromptsPage
