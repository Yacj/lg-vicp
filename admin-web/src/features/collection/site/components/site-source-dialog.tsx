import { Fragment, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SiteTaskListItem } from '@/types/collection'
import { BusinessError, HttpRequestError } from '@/types/error'
import { ArrowLeft, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteSiteTask,
  runSiteTask,
  updateSiteTask,
} from '@/api/modules/collection'
import { useAuthStore } from '@/stores/auth-store'
import {
  describeNextRun,
  formatDateTime,
  isSiteTaskInflight,
  latestRunMoment,
  readHostname,
  readSkillKeywords,
  siteFrequencyLabels,
  siteTaskStatusMeta,
} from '@/lib/collection'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ListState, ListSkeleton } from '@/components/list-state'
import { SiteSourceForm } from './site-source-form'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/** 关键词列最多展示 3 个，其余收进「+n」 */
const KEYWORD_TAG_LIMIT = 3

type SiteSourceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  tasks: SiteTaskListItem[]
  isPending: boolean
  isError: boolean
  onRetry: () => void
  onChanged: () => Promise<void> | void
}

/**
 * 数据源与技能配置。
 *
 * 用「单弹窗 + 视图切换」而不是嵌套弹窗：Base UI 支持嵌套，但本项目没有先例，
 * 双层 z-50 与两套退出动画容易出问题，这里保持同一时间只有一个 modal。
 */
