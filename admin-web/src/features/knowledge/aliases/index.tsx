import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteKnowledgeAlias,
  fetchKnowledgeAliases,
  updateKnowledgeAlias,
} from '@/api/modules/knowledge'
import type { KnowledgeAlias } from '@/types/knowledge'
import { knowledgeTermTypeLabel } from '@/lib/knowledge'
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
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { AliasFormDialog } from './components/alias-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 6

const ACTION_TH =
  'sticky right-0 z-30 w-40 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-40 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function KnowledgeAliasesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [term, setTerm] = useState('')
  const [alias, setAlias] = useState('')
  const [applied, setApplied] = useState({ alias: '', term: '' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeAlias | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeAlias | null>(null)

  const canAdd = can(['system:knowledge:alias:add'])
  const canEdit = can(['system:knowledge:alias:edit'])
  const canRemove = can(['system:knowledge:alias:remove'])

  const params = {
    alias: applied.alias || undefined,
    page,
    pageSize,
    term: applied.term || undefined,
  }

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeAliases(params, signal),
    queryKey: ['knowledge-aliases', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['knowledge-aliases'] })

  const toggleMutation = useMutation({
    mutationFn: (item: KnowledgeAlias) =>
      updateKnowledgeAlias(item.id, { enabled: !item.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('状态已更新')
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (item: KnowledgeAlias) => deleteKnowledgeAlias(item.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      await refresh()
    },
  })

  return (
    <Page>
      <PageHeader
        title='别名词典'
        actions={
          canAdd ? (
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus />
              新增别名
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            标准术语
          </span>
          <Input
            className='w-52'
            placeholder='例如：导热系数'
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            别名
          </span>
          <Input
            className='w-52'
            placeholder='例如：导热率'
            value={alias}
            onChange={(event) => setAlias(event.target.value)}
          />
        </div>
        <Button
          variant='outline'
          onClick={() => {
            setApplied({ alias: alias.trim(), term: term.trim() })
            setPage(1)
          }}
        >
          查询
        </Button>
        <Button
          variant='outline'
          onClick={() => {
            setTerm('')
            setAlias('')
            setApplied({ alias: '', term: '' })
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
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-48'>标准术语</TableHead>
              <TableHead className='w-48'>别名</TableHead>
              <TableHead className='w-28'>类型</TableHead>
              <TableHead>作用域</TableHead>
              <TableHead className='w-24'>状态</TableHead>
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
                title='还没有别名'
                description='新增别名后，检索会把别名扩展到标准术语'
              />
            ) : (
              rows.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className='truncate font-medium'>{item.term}</div>
                  </TableCell>
                  <TableCell>
                    <div className='truncate'>{item.alias}</div>
                  </TableCell>
                  <TableCell>{knowledgeTermTypeLabel(item.termType)}</TableCell>
                  <TableCell>
                    <div className='truncate text-sm text-muted-foreground'>
                      {item.scope || '全局'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={item.enabled ? 'success' : 'secondary'}>
                      {item.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canEdit && (
                        <>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => {
                              setEditing(item)
                              setFormOpen(true)
                            }}
                          >
                            编辑
                          </Button>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => toggleMutation.mutate(item)}
                          >
                            {item.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      )}
                      {canRemove && (
                        <Button
                          className='text-destructive'
                          size='inline'
                          variant='link'
                          onClick={() => setDeleteTarget(item)}
                        >
                          删除
                        </Button>
                      )}
                      {!canEdit && !canRemove && (
                        <span className='text-sm text-muted-foreground'>—</span>
                      )}
                    </div>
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

      <AliasFormDialog
        alias={editing}
        open={formOpen}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除别名'
        desc={
          deleteTarget
            ? `确认删除「${deleteTarget.alias} → ${deleteTarget.term}」？删除后检索不再扩展这个词。`
            : ''
        }
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) =>
          !open && !deleteMutation.isPending && setDeleteTarget(null)
        }
        handleConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget)
          }
        }}
      />
    </Page>
  )
}

export default KnowledgeAliasesPage
