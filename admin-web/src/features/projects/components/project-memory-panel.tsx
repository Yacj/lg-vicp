import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { toast } from 'sonner'
import {
  confirmProjectAiMemory,
  fetchProjectAiMemories,
  rejectProjectAiMemory,
} from '@/api/modules/projects'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  ProjectAiMemory,
  ProjectAiMemoryView,
} from '@/types/project'
import {
  PROJECT_MEMORY_STATUS_LABELS,
  PROJECT_MEMORY_TYPE_LABELS,
  projectMemoryStatusTone,
} from '@/lib/project'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { PageCard } from '@/components/layout/page'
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

const VIEW_OPTIONS: readonly { label: string; value: ProjectAiMemoryView }[] = [
  { label: '有效记忆', value: 'active' },
  { label: '待确认', value: 'pending' },
  { label: '历史', value: 'history' },
]

type PendingAction =
  | { kind: 'confirm'; memory: ProjectAiMemory }
  | { kind: 'reject'; memory: ProjectAiMemory }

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

export interface ProjectMemoryPanelProps {
  projectId: string
  /** 仅项目创建者/超管可确认或标记无效 */
  canManage: boolean
}

export function ProjectMemoryPanel({
  projectId,
  canManage,
}: ProjectMemoryPanelProps) {
  const queryClient = useQueryClient()
  const [view, setView] = useState<ProjectAiMemoryView>('active')
  const [pending, setPending] = useState<PendingAction | null>(null)

  const memoryQuery = useQuery({
    queryFn: ({ signal }) => fetchProjectAiMemories(projectId, view, signal),
    queryKey: ['project-ai-memories', projectId, view],
  })

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ['project-ai-memories', projectId],
    })

  const confirmMutation = useMutation({
    mutationFn: (memory: ProjectAiMemory) =>
      confirmProjectAiMemory(projectId, memory.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await invalidate()
    },
  })

  const rejectMutation = useMutation({
    mutationFn: (memory: ProjectAiMemory) =>
      rejectProjectAiMemory(projectId, memory.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPending(null)
      await invalidate()
    },
  })

  const rows = memoryQuery.data?.items ?? []
  const actionPending = confirmMutation.isPending || rejectMutation.isPending

  const confirmCopy = (() => {
    if (!pending) {
      return { title: '', desc: '', confirmText: '' }
    }
    if (pending.kind === 'confirm') {
      return {
        title: pending.memory.title
          ? `确认记忆「${pending.memory.title}」`
          : '确认项目记忆',
        desc: '确认后，这条记忆可以作为项目事实注入后续对话。',
        confirmText: '确认',
      }
    }
    return {
      title: pending.memory.title
        ? `标记「${pending.memory.title}」无效`
        : '标记记忆无效',
      desc: '确认将这条记忆标记为无效吗？标记后不再作为项目事实注入。',
      confirmText: '标记无效',
    }
  })()

  return (
    <div className='grid gap-4'>
      <Tabs value={view} onValueChange={(value) => setView(value as ProjectAiMemoryView)}>
        <TabsList>
          {VIEW_OPTIONS.map((option) => (
            <TabsTrigger key={option.value} value={option.value}>
              {option.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <PageCard className='overflow-hidden p-0'>
        <Table className='min-w-5xl'>
          <TableHeader>
            <TableRow>
              <TableHead className='w-22'>类型</TableHead>
              <TableHead>内容</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-24'>已确认</TableHead>
              <TableHead className='w-32'>来源会话</TableHead>
              <TableHead className='w-38'>更新时间</TableHead>
              <TableHead className='w-40'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {memoryQuery.isPending ? (
              <DataTableSkeleton columnCount={7} rows={4} />
            ) : memoryQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={7}
                onRetry={() => void memoryQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={7}
                title='暂无 AI 记忆'
                description='该项目暂无符合当前视图的 AI 记忆'
              />
            ) : (
              rows.map((memory) => {
                const canConfirm =
                  canManage && memory.status === 'PENDING' && !memory.verified
                const canReject = canManage && memory.status !== 'REJECTED'
                return (
                  <TableRow key={memory.id}>
                    <TableCell>
                      {PROJECT_MEMORY_TYPE_LABELS[memory.memoryType] ??
                        memory.memoryType}
                    </TableCell>
                    <TableCell>
                      <div className='truncate text-sm text-foreground'>
                        {memory.title
                          ? `${memory.title}：${memory.content}`
                          : memory.content}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={projectMemoryStatusTone(memory.status)}>
                        {PROJECT_MEMORY_STATUS_LABELS[memory.status] ??
                          memory.status}
                      </Badge>
                    </TableCell>
                    <TableCell>{memory.verified ? '已确认' : '未确认'}</TableCell>
                    <TableCell>
                      {memory.sourceConversationId ? '已关联' : '—'}
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatDateTime(memory.updatedAt)}
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-3'>
                        {canConfirm && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setPending({ kind: 'confirm', memory })
                            }
                          >
                            确认
                          </Button>
                        )}
                        {canReject && (
                          <Button
                            className='text-destructive'
                            size='inline'
                            variant='link'
                            onClick={() =>
                              setPending({ kind: 'reject', memory })
                            }
                          >
                            标记无效
                          </Button>
                        )}
                        {!canConfirm && !canReject && (
                          <span className='text-sm text-muted-foreground'>—</span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </PageCard>

      <ConfirmDialog
        open={Boolean(pending)}
        title={confirmCopy.title}
        desc={confirmCopy.desc}
        confirmText={confirmCopy.confirmText}
        destructive={pending?.kind === 'reject'}
        isLoading={actionPending}
        onOpenChange={(open) => !open && !actionPending && setPending(null)}
        handleConfirm={() => {
          if (!pending) {
            return
          }
          if (pending.kind === 'confirm') {
            confirmMutation.mutate(pending.memory)
            return
          }
          rejectMutation.mutate(pending.memory)
        }}
      />
    </div>
  )
}
