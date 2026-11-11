import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { RotateCcw } from 'lucide-react'
import {
  fetchPublicLibraryDocuments,
} from '@/api/modules/knowledge'
import { knowledgeDocTypes, type KnowledgeDocType } from '@/types/knowledge'
import {
  formatKnowledgeDate,
  formatKnowledgePageCount,
  knowledgeDocTypeLabel,
} from '@/lib/knowledge'
import { usePageState } from '@/hooks/use-page-state'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
const COLUMN_COUNT = 6

/**
 * 公开知识（兼容）：`knowledge_documents` 里 visibility=PUBLIC + PUBLISHED 的只读视图，
 * 与独立「公开文库」（`public_library_documents`）不是同一实体，禁止合并。
 */
export function KnowledgePublicLibraryPage() {
  const navigate = useNavigate()
  const [keyword, setKeyword] = usePageState(
    'knowledge.public-library.keyword',
    ''
  )
  const [docType, setDocType] = usePageState<KnowledgeDocType | 'all'>(
    'knowledge.public-library.docType',
    'all'
  )
  const [sort, setSort] = usePageState<'latest' | 'title'>(
    'knowledge.public-library.sort',
    'latest'
  )
  const [applied, setApplied] = usePageState(
    'knowledge.public-library.applied',
    () => ({
      docType: 'all' as KnowledgeDocType | 'all',
      keyword: '',
      sort: 'latest' as 'latest' | 'title',
    })
  )
  const [page, setPage] = usePageState('knowledge.public-library.page', 1)
  const [pageSize, setPageSize] = usePageState(
    'knowledge.public-library.pageSize',
    PAGE_SIZE
  )

  const params = {
    docType: applied.docType === 'all' ? undefined : applied.docType,
    keyword: applied.keyword || undefined,
    page,
    pageSize,
    sort: applied.sort,
  }

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchPublicLibraryDocuments(params, signal),
    queryKey: ['knowledge-public-documents', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  return (
    <Page>
      <PageHeader
        title='公开知识（兼容）'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='资料名称 / 编号'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setApplied((prev) => ({ ...prev, keyword: keyword.trim() }))
                setPage(1)
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            类型
          </span>
          <Select
            items={[
              { label: '全部类型', value: 'all' },
              ...knowledgeDocTypes.map((value) => ({
                label: knowledgeDocTypeLabel(value),
                value,
              })),
            ]}
            value={docType}
            onValueChange={(value) => {
              setDocType((value ?? 'all') as KnowledgeDocType | 'all')
              setPage(1)
            }}
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部类型</SelectItem>
              {knowledgeDocTypes.map((value) => (
                <SelectItem key={value} value={value}>
                  {knowledgeDocTypeLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            排序
          </span>
          <Select
            items={[
              { label: '最近发布', value: 'latest' },
              { label: '按标题', value: 'title' },
            ]}
            value={sort}
            onValueChange={(value) => {
              setSort((value ?? 'latest') as 'latest' | 'title')
              setPage(1)
            }}
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='latest'>最近发布</SelectItem>
              <SelectItem value='title'>按标题</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setApplied({ docType, keyword: keyword.trim(), sort })
            setPage(1)
          }}
        >
          查询
        </Button>
        <Button
          variant='outline'
          onClick={() => {
            setKeyword('')
            setDocType('all')
            setSort('latest')
            setApplied({ docType: 'all', keyword: '', sort: 'latest' })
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
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          scrollRestoreKey='knowledge.public-library.scroll'
        >
          <TableHeader>
            <TableRow>
              <TableHead>资料名称</TableHead>
              <TableHead className='w-40'>编号</TableHead>
              <TableHead className='w-28'>类型</TableHead>
              <TableHead className='w-20'>页数</TableHead>
              <TableHead className='w-32'>发布时间</TableHead>
              <TableHead className='w-24'>操作</TableHead>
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
                title='还没有公开资料'
                description='在知识资料里发布并设置为公开后，会出现在这里'
              />
            ) : (
              rows.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className='truncate font-medium'>{item.title}</div>
                  </TableCell>
                  <TableCell className='font-mono text-xs text-muted-foreground'>
                    {item.docNumber || '—'}
                  </TableCell>
                  <TableCell>{knowledgeDocTypeLabel(item.docType)}</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatKnowledgePageCount(item.pageCount)}
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatKnowledgeDate(item.publishedAt)}
                  </TableCell>
                  <TableCell>
                    <Button
                      size='inline'
                      variant='link'
                      onClick={() =>
                        void navigate({
                          params: { id: item.id },
                          to: '/knowledge/public-library/$id',
                        })
                      }
                    >
                      阅读
                    </Button>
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

export default KnowledgePublicLibraryPage
