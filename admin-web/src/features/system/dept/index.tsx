import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronRight, MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteDepartment,
  fetchDepartmentTree,
  updateDepartmentStatus,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDepartment } from '@/types/system-org'
import { cn } from '@/lib/utils'
import {
  collectDepartmentParentIds,
  filterDepartmentTree,
  flattenDepartmentTree,
  flattenVisibleDepartmentTree,
} from '@/lib/system-org'
import { usePageState } from '@/hooks/use-page-state'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DeptFormDialog } from './components/dept-form-dialog'

const COLUMN_COUNT = 7

/** 层级缩进用固定档位，避免内联样式 */
const INDENT = ['ps-2', 'ps-6', 'ps-10', 'ps-14', 'ps-18'] as const

const ACTION_TH =
  'sticky right-0 z-30 w-56 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-56 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type PendingAction =
  | { kind: 'status'; department: SystemDepartment }
  | { kind: 'delete'; department: SystemDepartment }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function indentClass(depth: number): string {
  return INDENT[Math.min(depth, INDENT.length - 1)] ?? 'ps-2'
}

export function SystemDeptPage() {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = usePageState(
    'system.dept.draftKeyword',
    ''
  )
  const [keyword, setKeyword] = usePageState('system.dept.keyword', '')
  const [expandedIds, setExpandedIds] = usePageState<ReadonlySet<string>>(
    'system.dept.expandedIds',
    () => new Set()
  )
  const [formOpen, setFormOpen] = useState(false)
  const [editingDepartment, setEditingDepartment] =
    useState<SystemDepartment | null>(null)
  const [defaultParentId, setDefaultParentId] = useState('')
  const [pending, setPending] = useState<PendingAction | null>(null)

  const canAdd = can(['system:dept:add'])
  const canEdit = can(['system:dept:edit'])
  const canRemove = can(['system:dept:remove'])
  const canViewMembers = can(['system:user:list'])

  const treeQuery = useQuery({
    queryFn: ({ signal }) => fetchDepartmentTree(signal),
    queryKey: ['system-department-tree'],
    staleTime: 60 * 1000,
  })

  const tree = useMemo(() => treeQuery.data?.items ?? [], [treeQuery.data])

  const filteredTree = useMemo(
    () => filterDepartmentTree(tree, keyword),
    [keyword, tree]
  )

  const parentIds = useMemo(
    () => collectDepartmentParentIds(filteredTree),
    [filteredTree]
  )

  /** 搜索态强制展开全部父节点，保证命中项可见 */
  const effectiveExpanded = useMemo(() => {
    if (!keyword.trim()) {
      return expandedIds
    }
    return new Set(parentIds)
  }, [expandedIds, keyword, parentIds])

  const rows = useMemo(
    () => flattenVisibleDepartmentTree(filteredTree, effectiveExpanded),
    [effectiveExpanded, filteredTree]
  )

  const totalCount = useMemo(
    () => flattenDepartmentTree(filteredTree).length,
    [filteredTree]
  )

  const allExpanded =
    parentIds.length > 0 && parentIds.every((id) => expandedIds.has(id))

  const refresh = useCallback(
    () =>
      queryClient.invalidateQueries({ queryKey: ['system-department-tree'] }),
    [queryClient]
  )

  const statusMutation = useMutation({
    mutationFn: (department: SystemDepartment) =>
      updateDepartmentStatus(department.id, !department.enabled),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (department: SystemDepartment) =>
      deleteDepartment(department.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const toggleNode = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const toggleAll = () => {
    setExpandedIds(allExpanded ? new Set() : new Set(parentIds))
  }

  const openCreate = (parentId = '') => {
    setEditingDepartment(null)
    setDefaultParentId(parentId)
    // 先展开上级，新增成功后新子级直接可见
    if (parentId) {
      setExpandedIds((prev) => new Set(prev).add(parentId))
    }
    setFormOpen(true)
  }

  const openEdit = (department: SystemDepartment) => {
    setEditingDepartment(department)
    setDefaultParentId(department.parentId ?? '')
    setFormOpen(true)
  }

  const applySearch = () => {
    setKeyword(draftKeyword)
  }

  const resetSearch = () => {
    setDraftKeyword('')
    setKeyword('')
    setExpandedIds(new Set())
  }

  const confirmCopy = (() => {
    if (!pending) {
      return { confirmText: '', desc: '', destructive: false, title: '' }
    }
    if (pending.kind === 'delete') {
      return {
        confirmText: '删除',
        desc: `确认删除部门「${pending.department.name}」吗？存在下级部门或成员时无法删除。`,
        destructive: true,
        title: '删除部门',
      }
    }
    return pending.department.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用部门「${pending.department.name}」吗？停用后该部门不再出现在可选范围中。`,
          destructive: true,
          title: '停用部门',
        }
      : {
          confirmText: '启用',
          desc: `确认启用部门「${pending.department.name}」吗？`,
          destructive: false,
          title: '启用部门',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='部门管理'
        actions={
          <>
            <Button
              disabled={parentIds.length === 0}
              variant='outline'
              onClick={toggleAll}
            >
              {allExpanded ? '全部收起' : '全部展开'}
            </Button>
            {canAdd && (
              <Button onClick={() => openCreate()}>
                <Plus />
                新增部门
              </Button>
            )}
          </>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='部门名称、编码或负责人'
            value={draftKeyword}
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <Button variant='outline' onClick={applySearch}>
          查询
        </Button>
        <Button variant='outline' onClick={resetSearch}>
          <RotateCcw />
          重置
        </Button>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          scrollRestoreKey='system.dept.scroll'
        >
          <TableHeader>
            <TableRow>
              <TableHead>部门名称</TableHead>
              <TableHead className='w-40'>部门编码</TableHead>
              <TableHead className='w-28'>负责人</TableHead>
              <TableHead className='w-34'>联系电话</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-20'>排序</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {treeQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : treeQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void treeQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState variant='empty' colSpan={COLUMN_COUNT} />
            ) : (
              rows.map(({ node, depth, hasChildren }) => {
                const expanded = effectiveExpanded.has(node.id)
                return (
                  <TableRow key={node.id}>
                    <TableCell>
                      <div
                        className={cn(
                          'flex min-w-0 items-center gap-1',
                          indentClass(depth)
                        )}
                      >
                        {hasChildren ? (
                          <button
                            type='button'
                            className='flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground'
                            aria-expanded={expanded}
                            onClick={() => toggleNode(node.id)}
                          >
                            <ChevronRight
                              className={cn(
                                'size-4 transition-transform',
                                expanded && 'rotate-90'
                              )}
                            />
                            <span className='sr-only'>
                              {expanded ? '收起' : '展开'}
                            </span>
                          </button>
                        ) : (
                          <span className='size-5 shrink-0' />
                        )}
                        <span className='truncate font-medium'>{node.name}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className='font-mono text-xs text-muted-foreground'>
                        {node.code}
                      </span>
                    </TableCell>
                    <TableCell>{node.leader || '—'}</TableCell>
                    <TableCell className='tabular-nums'>
                      {node.phone || '—'}
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={node.enabled ? 'success' : 'secondary'}>
                        {node.enabled ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {node.sortOrder}
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canAdd && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openCreate(node.id)}
                          >
                            子级
                          </Button>
                        )}
                        {canViewMembers && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              void navigate({
                                params: { id: node.id },
                                search: { name: node.name },
                                to: '/system/dept/$id/members',
                              })
                            }
                          >
                            成员
                          </Button>
                        )}
                        {canEdit && (
                          <>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() => openEdit(node)}
                            >
                              编辑
                            </Button>
                            <Button
                              size='inline'
                              variant='link'
                              onClick={() =>
                                setPending({ department: node, kind: 'status' })
                              }
                            >
                              {node.enabled ? '停用' : '启用'}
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
                                  setPending({
                                    department: node,
                                    kind: 'delete',
                                  })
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
                )
              })
            )}
          </TableBody>
        </Table>
        <div className='border-t border-split px-4 py-3 text-sm text-muted-foreground'>
          共 {totalCount} 个部门
        </div>
      </PageCard>

      <DeptFormDialog
        defaultParentId={defaultParentId}
        department={editingDepartment}
        open={formOpen}
        tree={tree}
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
            deleteMutation.mutate(pending.department)
            return
          }
          statusMutation.mutate(pending.department)
        }}
      />
    </Page>
  )
}

export default SystemDeptPage
