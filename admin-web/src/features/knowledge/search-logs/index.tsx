import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { fetchKnowledgeSearchLogs } from '@/api/modules/knowledge'
import { formatKnowledgeDateTime } from '@/lib/knowledge'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

/** 检索日志只读：不提供删除与导出，避免把用户问题当成运营数据搬走 */
export function KnowledgeSearchLogsPage() {
  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)

  const params = {
    keyword: appliedKeyword || undefined,
    page,
    pageSize,
  }

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeSearchLogs(params, signal),
    queryKey: ['knowledge-search-logs', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  return (
    <Page>
      <PageHeader
        title='检索日志'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-60'
            placeholder='原始词 / 归一化词'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setAppliedKeyword(keyword.trim())
                setPage(1)
              }
            }}
          />
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setAppliedKeyword(keyword.trim())
            setPage(1)
          }}
        >
          查询
        </Button>
        <Button
          variant='outline'
          onClick={() => {
            setKeyword('')
            setAppliedKeyword('')
            setPage(1)
          }}
        >
          <RotateCcw />
          重置
        </Button>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-7xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>时间</TableHead>
              <TableHead className='w-32'>用户</TableHead>
              <TableHead className='w-64'>原始检索词</TableHead>
              <TableHead className='w-64'>归一化词</TableHead>
              <TableHead className='w-28'>匹配方式</TableHead>
              <TableHead>最高命中</TableHead>
              <TableHead className='w-20'>命中数</TableHead>
              <TableHead className='w-24'>耗时</TableHead>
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
                title='还没有检索记录'
                description='用户在问答页发起检索后会记录在这里'
              />
            ) : (
              rows.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatKnowledgeDateTime(log.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className='truncate text-sm'>
                      {log.userName || '—'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='truncate'>{log.rawQuery}</div>
                  </TableCell>
                  <TableCell>
                    <div className='truncate text-sm text-muted-foreground'>
                      {log.normalizedQuery || '—'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='truncate text-sm text-muted-foreground'>
                      {log.matchMode || '—'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='truncate'>{log.topHitTitle || '未命中'}</div>
                    {log.topHitScore != null && (
                      <div className='text-xs text-muted-foreground tabular-nums'>
                        得分 {log.topHitScore.toFixed(3)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {log.hitCount ?? '—'}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {log.tookMs != null ? `${log.tookMs} ms` : '—'}
                  </TableCell>
                </TableRow>
              ))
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
    </Page>
  )
}

export default KnowledgeSearchLogsPage
