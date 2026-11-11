import { useCallback, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { MoreHorizontal, Plus } from 'lucide-react'
import { toast } from 'sonner'
import {
  deletePost,
  fetchPosts,
  updatePostStatus,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemPost } from '@/types/system-org'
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
import { PostFormDialog } from './components/post-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH =
  'sticky right-0 z-30 w-40 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-40 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type PendingAction =
  | { kind: 'status'; post: SystemPost }
  | { kind: 'delete'; post: SystemPost }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function SystemPostPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editingPost, setEditingPost] = useState<SystemPost | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)

  const canAdd = can(['system:post:add'])
  const canEdit = can(['system:post:edit'])
  const canRemove = can(['system:post:remove'])

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchPosts({ page, pageSize }, signal),
    queryKey: ['system-posts', page, pageSize],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['system-posts'] }),
    [queryClient]
  )

  const statusMutation = useMutation({
    mutationFn: (post: SystemPost) => updatePostStatus(post.id, !post.enabled),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (post: SystemPost) => deletePost(post.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const openCreate = () => {
    setEditingPost(null)
    setFormOpen(true)
  }

  const openEdit = (post: SystemPost) => {
    setEditingPost(post)
    setFormOpen(true)
  }

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除岗位「${pending.post.name}」吗？删除后无法恢复。`,
        destructive: true,
        title: '删除岗位',
      }
    }
    return pending.post.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用岗位「${pending.post.name}」吗？停用后不再参与用户岗位分配。`,
          destructive: true,
          title: '停用岗位',
        }
      : {
          confirmText: '启用',
          desc: `确认启用岗位「${pending.post.name}」吗？`,
          destructive: false,
          title: '启用岗位',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='岗位管理'
        actions={
          canAdd ? (
            <Button onClick={openCreate}>
              <Plus />
              新增岗位
            </Button>
          ) : null
        }
      />

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-44'>岗位名称</TableHead>
              <TableHead className='w-44'>岗位编码</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-20'>排序</TableHead>
              <TableHead>备注</TableHead>
              <TableHead className='w-38'>更新时间</TableHead>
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
              <DataTableState variant='empty' colSpan={COLUMN_COUNT} />
            ) : (
              rows.map((post) => (
                <TableRow key={post.id}>
                  <TableCell className='font-medium'>{post.name}</TableCell>
                  <TableCell>
                    <span className='font-mono text-xs text-muted-foreground'>
                      {post.code}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge dot variant={post.enabled ? 'success' : 'secondary'}>
                      {post.enabled ? '启用' : '停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {post.sortOrder}
                  </TableCell>
                  <TableCell>
                    <div className='line-clamp-1 text-sm text-muted-foreground'>
                      {post.remark || '—'}
                    </div>
                  </TableCell>
                  <TableCell className='text-sm text-muted-foreground'>
                    {formatDateTime(post.updatedAt)}
                  </TableCell>
                  <TableCell className={ACTION_TD}>
                    <div className='flex items-center gap-3'>
                      {canEdit && (
                        <>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(post)}
                          >
                            编辑
                          </Button>
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setPending({ kind: 'status', post })
                            }
                          >
                            {post.enabled ? '停用' : '启用'}
                          </Button>
                        </>
                      )}
                      {canRemove && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button size='inline' variant='link' />}
                          >
                            <MoreHorizontal />
                            <span className='sr-only'>更多操作</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-32'>
                            <DropdownMenuItem
                              variant='destructive'
                              onClick={() =>
                                setPending({ kind: 'delete', post })
                              }
                            >
                              删除
                            </DropdownMenuItem>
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

      <PostFormDialog
        open={formOpen}
        post={editingPost}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmCopy.title}
        desc={confirmCopy.desc}
        confirmText={confirmCopy.confirmText}
        destructive={confirmCopy.destructive}
        isLoading={actionPending}
        onOpenChange={(open) => !open && !actionPending && setPending(null)}
        handleConfirm={() => {
          if (!pending) {
            return
          }
          if (pending.kind === 'delete') {
            deleteMutation.mutate(pending.post)
            return
          }
          statusMutation.mutate(pending.post)
        }}
      />
    </Page>
  )
}

export default SystemPostPage
