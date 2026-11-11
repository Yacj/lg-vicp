import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { toast } from 'sonner'
import {
  deletePlatformProject,
  fetchPlatformProject,
  fetchProjectAuditLogs,
  fetchProjectConversations,
} from '@/api/modules/projects'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { ProjectAuditLog, ProjectConversation } from '@/types/project'
import {
  canDeleteProjectRow,
  formatProjectVisibilityScope,
  getAiSceneLabel,
  isProjectManager,
  projectDetailTabs,
  projectStatusMeta,
  projectVisibilityMeta,
} from '@/lib/project'
import { hasMenuComponent } from '@/lib/component-registry'
import { findProjectedRoute } from '@/lib/route-resolution'
import { useMenuStore } from '@/stores/menu-store'
import { useAuthStore } from '@/stores/auth-store'
import { usePermissions } from '@/hooks/use-permissions'
import { useGoBack } from '@/hooks/use-go-back'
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProjectMemoryPanel } from './components/project-memory-panel'

const PAGE_SIZE = 10

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

function DescriptionRow({
  label,
  value,
  wide,
}: {
  label: string
  value: React.ReactNode
  wide?: boolean
}) {
  return (
    <div
      className={
        wide
          ? 'grid gap-1 border-t border-split px-4 py-3 sm:col-span-2'
          : 'grid gap-1 border-t border-split px-4 py-3'
      }
    >
      <dt className='text-xs leading-5 text-muted-foreground'>{label}</dt>
      <dd className='text-sm leading-5 break-words text-foreground'>{value}</dd>
    </div>
  )
}

export interface ProjectDetailPageProps {
  projectId: string
}

