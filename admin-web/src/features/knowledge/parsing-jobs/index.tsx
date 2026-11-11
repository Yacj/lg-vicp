import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { RotateCcw } from 'lucide-react'
import { fetchKnowledgeParsingJobs } from '@/api/modules/knowledge'
import { knowledgeParsingJobStatuses, type KnowledgeParsingJobStatus } from '@/types/knowledge'
import {
  formatKnowledgeDateTime,
  knowledgeParsingJobStatusMeta,
  knowledgeParsingStageLabel,
} from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
const COLUMN_COUNT = 8

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '加载失败，请稍后重试'
}

export function KnowledgeParsingJobsPage() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<KnowledgeParsingJobStatus | 'all'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const params = {
    page,
    pageSize,
    status: status === 'all' ? undefined : status,
  }

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeParsingJobs(params, signal),
    queryKey: ['knowledge-parsing-jobs', params],
    refetchInterval: 15000,
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  return (
    <Page>
      <PageHeader
        title='解析异常'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            任务状态
          </span>
          <Select
            items={[
              { label: '全部状态', value: 'all' },
              ...knowledgeParsingJobStatuses.map((value) => ({
                label: knowledgeParsingJobStatusMeta(value).label,
                value,
              })),
            ]}
            value={status}
            onValueChange={(value) => {
              setStatus((value ?? 'all') as KnowledgeParsingJobStatus | 'all')
              setPage(1)
            }}
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              {knowledgeParsingJobStatuses.map((value) => (
                <SelectItem key={value} value={value}>
                  {knowledgeParsingJobStatusMeta(value).label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setStatus('all')
            setPage(1)
          }}
        >
          <RotateCcw />
          重置
        </Button>
        <span className='pb-2 text-sm text-muted-foreground'>
          共 {total} 条任务
        </span>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-7xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead>资料</TableHead>
              <TableHead className='w-20'>版本</TableHead>
              <TableHead className='w-28'>状态</TableHead>
              <TableHead className='w-24'>进度</TableHead>
              <TableHead className='w-48'>阶段</TableHead>
              <TableHead className='w-20'>尝试</TableHead>
              <TableHead className='w-40'>开始时间</TableHead>
              <TableHead className='w-40'>结束时间</TableHead>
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
                title='没有解析任务'
                description='上传资料后会自动生成解析任务'
              />
            ) : (
              rows.map((job) => {
                const meta = knowledgeParsingJobStatusMeta(job.status)
                return (
                  <TableRow key={job.id}>
                    <TableCell>
                      {job.documentId ? (
                        <Button
                          className='h-auto max-w-full justify-start p-0 font-medium'
                          variant='link'
                          onClick={() =>
                            void navigate({
                              params: { id: job.documentId },
                              to: '/knowledge/documents/$id',
                            })
                          }
                        >
                          <span className='truncate'>
                            {job.documentTitle ?? job.documentId}
                          </span>
                        </Button>
                      ) : (
                        <span className='text-muted-foreground'>—</span>
                      )}
                      {job.userMessage && (
                        <div className='line-clamp-1 text-xs text-muted-foreground'>
                          {job.userMessage}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {job.versionNo != null ? `V${job.versionNo}` : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={meta.tone}>
                        {meta.label}
                      </Badge>
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {job.progress != null ? `${job.progress}%` : '—'}
                    </TableCell>
                    <TableCell>
                      <div className='truncate text-sm text-muted-foreground'>
                        {knowledgeParsingStageLabel(job.stage)}
                      </div>
                      {job.errorMessage && (
                        <div className='line-clamp-1 text-xs text-destructive'>
                          {job.errorMessage}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {job.attempts}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatKnowledgeDateTime(job.startedAt)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatKnowledgeDateTime(job.finishedAt)}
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
        {listQuery.isError && (
          <p className='px-4 pb-3 text-sm text-destructive'>
            {errorMessage(listQuery.error)}
          </p>
        )}
      </PageCard>
    </Page>
  )
}

export default KnowledgeParsingJobsPage
