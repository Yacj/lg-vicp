import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  fetchKnowledgeRankingRules,
  updateKnowledgeRankingRule,
} from '@/api/modules/knowledge'
import type { KnowledgeRankingRule } from '@/types/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const COLUMN_COUNT = 5

const ENTRIES = [
  {
    description: '按版本检索命中，查看分块、页码与得分',
    path: 'knowledge/search-test',
    title: '知识问答',
  },
  {
    description: '失败的解析任务与错误原因',
    path: 'knowledge/parsing-jobs',
    title: '解析异常',
  },
  {
    description: '维护术语与别名映射',
    path: 'knowledge/aliases',
    title: '别名词典',
  },
  {
    description: '用户实际检索词与命中情况',
    path: 'knowledge/search-logs',
    title: '检索日志',
  },
] as const

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/** 排序规则只调权重与启停，公式本身在后端，前端不做加权计算 */
export function KnowledgeDebugPage() {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Record<string, string>>({})

  const canEdit = can(['system:knowledge:debug'])

  const rulesQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeRankingRules(signal),
    queryKey: ['knowledge-ranking-rules'],
  })

  const sorted = useMemo(
    () =>
      [...(rulesQuery.data?.items ?? [])].sort((a, b) => b.weight - a.weight),
    [rulesQuery.data]
  )

  const saveMutation = useMutation({
    mutationFn: (input: { rule: KnowledgeRankingRule; weight: number }) =>
      updateKnowledgeRankingRule(input.rule.key, { weight: input.weight }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('权重已更新')
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-ranking-rules'],
      })
    },
  })

  const toggleMutation = useMutation({
    mutationFn: (rule: KnowledgeRankingRule) =>
      updateKnowledgeRankingRule(rule.key, { enabled: !rule.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('状态已更新')
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-ranking-rules'],
      })
    },
  })

  return (
    <Page>
      <PageHeader
        title='高级调试'
      />

      <PageCard className='grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4'>
        {ENTRIES.map((entry) => (
          <button
            key={entry.path}
            className='rounded-lg border p-3 text-left transition-colors hover:border-primary/60'
            type='button'
            onClick={() =>
              void navigate({ params: { _splat: entry.path }, to: '/$' })
            }
          >
            <div className='text-sm font-medium'>{entry.title}</div>
            <div className='mt-1 text-xs text-muted-foreground'>
              {entry.description}
            </div>
          </button>
        ))}
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <div className='border-b px-4 py-3'>
          <h3 className='text-sm font-semibold'>排序规则</h3>
          <p className='mt-1 text-xs text-muted-foreground'>
            权重越高越优先；公式在后端，前端只调整参数。
          </p>
        </div>
        <Table fixed className='min-w-3xl'>
          <TableHeader>
            <TableRow>
              <TableHead className='w-52'>规则</TableHead>
              <TableHead>说明</TableHead>
              <TableHead className='w-40'>权重</TableHead>
              <TableHead className='w-24'>启用</TableHead>
              <TableHead className='w-24'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rulesQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
            ) : rulesQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void rulesQuery.refetch()}
              />
            ) : sorted.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMN_COUNT}
                title='没有可调整的排序规则'
                description='后端未返回规则时，检索使用默认排序'
              />
            ) : (
              sorted.map((rule) => {
                const value = draft[rule.key] ?? String(rule.weight)
                return (
                  <TableRow key={rule.key}>
                    <TableCell>
                      <div className='flex items-center gap-2'>
                        <span className='font-medium'>{rule.name}</span>
                        {!rule.enabled && (
                          <Badge variant='secondary'>已停用</Badge>
                        )}
                      </div>
                      <div className='font-mono text-xs text-muted-foreground'>
                        {rule.key}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='line-clamp-2 text-sm text-muted-foreground'>
                        {rule.description || '—'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Input
                        className='w-24'
                        disabled={!canEdit}
                        inputMode='decimal'
                        value={value}
                        onChange={(event) =>
                          setDraft((prev) => ({
                            ...prev,
                            [rule.key]: event.target.value,
                          }))
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={rule.enabled}
                        disabled={!canEdit}
                        onCheckedChange={() => toggleMutation.mutate(rule)}
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        disabled={
                          !canEdit ||
                          saveMutation.isPending ||
                          Number.isNaN(Number(value)) ||
                          Number(value) === rule.weight
                        }
                        size='inline'
                        variant='link'
                        onClick={() =>
                          saveMutation.mutate({
                            rule,
                            weight: Number(value),
                          })
                        }
                      >
                        保存
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </PageCard>
    </Page>
  )
}

export default KnowledgeDebugPage