export function ProjectDetailPage({ projectId }: ProjectDetailPageProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const currentUserId = useAuthStore((state) => state.user?.id ?? null)
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin)

  const [conversationPage, setConversationPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const projection = useMenuStore((state) => state.projection)

  const canViewAuditLogs = can(['monitor:audit:list'])
  const canViewAiMemory = can(['system:ai:conversation:detail'])
  const canViewReports = can(['system:report:generate'])

  /** 报告管理页尚未迁移时不给入口，避免点了掉进 404 */
  const reportsReady = useMemo(() => {
    if (!projection) {
      return false
    }
    const route = findProjectedRoute(projection.routes, '/reports/center')
    return Boolean(route && hasMenuComponent(route.componentKey))
  }, [projection])

  const tabs = useMemo(
    () =>
      projectDetailTabs({
        canViewAiMemory,
        canViewAuditLogs,
        canViewReports: canViewReports && reportsReady,
      }),
    [canViewAiMemory, canViewAuditLogs, canViewReports, reportsReady]
  )

  const [activeTab, setActiveTab] = useState('overview')

  const detailQuery = useQuery({
    queryFn: ({ signal }) => fetchPlatformProject(projectId, signal),
    queryKey: ['platform-project', projectId],
  })

  const project = detailQuery.data?.project ?? null

  const conversationsQuery = useQuery({
    enabled: activeTab === 'conversations' && Boolean(project),
    queryFn: ({ signal }) =>
      fetchProjectConversations(
        projectId,
        { page: conversationPage, pageSize: PAGE_SIZE },
        signal
      ),
    queryKey: ['platform-project-conversations', projectId, conversationPage],
  })

  const auditQuery = useQuery({
    enabled: activeTab === 'audit' && canViewAuditLogs,
    queryFn: ({ signal }) =>
      fetchProjectAuditLogs(
        projectId,
        { page: auditPage, pageSize: PAGE_SIZE },
        signal
      ),
    queryKey: ['platform-project-audit', projectId, auditPage],
  })

  const deleteMutation = useMutation({
    mutationFn: () => deletePlatformProject(projectId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result?.message || '项目已删除')
      setDeleteOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['platform-projects'] })
      await navigate({ params: { _splat: 'project' }, to: '/$' })
    },
  })

  const backToList = useCallback(() => {
    void navigate({ params: { _splat: 'project' }, to: '/$' })
  }, [navigate])

  const goBack = useGoBack(backToList)

  const openReports = useCallback(() => {
    void navigate({
      params: { _splat: 'reports/center' },
      search: { projectId },
      to: '/$',
    })
  }, [navigate, projectId])

  const canDelete = project
    ? canDeleteProjectRow(project, currentUserId, isSuperAdmin)
    : false
  const canManage = project
    ? isProjectManager(project, currentUserId, isSuperAdmin)
    : false

  if (detailQuery.isError) {
    return (
      <Page>
        <PageHeader title='项目详情' />
        <PageCard className='p-6'>
          <p className='text-sm text-destructive'>
            项目加载失败：{errorMessage(detailQuery.error)}
          </p>
          <Button
            className='mt-3'
            variant='outline'
            onClick={() => void detailQuery.refetch()}
          >
            重试
          </Button>
        </PageCard>
      </Page>
    )
  }

  const status = project ? projectStatusMeta(project.status) : null
  const visibility = project ? projectVisibilityMeta(project.visibility) : null

  return (
    <Page>
      <PageHeader
        title={project?.name ?? '项目详情'}
        breadcrumbTail={project?.name}
        back={{ label: '返回项目列表', onClick: goBack }}
        actions={
          canDelete && (
            <Button
              variant='outline'
              className='text-destructive'
              onClick={() => setDeleteOpen(true)}
            >
              删除
            </Button>
          )
        }
      >
        {project && (
          <div className='mt-2 flex flex-wrap items-center gap-2'>
            {visibility && (
              <Badge variant={visibility.tone}>{visibility.label}</Badge>
            )}
            {status && (
              <Badge dot variant={status.tone}>
                {status.label}
              </Badge>
            )}
          </div>
        )}
      </PageHeader>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(String(value))}>
        <TabsList>
          {tabs.map((tab) => (
            <TabsTrigger key={tab.key} value={tab.key}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value='overview'>
          {detailQuery.isPending ? (
            <PageCard className='p-6'>
              <p className='text-sm text-muted-foreground'>正在加载项目详情</p>
            </PageCard>
          ) : project ? (
            <PageCard className='overflow-hidden p-0'>
              <dl className='grid sm:grid-cols-2'>
                <DescriptionRow label='项目名称' value={project.name} />
                <DescriptionRow
                  label='创建用户'
                  value={project.createdByName || '—'}
                />
                <DescriptionRow
                  label='所属部门'
                  value={project.ownerDepartmentName || '—'}
                />
                <DescriptionRow
                  label='可见范围'
                  value={formatProjectVisibilityScope(project)}
                />
                <DescriptionRow label='状态' value={status?.label ?? '—'} />
                <DescriptionRow label='项目地区' value={project.region || '未填写'} />
                <DescriptionRow
                  label='建筑类型'
                  value={project.buildingType || '未填写'}
                />
                <DescriptionRow
                  label='创建时间'
                  value={formatDateTime(project.createdAt)}
                />
                <DescriptionRow
                  label='更新时间'
                  value={formatDateTime(project.updatedAt)}
                />
                <DescriptionRow
                  label='项目描述'
                  value={project.description || '暂无描述'}
                  wide
                />
              </dl>
            </PageCard>
          ) : null}
        </TabsContent>

        <TabsContent value='conversations'>
          <PageCard className='overflow-hidden p-0'>
            <Table className='min-w-4xl'>
              <TableHeader>
                <TableRow>
                  <TableHead>会话标题</TableHead>
                  <TableHead className='w-32'>场景</TableHead>
                  <TableHead className='w-22'>消息数</TableHead>
                  <TableHead className='w-38'>更新时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {conversationsQuery.isPending ? (
                  <DataTableSkeleton columnCount={4} rows={4} />
                ) : conversationsQuery.isError ? (
                  <DataTableState
                    variant='error'
                    colSpan={4}
                    onRetry={() => void conversationsQuery.refetch()}
                  />
                ) : (conversationsQuery.data?.items ?? []).length === 0 ? (
                  <DataTableState
                    variant='empty'
                    colSpan={4}
                    title='暂无 AI 会话'
                    description='该项目尚未关联 AI 会话'
                  />
                ) : (
                  (conversationsQuery.data?.items ?? []).map(
                    (conversation: ProjectConversation) => (
                      <TableRow key={conversation.id}>
                        <TableCell className='font-medium'>
                          {conversation.title || '未命名会话'}
                        </TableCell>
                        <TableCell>
                          {getAiSceneLabel(conversation.scene)}
                        </TableCell>
                        <TableCell className='tabular-nums'>
                          {conversation.messageCount}
                        </TableCell>
                        <TableCell className='text-sm text-muted-foreground'>
                          {formatDateTime(conversation.updatedAt)}
                        </TableCell>
                      </TableRow>
                    )
                  )
                )}
              </TableBody>
            </Table>
            <DataTablePagination
              className='border-t border-split'
              isFetching={conversationsQuery.isFetching}
              page={conversationPage}
              pageSize={PAGE_SIZE}
              total={conversationsQuery.data?.total ?? 0}
              onPageChange={setConversationPage}
            />
          </PageCard>
        </TabsContent>

        <TabsContent value='reports'>
          <PageCard className='grid gap-3 p-4'>
            <p className='text-sm text-muted-foreground'>
              项目报告成果在报告管理中查看、发布与下载。
            </p>
            <div>
              <Button variant='outline' onClick={openReports}>
                打开报告管理
              </Button>
            </div>
          </PageCard>
        </TabsContent>

        <TabsContent value='memory'>
          <ProjectMemoryPanel canManage={canManage} projectId={projectId} />
        </TabsContent>

        <TabsContent value='audit'>
          <PageCard className='overflow-hidden p-0'>
            <Table className='min-w-4xl'>
              <TableHeader>
                <TableRow>
                  <TableHead>动作</TableHead>
                  <TableHead className='w-48'>操作人 ID</TableHead>
                  <TableHead className='w-28'>目标类型</TableHead>
                  <TableHead className='w-34'>请求 IP</TableHead>
                  <TableHead className='w-38'>操作时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditQuery.isPending ? (
                  <DataTableSkeleton columnCount={5} rows={4} />
                ) : auditQuery.isError ? (
                  <DataTableState
                    variant='error'
                    colSpan={5}
                    onRetry={() => void auditQuery.refetch()}
                  />
                ) : (auditQuery.data?.items ?? []).length === 0 ? (
                  <DataTableState
                    variant='empty'
                    colSpan={5}
                    title='暂无操作记录'
                    description='该项目暂无操作记录'
                  />
                ) : (
                  (auditQuery.data?.items ?? []).map((log: ProjectAuditLog) => (
                    <TableRow key={log.id}>
                      <TableCell className='font-medium'>{log.action}</TableCell>
                      <TableCell>
                        <span className='font-mono text-xs text-muted-foreground'>
                          {log.actorUserId || '—'}
                        </span>
                      </TableCell>
                      <TableCell>{log.targetType || '—'}</TableCell>
                      <TableCell className='tabular-nums'>
                        {log.ip || '—'}
                      </TableCell>
                      <TableCell className='text-sm text-muted-foreground'>
                        {formatDateTime(log.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            <DataTablePagination
              className='border-t border-split'
              isFetching={auditQuery.isFetching}
              page={auditPage}
              pageSize={PAGE_SIZE}
              total={auditQuery.data?.total ?? 0}
              onPageChange={setAuditPage}
            />
          </PageCard>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={deleteOpen}
        title='删除项目'
        desc={project ? `确认删除项目「${project.name}」吗？删除后无法恢复。` : ''}
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) => !open && !deleteMutation.isPending && setDeleteOpen(false)}
        handleConfirm={() => deleteMutation.mutate()}
      />
    </Page>
  )
}

export default ProjectDetailPage
