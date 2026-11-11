import { useMemo, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { BusinessError, HttpRequestError } from '@/types/error'
import { AlertCircle } from 'lucide-react'
import { fetchPlatformConversationDetail } from '@/api/modules/ai'
import { getAiSceneLabel } from '@/lib/project'
import { useGoBack } from '@/hooks/use-go-back'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import {
  channelTypeLabel,
  clientAppLabel,
  conversationStatusLabel,
  formatDateTime,
  reasoningModeLabel,
  userRoleLabel,
} from '../lib/labels'
import {
  AuditPanel,
  EmptyHint,
  FeedbackPanel,
  ReportPanel,
  RetrievalPanel,
  ToolCallPanel,
} from './components/detail-panels'
import { MessageTimeline } from './components/message-timeline'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='grid gap-1'>
      <span className='text-xs leading-5 text-muted-foreground'>{label}</span>
      <span className='text-sm leading-5 break-words text-foreground'>
        {children}
      </span>
    </div>
  )
}

function DetailSkeleton() {
  return (
    <PageCard className='grid gap-3 p-4'>
      <Skeleton className='h-5 w-40' />
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} className='h-10 w-full' />
        ))}
      </div>
      <Skeleton className='h-64 w-full' />
    </PageCard>
  )
}

/**
 * 会话运营详情：概要 + 消息时间线 + 检索/工具/反馈/报告/审计分区。
 * 路由由路由层补充，这里用非严格模式取 `id`，避免依赖尚未生成的路由树类型。
 */
