import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { Eye, MoreHorizontal, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deletePlatformProject,
  fetchPlatformProjects,
  fetchProjectStatistics,
} from '@/api/modules/projects'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { ProjectItem, ProjectVisibility } from '@/types/project'
import {
  canDeleteProjectRow,
  formatProjectVisibilityScope,
  PROJECT_VISIBILITY_OPTIONS,
  projectStatusMeta,
  toStatisticsDisplay,
} from '@/lib/project'
import { useAuthStore } from '@/stores/auth-store'
import { usePageState } from '@/hooks/use-page-state'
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
const COLUMN_COUNT = 8

interface SearchQuery {
  keyword: string
  visibility: 'all' | ProjectVisibility
}

function createSearchQuery(): SearchQuery {
  return { keyword: '', visibility: 'all' }
}

const ACTION_TH =
  'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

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

export function ProjectCenterPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const currentUserId = useAuthStore((state) => state.user?.id ?? null)
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin)

  const [draft, setDraft] = usePageState<SearchQuery>(
    'projects.list.draft',
    createSearchQuery
  )
  const [applied, setApplied] = usePageState<SearchQuery>(
    'projects.list.applied',
    createSearchQuery
  )
  const [page, setPage] = usePageState('projects.list.page', 1)
  const [pageSize, setPageSize] = usePageState(
    'projects.list.pageSize',
    PAGE_SIZE
  )
  const [deleteTarget, setDeleteTarget] = useState<ProjectItem | null>(null)

  const queryParams = useMemo(
    () => ({
      keyword: applied.keyword.trim() || undefined,
      page,
      pageSize,
      visibility:
        applied.visibility === 'all' ? undefined : applied.visibility,
    }),
    [applied, page, pageSize]
  )

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchPlatformProjects(queryParams, signal),
    queryKey: ['platform-projects', queryParams],
  })

  const statsQuery = useQuery({
    queryFn: ({ signal }) => fetchProjectStatistics(signal),
    queryKey: ['platform-project-statistics'],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0
  const stats = toStatisticsDisplay(statsQuery.data)

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['platform-projects'] })
    await queryClient.invalidateQueries({
      queryKey: ['platform-project-statistics'],
    })
  }, [queryClient])

  const deleteMutation = useMutation({
    mutationFn: (project: ProjectItem) => deletePlatformProject(project.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result?.message || '项目已删除')
      setDeleteTarget(null)
      await refresh()
    },
  })

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  const openProject = (project: ProjectItem) => {
    void navigate({
      params: { id: project.id },
      to: '/project/$id',
    })
  }

  const statCards = [
    { label: '项目总数', value: stats.total },
    { label: '公开项目', value: stats.public },
    { label: '私有项目', value: stats.private },
    ...(stats.department === null
      ? []
      : [{ label: '部门可见', value: stats.department }]),
  ]

  return (
    <Page>
      <PageHeader
        title='项目管理'
      />

      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {statCards.map((card) => (
          <PageCard className='p-4' key={card.label}>
            <p className='text-sm leading-5 text-muted-foreground'>
              {card.label}
            </p>
            <p className='mt-1 text-xl leading-7 font-semibold tabular-nums text-foreground'>
              {statsQuery.isPending ? '—' : card.value}
            </p>
          </PageCard>
        ))}
      </div>

      {statsQuery.isError && (
        <p className='text-sm text-destructive'>
          统计加载失败：{errorMessage(statsQuery.error)}
        </p>
      )}

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-60'
            placeholder='项目名称、地区或建筑类型'
            value={draft.keyword}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, keyword: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            可见范围
          </span>
          <Select
            items={PROJECT_VISIBILITY_OPTIONS.map((option) => ({
              label: option.label,
              value: option.value,
            }))}
            value={draft.visibility}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                visibility: (value ?? 'all') as SearchQuery['visibility'],
              }))
            }
          >
            <SelectTrigger className='w-36'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROJECT_VISIBILITY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
          className='min-w-6xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          scrollRestoreKey='projects.list.scroll'
        >
          <TableHeader>
            <TableRow>
              <TableHead>项目名称</TableHead>
              <TableHead className='w-36'>创建用户</TableHead>
              <TableHead className='w-36'>所属部门</TableHead>
              <TableHead className='w-44'>可见范围</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-40'>创建时间</TableHead>
              <TableHead className='w-40'>更新时间</TableHead>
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
                title='暂无项目'
                description='暂无符合条件的项目'
              />
            ) : (
              rows.map((project) => {
                const status = projectStatusMeta(project.status)
                const canDelete = canDeleteProjectRow(
                  project,
                  currentUserId,
                  isSuperAdmin
                )
                return (
                  <TableRow key={project.id}>
                    <TableCell>
                      <button
                        className='max-w-full truncate text-start font-medium text-foreground hover:text-primary'
                        type='button'
                        onClick={() => openProject(project)}
                      >
                        {project.name}
                      </button>
                    </TableCell>
                    <TableCell>{project.createdByName || '—'}</TableCell>
                    <TableCell>{project.ownerDepartmentName || '—'}</TableCell>
                    <TableCell>{formatProjectVisibilityScope(project)}</TableCell>
                    <TableCell>
                      <Badge dot variant={status.tone}>
                        {status.label}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatDateTime(project.createdAt)}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatDateTime(project.updatedAt)}
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => openProject(project)}
                        >
                          <Eye />
                          查看
                        </Button>
                        {canDelete && (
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
                                onClick={() => setDeleteTarget(project)}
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除项目'
        desc={
          deleteTarget
            ? `确认删除项目「${deleteTarget.name}」吗？删除后无法恢复。`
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

export default ProjectCenterPage
