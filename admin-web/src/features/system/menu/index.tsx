import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  Circle,
  Folder,
  Link2,
  MoreHorizontal,
  Plus,
  RotateCcw,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteMenu,
  fetchMenus,
  updateMenuStatus,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemMenu } from '@/types/system-org'
import {
  buildMenuTree,
  collectMenuParentIds,
  filterMenuTree,
  flattenMenuTree,
  flattenVisibleMenuTree,
  menuTypeLabels,
} from '@/lib/system-menu'
import { resolveMenuIcon } from '@/components/layout/menu-icons'
import { useMenuStore } from '@/stores/menu-store'
import { usePermissions } from '@/hooks/use-permissions'
import { cn } from '@/lib/utils'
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
import { MenuFormDialog } from './components/menu-form-dialog'

const COLUMN_COUNT = 9

const INDENT = ['ps-2', 'ps-6', 'ps-10', 'ps-14', 'ps-18'] as const

const ACTION_TH =
  'sticky right-0 z-30 w-44 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-44 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type PendingAction =
  | { kind: 'status'; menu: SystemMenu }
  | { kind: 'delete'; menu: SystemMenu }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function indentClass(depth: number): string {
  return INDENT[Math.min(depth, INDENT.length - 1)] ?? 'ps-2'
}

export function SystemMenuPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [draftKeyword, setDraftKeyword] = useState('')
  const [keyword, setKeyword] = useState('')
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [formOpen, setFormOpen] = useState(false)
  const [editingMenu, setEditingMenu] = useState<SystemMenu | null>(null)
  const [defaultParentId, setDefaultParentId] = useState('')
  const [pending, setPending] = useState<PendingAction | null>(null)

  const canAdd = can(['system:menu:add'])
  const canEdit = can(['system:menu:edit'])
  const canRemove = can(['system:menu:remove'])

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchMenus(signal),
    queryKey: ['system-menus'],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])

  const tree = useMemo(() => buildMenuTree(items), [items])

  const filteredTree = useMemo(
    () => filterMenuTree(tree, keyword),
    [keyword, tree]
  )

  const parentIds = useMemo(
    () => collectMenuParentIds(filteredTree),
    [filteredTree]
  )

  const effectiveExpanded = useMemo(
    () => (keyword.trim() ? new Set(parentIds) : expandedIds),
    [expandedIds, keyword, parentIds]
  )

  const rows = useMemo(
    () => flattenVisibleMenuTree(filteredTree, effectiveExpanded),
    [effectiveExpanded, filteredTree]
  )

  const totalCount = useMemo(
    () => flattenMenuTree(filteredTree).length,
    [filteredTree]
  )

  const allExpanded =
    parentIds.length > 0 && parentIds.every((id) => expandedIds.has(id))

  /** 菜单变更后重新拉取运行时菜单，侧栏立刻生效 */
  const refreshRuntimeMenus = useCallback(async () => {
    try {
      await useMenuStore.getState().load()
    } catch {
      toast.warning('菜单已保存，但侧栏菜单刷新失败，请刷新页面')
    }
  }, [])

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['system-menus'] })
    await refreshRuntimeMenus()
  }, [queryClient, refreshRuntimeMenus])

  const statusMutation = useMutation({
    mutationFn: (menu: SystemMenu) =>
      updateMenuStatus(menu.id, !menu.enabled),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (menu: SystemMenu) => deleteMenu(menu.id),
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

  const openCreate = (parentId = '') => {
    setEditingMenu(null)
    setDefaultParentId(parentId)
    setFormOpen(true)
  }

  const openEdit = (menu: SystemMenu) => {
    setEditingMenu(menu)
    setDefaultParentId(menu.parentId ?? '')
    setFormOpen(true)
  }

  const applySearch = () => setKeyword(draftKeyword)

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
        desc: `确认删除菜单「${pending.menu.name}」吗？请先处理所有下级菜单。`,
        destructive: true,
        title: '删除菜单',
      }
    }
    return pending.menu.enabled
      ? {
          confirmText: '停用',
          desc: `确认停用菜单「${pending.menu.name}」吗？停用后该菜单及其权限码不再下发。`,
          destructive: true,
          title: '停用菜单',
        }
      : {
          confirmText: '启用',
          desc: `确认启用菜单「${pending.menu.name}」吗？`,
          destructive: false,
          title: '启用菜单',
        }
  })()

  const actionPending = statusMutation.isPending || deleteMutation.isPending

  return (
    <Page>
      <PageHeader
        title='菜单管理'
        actions={
          <>
            <Button
              disabled={parentIds.length === 0}
              variant='outline'
              onClick={() =>
                setExpandedIds(allExpanded ? new Set() : new Set(parentIds))
              }
            >
              {allExpanded ? '全部收起' : '全部展开'}
            </Button>
            {canAdd && (
              <Button onClick={() => openCreate()}>
                <Plus />
                新增菜单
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
            className='w-72'
            placeholder='名称、路径、组件或权限码'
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
          className='min-w-7xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-52'>菜单名称</TableHead>
              <TableHead className='w-16'>类型</TableHead>
              <TableHead className='w-48'>路由地址</TableHead>
              <TableHead className='w-44'>组件</TableHead>
              <TableHead className='w-44'>权限码</TableHead>
              <TableHead className='w-18'>可见</TableHead>
              <TableHead className='w-20'>状态</TableHead>
              <TableHead className='w-16'>排序</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={8} />
            ) : listQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState variant='empty' colSpan={COLUMN_COUNT} />
            ) : (
              rows.map(({ node, depth, hasChildren }) => {
                const expanded = effectiveExpanded.has(node.id)
                const Icon = resolveMenuIcon(
                  node.icon,
                  node.routePath,
                  node.menuType === 'DIRECTORY' ? Folder : Circle
                )
                const isButton = node.menuType === 'BUTTON'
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
                        <Icon className='size-4 shrink-0 text-muted-foreground' />
                        <span className='truncate'>{node.name}</span>
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {menuTypeLabels[node.menuType]}
                    </TableCell>
                    <TableCell>
                      {node.routePath ? (
                        <div className='flex items-center gap-1 font-mono text-xs text-muted-foreground'>
                          {node.isExternal && <Link2 className='size-3.5 shrink-0' />}
                          <span className='truncate'>{node.routePath}</span>
                        </div>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <div className='truncate font-mono text-xs text-muted-foreground'>
                        {node.component || '—'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='truncate font-mono text-xs text-muted-foreground'>
                        {node.permissionCode || '—'}
                      </div>
                    </TableCell>
                    <TableCell>
                      {isButton ? (
                        <span className='text-muted-foreground'>—</span>
                      ) : (
                        <Badge
                          dot
                          variant={node.visible ? 'success' : 'secondary'}
                        >
                          {node.visible ? '显示' : '隐藏'}
                        </Badge>
                      )}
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
                        {canAdd && !isButton && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openCreate(node.id)}
                          >
                            子级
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
                                setPending({ kind: 'status', menu: node })
                              }
                            >
                              {node.enabled ? '停用' : '启用'}
                            </Button>
                          </>
                        )}
                        {(canAdd || canRemove) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={<Button size='inline' variant='link' />}
                            >
                              <MoreHorizontal />
                              <span className='sr-only'>更多操作</span>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align='end' className='w-32'>
                              {canAdd && (
                                <DropdownMenuItem
                                  onClick={() => openCreate(node.parentId ?? '')}
                                >
                                  新增同级
                                </DropdownMenuItem>
                              )}
                              {canRemove && (
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() =>
                                    setPending({ kind: 'delete', menu: node })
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
                )
              })
            )}
          </TableBody>
        </Table>
        <div className='border-t border-split px-4 py-3 text-sm text-muted-foreground'>
          共 {totalCount} 个菜单
        </div>
      </PageCard>

      <MenuFormDialog
        defaultParentId={defaultParentId}
        items={items}
        menu={editingMenu}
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
            deleteMutation.mutate(pending.menu)
            return
          }
          statusMutation.mutate(pending.menu)
        }}
      />
    </Page>
  )
}

export default SystemMenuPage