export default function AiOpsConversationDetailPage() {
  const params = useParams({ strict: false }) as { id?: string }
  const conversationId = params.id ?? ''
  const navigate = useNavigate()

  const query = useQuery({
    enabled: Boolean(conversationId),
    queryFn: ({ signal }) =>
      fetchPlatformConversationDetail(conversationId, signal),
    queryKey: ['ai-ops-conversation', conversationId],
  })

  const detail = query.data

  const retrievalCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of detail?.retrievals ?? []) {
      if (!item.messageId) {
        continue
      }
      counts.set(item.messageId, (counts.get(item.messageId) ?? 0) + 1)
    }
    return counts
  }, [detail?.retrievals])

  const goBack = useGoBack(() => {
    void navigate({ href: '/ai-ops/conversations' })
  })

  return (
    <Page>
      <PageHeader
        title={detail?.conversation.title || '会话运营详情'}
        breadcrumbTail={detail?.conversation.title}
        back={{ label: '返回会话列表', onClick: goBack }}
      />

      {query.isPending ? (
        <DetailSkeleton />
      ) : query.isError ? (
        <PageCard className='flex flex-col items-center justify-center gap-3 px-4 py-16 text-center'>
          <AlertCircle className='size-8 text-destructive' />
          <p className='text-sm leading-5 text-destructive'>
            {errorMessage(query.error)}
          </p>
          <Button variant='outline' onClick={() => void query.refetch()}>
            重新加载
          </Button>
        </PageCard>
      ) : !detail ? (
        <PageCard>
          <EmptyHint text='未找到该会话' />
        </PageCard>
      ) : (
        <>
          <PageCard className='grid gap-4 p-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <h2 className='text-base leading-6 font-semibold text-foreground'>
                会话与用户概要
              </h2>
              <Badge
                variant={
                  detail.conversation.status === 'active'
                    ? 'success'
                    : 'secondary'
                }
              >
                {conversationStatusLabel(detail.conversation.status)}
              </Badge>
              {detail.conversation.isPinned ? (
                <Badge variant='info'>置顶</Badge>
              ) : null}
            </div>

            <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
              <MetaItem label='用户'>
                <span className='block'>{detail.user.displayName}</span>
                <span className='block text-xs text-muted-foreground'>
                  {detail.user.phone ?? '未绑定手机号'}
                </span>
                <span className='block text-xs text-muted-foreground'>
                  {detail.user.email ?? '未绑定邮箱'}
                </span>
              </MetaItem>
              <MetaItem label='用户角色'>
                {userRoleLabel(detail.user.role)}
              </MetaItem>
              <MetaItem label='渠道'>
                {channelTypeLabel(detail.user.channelType)}
              </MetaItem>
              <MetaItem label='账号状态'>
                {detail.user.status === 'ACTIVE' ? '正常' : '已停用'}
              </MetaItem>
              <MetaItem label='项目'>
                {detail.project?.name ?? '未关联项目'}
              </MetaItem>
              <MetaItem label='场景'>
                {getAiSceneLabel(detail.conversation.scene)}
              </MetaItem>
              <MetaItem label='客户端'>
                {clientAppLabel(detail.conversation.clientApp)}
              </MetaItem>
              <MetaItem label='推理模式'>
                {reasoningModeLabel(detail.conversation.reasoningMode)}
              </MetaItem>
              <MetaItem label='创建时间'>
                {formatDateTime(detail.conversation.createdAt)}
              </MetaItem>
              <MetaItem label='更新时间'>
                {formatDateTime(detail.conversation.updatedAt)}
              </MetaItem>
              <MetaItem label='消息数'>{detail.messages.length} 条</MetaItem>
              <MetaItem label='反馈数'>
                {detail.feedbacks.length} 条（待处理{' '}
                {
                  detail.feedbacks.filter((item) => item.handledAt === null)
                    .length
                }{' '}
                条）
              </MetaItem>
            </div>
          </PageCard>

          <Tabs defaultValue='messages' className='flex flex-col gap-3'>
            {/* <TabsList className='h-auto w-fit max-w-full flex-wrap justify-start'>
              <TabsTrigger value='messages'>
                消息时间线 {detail.messages.length}
              </TabsTrigger>
              <TabsTrigger value='retrievals'>
                检索命中 {detail.retrievals.length}
              </TabsTrigger>
              <TabsTrigger value='tools'>
                工具调用 {detail.toolCalls.length}
              </TabsTrigger>
              <TabsTrigger value='feedbacks'>
                反馈 {detail.feedbacks.length}
              </TabsTrigger>
              <TabsTrigger value='reports'>
                关联报告 {detail.reports.length}
              </TabsTrigger>
              <TabsTrigger value='audit'>
                审计摘要 {detail.auditLogs.length}
              </TabsTrigger>
            </TabsList> */}

            <TabsContent value='messages'>
              <PageCard className='flex flex-col gap-4 p-4'>
                {/* {detail.processingSummary.stages.length > 0 ? (
                  <div className='rounded-lg border border-split bg-fill/40 px-3 py-2'>
                    <p className='text-xs leading-5 font-medium text-foreground'>
                      处理摘要
                    </p>
                    <ol className='mt-1 flex flex-col gap-1'>
                      {detail.processingSummary.stages.map((stage) => (
                        <li
                          key={`${stage.stage}-${stage.message}`}
                          className='text-xs leading-5 text-muted-foreground'
                        >
                          {stage.stage}：{stage.message}
                        </li>
                      ))}
                    </ol>
                    {detail.processingSummary.note ? (
                      <p className='mt-1 text-xs leading-5 text-muted-foreground'>
                        {detail.processingSummary.note}
                      </p>
                    ) : null}
                  </div>
                ) : null} */}

                {detail.messages.length === 0 ? (
                  <EmptyHint text='该会话暂无消息' />
                ) : (
                  <MessageTimeline
                    messages={detail.messages}
                    toolCalls={detail.toolCalls}
                    feedbacks={detail.feedbacks}
                    retrievalCounts={retrievalCounts}
                  />
                )}
              </PageCard>
            </TabsContent>

            <TabsContent value='retrievals'>
              <PageCard className='overflow-hidden p-0'>
                <RetrievalPanel items={detail.retrievals} />
              </PageCard>
            </TabsContent>

            <TabsContent value='tools'>
              <PageCard className='p-4'>
                <ToolCallPanel items={detail.toolCalls} />
              </PageCard>
            </TabsContent>

            <TabsContent value='feedbacks'>
              <PageCard className='p-4'>
                <FeedbackPanel items={detail.feedbacks} />
              </PageCard>
            </TabsContent>

            <TabsContent value='reports'>
              <PageCard className='overflow-hidden p-0'>
                <ReportPanel items={detail.reports} />
              </PageCard>
            </TabsContent>

            <TabsContent value='audit'>
              <PageCard className='p-4'>
                <AuditPanel items={detail.auditLogs} />
              </PageCard>
            </TabsContent>
          </Tabs>
        </>
      )}
    </Page>
  )
}