export function SiteSourceDialog({
  open,
  onOpenChange,
  tasks,
  isPending,
  isError,
  onRetry,
  onChanged,
}: SiteSourceDialogProps) {
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='flex h-[min(88svh,42rem)] max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-5xl'>
        {present ? (
          <SiteSourceDialogBody
            isError={isError}
            isPending={isPending}
            tasks={tasks}
            onChanged={onChanged}
            onRetry={onRetry}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function SiteSourceDialogBody({
  tasks,
  isPending,
  isError,
  onRetry,
  onChanged,
}: {
  tasks: SiteTaskListItem[]
  isPending: boolean
  isError: boolean
  onRetry: () => void
  onChanged: () => Promise<void> | void
}) {
  const { can } = usePermissions()
  const currentUserId = useAuthStore((state) => state.user?.id ?? null)
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin)
  const queryClient = useQueryClient()

  const [keyword, setKeyword] = useState('')
  const [pane, setPane] = useState<'list' | 'form'>('list')
  const [editing, setEditing] = useState<SiteTaskListItem | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)

  const canCreate = can(['system:collection:auto:create'])
  const canUpdate = can(['system:collection:auto:update'])
  const canRun = can(['system:collection:manual:create'])
  const canRemove = can(['system:collection:auto:remove'])

  const filtered = keyword.trim()
    ? tasks.filter((task) =>
        `${task.name} ${task.sourceUrl}`
          .toLowerCase()
          .includes(keyword.trim().toLowerCase())
      )
    : tasks

  const isOwner = (task: SiteTaskListItem) =>
    isSuperAdmin || task.createdById === currentUserId

  const toggleMutation = useMutation({
    mutationFn: (task: SiteTaskListItem) =>
      updateSiteTask(task.id, { enabled: !task.enabled }),
    onError: (error) => {
      setPendingId(null)
      toast.error(errorMessage(error))
    },
    onSuccess: async () => {
      setPendingId(null)
      await onChanged()
    },
  })

  const runMutation = useMutation({
    mutationFn: (task: SiteTaskListItem) => runSiteTask(task.id),
    onError: (error) => {
      setPendingId(null)
      toast.error(errorMessage(error))
    },
    onSuccess: async () => {
      setPendingId(null)
      toast.success('已进入采集队列')
      await queryClient.invalidateQueries({
        queryKey: ['collection-site-tasks'],
      })
      await onChanged()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (task: SiteTaskListItem) => deleteSiteTask(task.id),
    onError: (error) => {
      setPendingId(null)
      toast.error(errorMessage(error))
    },
    onSuccess: async (result) => {
      setPendingId(null)
      setConfirmingId(null)
      toast.success(`已删除数据源，同时删除 ${result.records} 条采集记录`)
      await onChanged()
    },
  })

  const openCreate = () => {
    setEditing(null)
    setPane('form')
  }

  const openEdit = (task: SiteTaskListItem) => {
    setEditing(task)
    setPane('form')
  }

  const backToList = () => {
    setEditing(null)
    setPane('list')
  }

  return (
    <>
      <DialogHeader className='border-b border-split px-4 py-3'>
        <DialogTitle>数据源与技能配置</DialogTitle>
      </DialogHeader>

      <section className='flex min-h-0 min-w-0 flex-1 flex-col'>
        <div className='flex items-center justify-between gap-2 border-b border-split px-4 py-2'>
          <div className='flex min-w-0 flex-1 items-center gap-2'>
            {pane === 'form' ? (
              <>
                <Button
                  aria-label='返回数据源列表'
                  size='icon'
                  variant='ghost'
                  onClick={backToList}
                >
                  <ArrowLeft />
                </Button>
                <h2 className='line-clamp-1 text-sm font-medium'>
                  {editing ? `编辑数据源：${editing.name}` : '新增数据源'}
                </h2>
              </>
            ) : (
              <div className='relative w-full max-w-xs'>
                <Search className='absolute inset-s-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-tertiary' />
                <Input
                  aria-label='搜索数据源'
                  className='h-8 ps-8'
                  placeholder='搜索名称或网址'
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
            )}
          </div>
          {pane === 'list' ? (
            <Button disabled={!canCreate} size='sm' onClick={openCreate}>
              <Plus />
              新增数据源
            </Button>
          ) : null}
        </div>

        {pane === 'form' ? (
          <SiteSourceForm
            key={editing?.id ?? 'new'}
            task={editing}
            onCancel={backToList}
            onSaved={async () => {
              await onChanged()
              backToList()
            }}
          />
        ) : isError ? (
          <ListState
            description='请检查网络或权限后重试'
            variant='error'
            onRetry={onRetry}
          />
        ) : (
          <div className='min-h-0 flex-1 overflow-auto'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='min-w-44'>网站名称</TableHead>
                  <TableHead className='min-w-28'>关键词</TableHead>
                  <TableHead className='min-w-18 whitespace-nowrap'>
                    采集频率
                  </TableHead>
                  <TableHead className='min-w-36'>最近采集</TableHead>
                  <TableHead className='min-w-12'>启用</TableHead>
                  <TableHead className='min-w-32'>
                    操作
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isPending ? (
                  <TableRow className='hover:bg-transparent'>
                    <TableCell colSpan={6}>
                      <ListSkeleton rows={2} className='p-0' />
                    </TableCell>
                  </TableRow>
                ) : tasks.length === 0 ? (
                  <TableRow className='hover:bg-transparent'>
                    <TableCell colSpan={6}>
                      <ListState
                        description='新增一个网站并填写关键词后，即可开始采集'
                        title='还没有数据源'
                        variant='empty'
                      />
                    </TableCell>
                  </TableRow>
                ) : filtered.length === 0 ? (
                  <TableRow className='hover:bg-transparent'>
                    <TableCell colSpan={6}>
                      <ListState
                        description='换个名称或网址片段再试'
                        title='没有匹配的数据源'
                        variant='empty'
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((task) => {
                    const keywords = readSkillKeywords(task.skillMarkdown)
                    const status = task.latestTaskStatus
                      ? siteTaskStatusMeta[task.latestTaskStatus]
                      : null
                    const owned = isOwner(task)
                    const busy = pendingId === task.id

                    return (
                      <Fragment key={task.id}>
                        <TableRow>
                          <TableCell>
                            <div className='flex min-w-0 flex-col gap-0.5'>
                              <div className='truncate text-sm'>
                                {task.name}
                              </div>{' '}
                              <div className='truncate text-xs text-fg-tertiary'>
                                {readHostname(task.sourceUrl)}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            {keywords.length === 0 ? (
                              <span className='text-xs text-fg-tertiary'>
                                未配置
                              </span>
                            ) : (
                              <div className='flex flex-wrap items-center gap-1'>
                                {keywords
                                  .slice(0, KEYWORD_TAG_LIMIT)
                                  .map((item) => (
                                    <Badge key={item} variant='outline'>
                                      {item}
                                    </Badge>
                                  ))}
                                {keywords.length > KEYWORD_TAG_LIMIT ? (
                                  <Tooltip>
                                    <TooltipTrigger
                                      render={<Badge variant='outline' />}
                                    >
                                      +{keywords.length - KEYWORD_TAG_LIMIT}
                                    </TooltipTrigger>
                                    <TooltipContent
                                      className='max-w-64'
                                      side='top'
                                    >
                                      <span className='flex flex-wrap gap-1'>
                                        {keywords
                                          .slice(KEYWORD_TAG_LIMIT)
                                          .join('、')}
                                      </span>
                                    </TooltipContent>
                                  </Tooltip>
                                ) : null}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className='text-xs'>
                            {siteFrequencyLabels[task.frequency ?? 'MANUAL']}
                          </TableCell>
                          <TableCell>
                            <div className='flex flex-col gap-0.5'>
                              <span className='text-xs whitespace-nowrap text-foreground'>
                                {/* 最近采集取「已完成的最后时间」和「本次运行开始时间」里更新的那个，
                                    否则跑到一半时这里还停在上一次的时间，和顶部状态条对不上 */}
                                {formatDateTime(latestRunMoment(task))}
                              </span>
                              {status ? (
                                <Badge dot variant={status.tone}>
                                  {status.label}
                                </Badge>
                              ) : (
                                <span className='text-xs text-fg-tertiary'>
                                  未执行
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className='inline-flex'>
                                    <Switch
                                      checked={task.enabled}
                                      disabled={!canUpdate || !owned || busy}
                                      onCheckedChange={() => {
                                        setPendingId(task.id)
                                        toggleMutation.mutate(task)
                                      }}
                                    />
                                  </span>
                                }
                              />
                              <TooltipContent side='top'>
                                {!owned
                                  ? '仅创建人可修改'
                                  : !canUpdate
                                    ? '没有修改权限'
                                    : task.enabled
                                      ? '停用后不再自动采集'
                                      : '启用后按频率自动采集'}
                              </TooltipContent>
                            </Tooltip>
                          </TableCell>
                          <TableCell>
                            <div className='flex items-center justify-start gap-2.5 whitespace-nowrap'>
                              <Button
                                disabled={!canUpdate || !owned || busy}
                                size='inline'
                                variant='link'
                                onClick={() => openEdit(task)}
                              >
                                编辑
                              </Button>
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <span className='inline-flex'>
                                      <Button
                                        disabled={
                                          !canRun ||
                                          !owned ||
                                          busy ||
                                          !task.enabled ||
                                          isSiteTaskInflight(
                                            task.latestTaskStatus
                                          )
                                        }
                                        size='inline'
                                        variant='link'
                                        onClick={() => {
                                          setPendingId(task.id)
                                          runMutation.mutate(task)
                                        }}
                                      >
                                        执行
                                      </Button>
                                    </span>
                                  }
                                />
                                <TooltipContent side='top'>
                                  {!owned
                                    ? '仅创建人可执行'
                                    : !canRun
                                      ? '没有执行权限'
                                      : !task.enabled
                                        ? '数据源已停用'
                                        : isSiteTaskInflight(
                                              task.latestTaskStatus
                                            )
                                          ? '该数据源正在采集'
                                          : describeNextRun(
                                              task.frequency,
                                              task.nextRunAt
                                            )}
                                </TooltipContent>
                              </Tooltip>
                              {canRemove ? (
                                <Button
                                  aria-label={`删除数据源「${task.name}」`}
                                  className='text-destructive hover:text-destructive/80'
                                  disabled={
                                    !owned ||
                                    busy ||
                                    isSiteTaskInflight(task.latestTaskStatus)
                                  }
                                  size='inline'
                                  variant='link'
                                  onClick={() => setConfirmingId(task.id)}
                                >
                                  删除
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                        {confirmingId === task.id ? (
                          <TableRow className='hover:bg-transparent'>
                            <TableCell
                              className='bg-destructive-bg'
                              colSpan={6}
                            >
                              <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-destructive'>
                                <span>
                                  删除「{task.name}」会同时删除该数据源的{' '}
                                  <span className='font-medium tabular-nums'>
                                    {task.recordTotal}
                                  </span>{' '}
                                  条采集记录和运行历史，且不可恢复。
                                </span>
                                <span className='flex items-center gap-2'>
                                  <Button
                                    size='sm'
                                    variant='outline'
                                    onClick={() => setConfirmingId(null)}
                                  >
                                    取消
                                  </Button>
                                  <Button
                                    disabled={deleteMutation.isPending}
                                    size='sm'
                                    variant='destructive'
                                    onClick={() => {
                                      setPendingId(task.id)
                                      deleteMutation.mutate(task)
                                    }}
                                  >
                                    确认删除
                                  </Button>
                                </span>
                              </div>
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  )
}
