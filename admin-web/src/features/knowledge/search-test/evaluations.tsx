import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  createKnowledgeEvaluation,
  fetchKnowledgeEvaluations,
  judgeKnowledgeEvaluation,
} from '@/api/modules/knowledge'
import { knowledgeEvaluationJudgements, type KnowledgeEvaluation, type KnowledgeEvaluationJudgement } from '@/types/knowledge'
import {
  formatKnowledgeDateTime,
  knowledgeEvaluationJudgementMeta,
} from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH =
  'sticky right-0 z-30 w-56 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-56 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/** 后端只存「前三条结果」快照，这里按标题降级展示，不做推断 */
function resultSummary(evaluation: KnowledgeEvaluation): string {
  const results = evaluation.actualTopResults ?? []
  if (results.length === 0) {
    return '—'
  }
  return results
    .slice(0, 3)
    .map((item) => {
      const title =
        typeof item.title === 'string'
          ? item.title
          : typeof item.sourceTitle === 'string'
            ? item.sourceTitle
            : null
      const page =
        typeof item.pageLabel === 'string'
          ? item.pageLabel
          : typeof item.physicalPageNumber === 'number'
            ? String(item.physicalPageNumber)
            : null
      if (!title) {
        return '未知资料'
      }
      return page ? `${title}（第 ${page} 页）` : title
    })
    .join('；')
}

type JudgeTarget = {
  evaluation: KnowledgeEvaluation
  judgement: 'APPROVED' | 'REJECTED' | 'PARTIAL'
}

export function KnowledgeEvaluationsPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [judgement, setJudgement] = useState<
    KnowledgeEvaluationJudgement | 'all'
  >('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [judgeTarget, setJudgeTarget] = useState<JudgeTarget | null>(null)

  const canCreate = can(['system:knowledge:eval:add'])
  const canJudge = can(['system:knowledge:eval:judge'])

  const params = {
    judgement: judgement === 'all' ? undefined : judgement,
    page,
    pageSize,
  }

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeEvaluations(params, signal),
    queryKey: ['knowledge-evaluations', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const judgeMutation = useMutation({
    mutationFn: (target: JudgeTarget) =>
      judgeKnowledgeEvaluation(target.evaluation.id, {
        judgement: target.judgement,
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('判定已保存')
      setJudgeTarget(null)
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-evaluations'],
      })
    },
  })

  return (
    <Page>
      <PageHeader
        title='检索效果'
        actions={
          canCreate ? (
            <Button onClick={() => setFormOpen(true)}>
              <Plus />
              提交评测
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            判定结果
          </span>
          <Select
            items={[
              { label: '全部', value: 'all' },
              ...knowledgeEvaluationJudgements.map((value) => ({
                label: knowledgeEvaluationJudgementMeta[value].label,
                value,
              })),
            ]}
            value={judgement}
            onValueChange={(value) => {
              setJudgement(
                (value ?? 'all') as KnowledgeEvaluationJudgement | 'all'
              )
              setPage(1)
            }}
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部</SelectItem>
              {knowledgeEvaluationJudgements.map((value) => (
                <SelectItem key={value} value={value}>
                  {knowledgeEvaluationJudgementMeta[value].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setJudgement('all')
            setPage(1)
          }}
        >
          <RotateCcw />
          重置
        </Button>
        <span className='pb-2 text-sm text-muted-foreground'>
          共 {total} 条评测
        </span>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-6xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-56'>检查问题</TableHead>
              <TableHead className='w-44'>识别关键词</TableHead>
              <TableHead>找到的前三条资料</TableHead>
              <TableHead className='w-24'>判定</TableHead>
              <TableHead className='w-40'>说明</TableHead>
              <TableHead className='w-40'>提交时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMN_COUNT}
                title='还没有评测记录'
                description='在知识问答里发现问题时，可提交一条评测'
              />
            ) : (
              rows.map((evaluation) => {
                const meta =
                  knowledgeEvaluationJudgementMeta[evaluation.judgement]
                return (
                  <TableRow key={evaluation.id}>
                    <TableCell>
                      <div className='line-clamp-2 font-medium'>
                        {evaluation.query}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='line-clamp-2 text-sm text-muted-foreground'>
                        {(evaluation.parsedKeywords ?? []).join('、') || '—'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='line-clamp-2 text-sm text-muted-foreground'>
                        {resultSummary(evaluation)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={meta.tone}>
                        {meta.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className='line-clamp-2 text-sm text-muted-foreground'>
                        {evaluation.note || '—'}
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatKnowledgeDateTime(evaluation.createdAt)}
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      {canJudge ? (
                        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setJudgeTarget({
                                evaluation,
                                judgement: 'APPROVED',
                              })
                            }
                          >
                            通过
                          </Button>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setJudgeTarget({
                                evaluation,
                                judgement: 'PARTIAL',
                              })
                            }
                          >
                            部分通过
                          </Button>
                          <Button
                            className='text-destructive'
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setJudgeTarget({
                                evaluation,
                                judgement: 'REJECTED',
                              })
                            }
                          >
                            不通过
                          </Button>
                        </div>
                      ) : (
                        <span className='text-sm text-muted-foreground'>—</span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={listQuery.isFetching}
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <EvaluationCreateDialog
        open={formOpen}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(judgeTarget)}
        title={
          judgeTarget
            ? `判定为「${knowledgeEvaluationJudgementMeta[judgeTarget.judgement].label}」`
            : '判定'
        }
        desc={
          judgeTarget
            ? `问题：${judgeTarget.evaluation.query}`
            : ''
        }
        confirmText='确认判定'
        destructive={judgeTarget?.judgement === 'REJECTED'}
        isLoading={judgeMutation.isPending}
        onOpenChange={(open) => !open && setJudgeTarget(null)}
        handleConfirm={() => {
          if (judgeTarget) {
            judgeMutation.mutate(judgeTarget)
          }
        }}
      />
    </Page>
  )
}

function EvaluationCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <EvaluationCreateForm
          key={open ? 'open' : 'closed'}
          onCancel={() => onOpenChange(false)}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function EvaluationCreateForm({
  onCancel,
  onSaved,
}: {
  onCancel: () => void
  onSaved: () => void
}) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [expectedDocumentId, setExpectedDocumentId] = useState('')
  const [expectedPage, setExpectedPage] = useState('')

  const mutation = useMutation({
    mutationFn: () =>
      createKnowledgeEvaluation({
        expectedDocumentId: expectedDocumentId.trim() || undefined,
        expectedPage: expectedPage.trim() ? Number(expectedPage) : undefined,
        query: query.trim(),
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已提交评测，后端会记录当前检索结果')
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-evaluations'],
      })
      onSaved()
    },
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>提交检索评测</DialogTitle>
        <DialogDescription>
          填写「应该找到哪份资料的哪一页」，系统会保存当前检索结果供人工判定。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-1.5'>
          <Label htmlFor='evaluation-query'>检查问题</Label>
          <Input
            id='evaluation-query'
            placeholder='用用户会输入的说法'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='evaluation-doc'>预期资料 ID</Label>
            <Input
              id='evaluation-doc'
              placeholder='可留空'
              value={expectedDocumentId}
              onChange={(event) => setExpectedDocumentId(event.target.value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='evaluation-page'>预期页码</Label>
            <Input
              id='evaluation-page'
              inputMode='numeric'
              placeholder='可留空'
              value={expectedPage}
              onChange={(event) => setExpectedPage(event.target.value)}
            />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button
          disabled={!query.trim() || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          提交
        </Button>
      </DialogFooter>
    </>
  )
}

export default KnowledgeEvaluationsPage
