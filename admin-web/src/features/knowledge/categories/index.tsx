import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteKnowledgeCategory,
  fetchKnowledgeCategories,
  updateKnowledgeCategory,
} from '@/api/modules/knowledge'
import type { KnowledgeCategory } from '@/types/knowledge'
import { flattenCategoryTree, type CategoryTreeRow } from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { CategoryFormDialog } from './components/category-form-dialog'

const COLUMN_COUNT = 6

/** 缩进用固定档位，避免动态内联样式；分类层级一般不超过 5 层 */
const INDENT_CLASSES = ['ps-0', 'ps-4', 'ps-8', 'ps-12', 'ps-16'] as const

function indentClass(depth: number): string {
  return INDENT_CLASSES[Math.min(depth, INDENT_CLASSES.length - 1)] ?? 'ps-0'
}

const ACTION_TH =
  'sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-44 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function KnowledgeCategoriesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeCategory | null>(null)
  const [defaultParentId, setDefaultParentId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<CategoryTreeRow | null>(null)

  const canAdd = can(['system:knowledge:category:add'])
  const canEdit = can(['system:knowledge:category:edit'])
  const canRemove = can(['system:knowledge:category:remove'])

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeCategories(signal),
    queryKey: ['knowledge-categories'],
  })

  const allRows = flattenCategoryTree(listQuery.data?.items ?? [])
  const rows = appliedKeyword
    ? allRows.filter(
        (row) =>
          row.name.includes(appliedKeyword) ||
          row.code.toLowerCase().includes(appliedKeyword.toLowerCase())
      )
    : allRows

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['knowledge-categories'] })

  const toggleMutation = useMutation({
    mutationFn: (category: KnowledgeCategory) =>
      updateKnowledgeCategory(category.id, { enabled: !category.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('状态已更新')
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (category: KnowledgeCategory) =>
      deleteKnowledgeCategory(category.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      await refresh()
    },
  })

  const openCreate = (parentId = '') => {
    setEditing(null)
    setDefaultParentId(parentId)
    setFormOpen(true)
  }

  const openEdit = (category: KnowledgeCategory) => {
    setEditing(category)
    setDefaultParentId(category.parentId ?? '')
    setFormOpen(true)
  }

  return (
    <Page>
      <PageHeader
        title='资料分类'
        actions={
          canAdd ? (
            <Button onClick={() => openCreate()}>
              <Plus />
              新增分类
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-60'
            placeholder='分类名称 / 编码'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setAppliedKeyword(keyword.trim())
              }
            }}
          />
        </div>
        <Button variant='outline' onClick={() => setAppliedKeyword(keyword.trim())}>
          查询
        </Button>
        <Button
          variant='outline'
          onClick={() => {
            setKeyword('')
            setAppliedKeyword('')
          }}
        >
          <RotateCcw />
          重置
        </Button>
        <span className='pb-2 text-sm text-muted-foreground'>
          共 {rows.length} 个分类
        </span>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-64'>分类名称</TableHead>
              <TableHead className='w-40'>编码</TableHead>
              <TableHead className='w-20'>排序</TableHead>
              <TableHead>说明</TableHead>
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
                title='还没有分类'
                description='可新增第一个分类'
              />
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div
                      className={`truncate font-medium ${indentClass(row.depth)}`}
                    >
                      {row.name}
                    </div>
                  </TableCell>
                  <TableCell className='font-mono text-xs text-muted-foreground'>
                    {row.code}
                  </TableCell>
                  <TableCell className='tabular-nums'>{row.sortOrder}</TableCell>
                  <TableCell>
                    <div className='line-clamp-1 text-sm text-muted-foreground'>
                      {row.description || '—'}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={row.enabled ? 'success' : 'secondary'}>
                      {row.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canAdd && (
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => openCreate(row.id)}
                        >
                          子级
                        </Button>
                      )}
                      {canEdit && (
                        <>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(row)}
                          >
                            编辑
                          </Button>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => toggleMutation.mutate(row)}
                          >
                            {row.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      )}
                      {canRemove && (
                        <Button
                          className='text-destructive'
                          size='inline'
                          variant='link'
                          onClick={() => setDeleteTarget(row)}
                        >
                          删除
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </PageCard>

      <CategoryFormDialog
        categories={listQuery.data?.items ?? []}
        category={editing}
        defaultParentId={defaultParentId}
        open={formOpen}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除分类'
        desc={
          deleteTarget
            ? deleteTarget.childCount > 0
              ? `「${deleteTarget.name}」还有 ${deleteTarget.childCount} 个下级分类，需要先处理下级。继续将交由后端校验。`
              : `确认删除分类「${deleteTarget.name}」？已归类的资料会变成未归类。`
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

export default KnowledgeCategoriesPage
