import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  PUBLIC_LIBRARY_PERMISSIONS,
  type PublicLibraryCategory,
} from '@/types/public-library'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteLibraryCategory,
  fetchLibraryCategories,
  updateLibraryCategory,
} from '@/api/modules/public-library'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { LibraryCategoryDialog } from './components/library-category-dialog'

const CATEGORIES_KEY = ['library-categories'] as const
const COLUMN_COUNT = 6

type PendingAction =
  | { kind: 'toggle'; category: PublicLibraryCategory }
  | { kind: 'delete'; category: PublicLibraryCategory }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 公开文库分类：独立于知识库分类。
 *
 * 停用后不再出现在 C 端筛选，已绑定资料保留但前台不展示该分类名；
 * 分类下仍有资料时后端拒绝删除，前端直接提示后端文案。
 */
export function LibraryCategoriesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can([PUBLIC_LIBRARY_PERMISSIONS.create])
  const canEdit = can([PUBLIC_LIBRARY_PERMISSIONS.update])
  const canRemove = can([PUBLIC_LIBRARY_PERMISSIONS.delete])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<PublicLibraryCategory | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const query = useQuery({
    queryFn: ({ signal }) => fetchLibraryCategories(signal),
    queryKey: CATEGORIES_KEY,
  })

  const items = useMemo(() => {
    const list = query.data?.items ?? []
    return [...list].sort((left, right) => {
      if (left.sortOrder !== right.sortOrder) {
        return left.sortOrder - right.sortOrder
      }
      return left.name.localeCompare(right.name, 'zh-Hans-CN')
    })
  }, [query.data])

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY })
    await queryClient.invalidateQueries({ queryKey: ['library-documents'] })
  }

  const toggleMutation = useMutation({
    mutationFn: (category: PublicLibraryCategory) =>
      updateLibraryCategory(category.id, { enabled: !category.enabled }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (_result, category) => {
      toast.success(category.enabled ? '分类已停用' : '分类已启用')
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (category: PublicLibraryCategory) =>
      deleteLibraryCategory(category.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const actionPending = toggleMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='文库分类'
        actions={
          <>
            <Button
              disabled={query.isFetching}
              variant='outline'
              onClick={() => void query.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd && (
              <Button
                onClick={() => {
                  setEditing(null)
                  setDialogOpen(true)
                }}
              >
                <Plus />
                新增分类
              </Button>
            )}
          </>
        }
      />

      <PageCard className='overflow-hidden p-0'>
        <Table
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          fixed
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-64'>分类</TableHead>
              <TableHead className='min-w-64'>说明</TableHead>
              <TableHead className='w-28'>已上架资料</TableHead>
              <TableHead className='w-16'>排序</TableHead>
              <TableHead className='w-20'>状态</TableHead>
              <TableHead className='w-32'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
            ) : query.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={errorMessage(query.error)}
                variant='error'
                onRetry={() => void query.refetch()}
              />
            ) : items.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='先建分类，再把资料归入分类，C 端就能按分类筛选。'
                title='还没有文库分类'
                variant='empty'
              />
            ) : (
              items.map((category) => (
                <TableRow key={category.id}>
                  <TableCell>
                    <p className='truncate text-sm text-foreground'>
                      {category.name}
                    </p>
                    <p className='truncate font-mono text-xs text-muted-foreground'>
                      {category.code}
                    </p>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {category.description || '—'}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {category.documentCount ?? 0}
                  </TableCell>
                  <TableCell className='text-muted-foreground tabular-nums'>
                    {category.sortOrder}
                  </TableCell>
                  <TableCell>
                    <Badge
                      dot
                      variant={category.enabled ? 'success' : 'secondary'}
                    >
                      {category.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className='flex items-center gap-3'>
                      {canEdit && (
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => {
                            setEditing(category)
                            setDialogOpen(true)
                          }}
                        >
                          编辑
                        </Button>
                      )}
                      {(canEdit || canRemove) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button size='inline' variant='link' />}
                          >
                            <MoreHorizontal />
                            <span className='sr-only'>更多操作</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-32'>
                            {canEdit && (
                              <DropdownMenuItem
                                onClick={() =>
                                  setPending({ category, kind: 'toggle' })
                                }
                              >
                                {category.enabled ? '停用' : '启用'}
                              </DropdownMenuItem>
                            )}
                            {canRemove && (
                              <DropdownMenuItem
                                variant='destructive'
                                onClick={() =>
                                  setPending({ category, kind: 'delete' })
                                }
                              >
                                删除
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <div className='border-t border-split px-4 py-3 text-sm text-muted-foreground'>
          共 {items.length} 个分类
        </div>
      </PageCard>

      <LibraryCategoryDialog
        category={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refresh}
      />

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending?.kind === 'delete' ? '删除分类' : '调整分类状态'}
        desc={
          pending?.kind === 'delete'
            ? `确认删除分类「${pending.category.name}」吗？分类下仍有资料时无法删除。`
            : pending?.category.enabled
              ? `确认停用分类「${pending.category.name}」吗？停用后 C 端筛选不再展示该分类。`
              : `确认启用分类「${pending?.category.name ?? ''}」吗？启用后 C 端会重新展示该分类。`
        }
        confirmText={
          pending?.kind === 'delete'
            ? '删除'
            : pending?.category.enabled
              ? '停用'
              : '启用'
        }
        destructive={
          pending?.kind === 'delete' || Boolean(pending?.category.enabled)
        }
        isLoading={actionPending}
        onOpenChange={(open) => !open && !actionPending && setPending(null)}
        handleConfirm={() => {
          if (!pending) {
            return
          }
          if (pending.kind === 'delete') {
            deleteMutation.mutate(pending.category)
            return
          }
          toggleMutation.mutate(pending.category)
        }}
      />
    </Page>
  )
}

export default LibraryCategoriesPage
