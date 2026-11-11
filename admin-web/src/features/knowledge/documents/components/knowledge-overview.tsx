import { useMemo } from 'react'
import type {
  KnowledgePageRecognitionSummary,
  KnowledgeVersionIndex,
  KnowledgeWorkspace,
} from '@/types/knowledge'
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  DatabaseZap,
  ListChecks,
  Play,
  Rocket,
  ScanText,
  Sparkles,
  Upload,
  RefreshCw,
} from 'lucide-react'
import {
  buildKnowledgeFlowSteps,
  buildOverviewFacts,
  formatKnowledgeDateTime,
  getOverviewNextStep,
  isKnowledgeIndexReady,
  knowledgeIndexMeta,
  recognitionResolvedCount,
  remainingOverviewBlockers,
  type KnowledgeFlowState,
} from '@/lib/knowledge'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageCard } from '@/components/layout/page'

/**
 * 五步流程只做页面跳转，不额外发明路径。
 * 「准备问答内容」不直接触发重建索引：重建是写操作，必须走侧栏明确按钮。
 */
const FLOW_TARGETS: (string | null)[] = [
  'gallery',
  'recognition',
  'recognition',
  null,
  'publish',
]

const FLOW_ICONS = [Upload, ScanText, ListChecks, DatabaseZap, Rocket]

const STATE_RING: Record<KnowledgeFlowState, string> = {
  active: 'border-primary/40 bg-primary/10 text-primary',
  done: 'border-transparent bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  error: 'border-destructive-border bg-destructive-bg text-destructive',
  todo: 'border-split bg-muted text-muted-foreground',
}

const STATE_LINE: Record<KnowledgeFlowState, string> = {
  active: 'bg-primary/30',
  done: 'bg-emerald-500/40',
  error: 'bg-destructive/30',
  todo: 'bg-split',
}

const STATE_LABEL: Record<KnowledgeFlowState, string> = {
  active: '进行中',
  done: '已完成',
  error: '需处理',
  todo: '待开始',
}

/** 识别质量分段的唯一口径：全部来自后端 pageRecognitionSummary */
const QUALITY_SEGMENTS: {
  key: string
  label: string
  dot: string
  className: string
  value: (summary: KnowledgePageRecognitionSummary) => number
}[] = [
  {
    className: 'bg-emerald-500',
    dot: 'bg-emerald-500',
    key: 'confirmed',
    label: '已确认',
    value: (summary) => summary.confirmed,
  },
  {
    className: 'bg-amber-500',
    dot: 'bg-amber-500',
    key: 'review',
    label: '待核对',
    value: (summary) => summary.reviewRequired,
  },
  {
    className: 'bg-primary',
    dot: 'bg-primary',
    key: 'processing',
    label: '识别中',
    value: (summary) => summary.pending + summary.processing,
  },
  {
    className: 'bg-destructive',
    dot: 'bg-destructive',
    key: 'failed',
    label: '识别失败',
    value: (summary) => summary.failed,
  },
  {
    className: 'bg-muted-foreground/30',
    dot: 'bg-muted-foreground/30',
    key: 'missing',
    label: '缺页面图',
    value: (summary) => summary.missingImage,
  },
]

export interface KnowledgeOverviewProps {
  workspace: KnowledgeWorkspace | null
  index: KnowledgeVersionIndex | undefined
  recognitionSummary: KnowledgePageRecognitionSummary | null
  versionStatus: string | null | undefined
  canTest: boolean
  canRebuildIndex: boolean
  canOpenPublish: boolean
  rebuilding: boolean
  onRebuild: () => void
  onNavigate: (tab: string) => void
  onTest: () => void
  onPublish: () => void
}

/**
 * 概览：进度总览卡 + 横向流程 + 发布问答侧栏。
 *
 * 所有判断条件都取自后端 workspace / index / recognitionSummary，前端不自行推断能否发布；
 * 步骤只做跳转，不在概览里直接改状态。
 */
export function KnowledgeOverview({
  workspace,
  index,
  recognitionSummary,
  versionStatus,
  canTest,
  canRebuildIndex,
  canOpenPublish,
  rebuilding,
  onRebuild,
  onNavigate,
  onTest,
  onPublish,
}: KnowledgeOverviewProps) {
  const pageCount = workspace?.summary.pageCount ?? 0
  const isPageDriven = workspace?.summary.contentSource !== 'ORIGINAL_FILE'
  const published = workspace?.currentVersion?.status === 'PUBLISHED'
  const canPublish = Boolean(workspace?.summary.canPublish)
  const canAskAi = Boolean(workspace?.summary.canAskAi)

  const nextStep = useMemo(
    () =>
      getOverviewNextStep({
        canAskAi,
        canOpenPublish,
        canPublish,
        canRebuildIndex,
        canTest,
        index: index ?? null,
        isPageDriven,
        pageCount,
        parseStatus: workspace?.currentVersion?.parseStatus,
        published,
        recognitionSummary,
      }),
    [
      canAskAi,
      canOpenPublish,
      canPublish,
      canRebuildIndex,
      canTest,
      index,
      isPageDriven,
      pageCount,
      published,
      recognitionSummary,
      workspace?.currentVersion?.parseStatus,
    ]
  )

  const facts = buildOverviewFacts(pageCount, recognitionSummary, isPageDriven)
  const steps = buildKnowledgeFlowSteps({
    index: index ?? null,
    recognitionSummary,
    workspace,
  })
  const blockers = remainingOverviewBlockers(
    workspace?.summary.publishBlockers ?? [],
    nextStep.reason
  )

  const confirmedCount = recognitionSummary?.confirmed ?? 0
  const totalPages = recognitionSummary?.total ?? pageCount
  const confirmedPercent =
    isPageDriven && totalPages > 0
      ? Math.min(100, Math.round((confirmedCount / totalPages) * 100))
      : 0
  const doneSteps = steps.filter((step) => step.state === 'done').length
  const indexMeta = knowledgeIndexMeta(index)

  const followNextStep = () => {
    if (nextStep.reason === 'index') {
      onRebuild()
      return
    }
    if (nextStep.reason === 'publish') {
      onPublish()
      return
    }
    if (nextStep.tab === 'test') {
      onTest()
      return
    }
    if (nextStep.tab) {
      onNavigate(nextStep.tab)
    }
  }

  return (
    <div className=''>
      <div className='grid content-start gap-4'>
        <PageCard className='p-5'>
          <div className='flex flex-col gap-5 lg:flex-row lg:items-center'>
            <div className='flex min-w-0 flex-1 items-center gap-4'>
              {isPageDriven && totalPages > 0 ? (
                <div className='relative grid size-20 shrink-0 place-items-center'>
                  <svg
                    aria-hidden='true'
                    className='size-20 -rotate-90'
                    viewBox='0 0 96 96'
                  >
                    <circle
                      className='fill-none stroke-muted'
                      cx='48'
                      cy='48'
                      r='42'
                      strokeWidth='8'
                    />
                    <circle
                      className='fill-none stroke-emerald-500 transition-[stroke-dasharray] duration-500'
                      cx='48'
                      cy='48'
                      r='42'
                      strokeDasharray={`${confirmedPercent * 2.639} 264`}
                      strokeLinecap='round'
                      strokeWidth='8'
                    />
                  </svg>
                  <span className='absolute grid place-items-center text-center'>
                    <span className='text-lg leading-6 font-semibold tabular-nums'>
                      {confirmedPercent}%
                    </span>
                    <span className='text-xs text-muted-foreground'>
                      已核对
                    </span>
                  </span>
                </div>
              ) : (
                <span className='grid size-20 shrink-0 place-items-center rounded-full bg-primary/10 text-primary'>
                  <Sparkles className='size-7' />
                </span>
              )}

              <div className='min-w-0'>
                <div className='flex flex-wrap items-center gap-2'>
                  <h2 className='text-base font-semibold'>
                    {nextStep.reason === 'published'
                      ? '资料已就绪'
                      : '下一步要做的事'}
                  </h2>
                  <Badge variant={published ? 'success' : 'info'}>
                    流程 {doneSteps}/{steps.length}
                  </Badge>
                </div>
                {/* <p className='mt-1.5 text-sm leading-6 break-words text-muted-foreground'>
                  {nextStep.text}
                </p> */}
                {facts.length > 0 && (
                  <dl className='mt-3 flex flex-wrap items-center gap-x-5 gap-y-2'>
                    {facts.map((fact) => (
                      <div
                        className='flex items-baseline gap-1.5'
                        key={fact.key}
                      >
                        <dt className='text-xs text-muted-foreground'>
                          {fact.label}
                        </dt>
                        <dd
                          className={cn(
                            'text-sm font-semibold tabular-nums',
                            fact.tone === 'warning' && 'text-amber-600'
                          )}
                        >
                          {fact.value}
                        </dd>
                      </div>
                    ))}
                    {isPageDriven && recognitionSummary && (
                      <div className='flex items-baseline gap-1.5'>
                        <dt className='text-xs text-muted-foreground'>
                          已出识别结果
                        </dt>
                        <dd className='text-sm font-semibold tabular-nums'>
                          {recognitionResolvedCount(recognitionSummary)} /{' '}
                          {recognitionSummary.total}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            </div>

            {/* <div className='flex shrink-0 flex-wrap items-center gap-2 lg:flex-col lg:items-stretch'>
              {nextStep.action ? (
                <Button
                  className='lg:w-full'
                  disabled={rebuilding}
                  onClick={followNextStep}
                >
                  {nextStep.action}
                  <ArrowRight />
                </Button>
              ) : null}
              {canTest && nextStep.tab !== 'test' ? (
                <Button variant='outline' onClick={onTest}>
                  <Play />
                  测试问答
                </Button>
              ) : null}
            </div> */}
          </div>
        </PageCard>

        <PageCard className='p-5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div>
              <h3 className='text-sm font-semibold'>处理流程</h3>
              <p className='mt-1 text-xs text-muted-foreground'>
                点击步骤可直接进入对应页面
              </p>
            </div>
            <Badge variant='secondary'>
              {doneSteps === steps.length
                ? '全部完成'
                : `${doneSteps}/${steps.length} 已完成`}
            </Badge>
          </div>

          <ol className='mt-5 grid gap-y-4 sm:grid-cols-5'>
            {steps.map((step, index) => {
              const Icon =
                step.state === 'done'
                  ? CircleCheck
                  : step.state === 'error'
                    ? CircleAlert
                    : (FLOW_ICONS[index] ?? ListChecks)
              const target = FLOW_TARGETS[index]
              return (
                <li
                  className='group flex min-w-0 items-start gap-3 sm:flex-col sm:gap-2'
                  key={step.label}
                >
                  <div className='flex w-full items-center gap-2'>
                    <span
                      className={cn(
                        'grid size-8 shrink-0 place-items-center rounded-full border transition-colors',
                        STATE_RING[step.state]
                      )}
                    >
                      <Icon className='size-4' />
                    </span>
                    {index < steps.length - 1 && (
                      <span
                        className={cn(
                          'hidden h-px flex-1 sm:block',
                          STATE_LINE[step.state]
                        )}
                      />
                    )}
                  </div>
                  <button
                    className='min-w-0 text-left'
                    disabled={!target}
                    type='button'
                    onClick={() => target && onNavigate(target)}
                  >
                    <span className='flex items-center gap-1.5 text-sm font-medium'>
                      <span className='truncate'>{step.label}</span>
                      {target ? (
                        <ArrowRight className='size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100' />
                      ) : null}
                    </span>
                    <span className='mt-1 block text-xs leading-5 break-words text-muted-foreground'>
                      {step.state === 'done' ? '已完成' : step.detail}
                    </span>
                    <span
                      className={cn(
                        'mt-1 inline-block text-xs',
                        step.state === 'error'
                          ? 'text-destructive'
                          : step.state === 'active'
                            ? 'text-primary'
                            : 'text-muted-foreground'
                      )}
                    >
                      {STATE_LABEL[step.state]}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </PageCard>

        {isPageDriven && recognitionSummary && recognitionSummary.total > 0 && (
          <PageCard className='p-5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div>
                <h3 className='text-sm font-semibold'>识别质量</h3>
                <p className='mt-1 text-xs text-muted-foreground'>
                  按页面识别状态统计，缺口集中在待核对与失败页
                </p>
              </div>
              <Button
                size='sm'
                variant='outline'
                onClick={() => onNavigate('recognition')}
              >
                去核对
              </Button>
            </div>

            <div className='mt-4 flex h-2 overflow-hidden rounded-full bg-muted'>
              {QUALITY_SEGMENTS.map((segment) => {
                const value = segment.value(recognitionSummary)
                if (value <= 0) {
                  return null
                }
                return (
                  <span
                    className={segment.className}
                    key={segment.key}
                    style={{
                      width: `${(value / Math.max(1, recognitionSummary.total)) * 100}%`,
                    }}
                  />
                )
              })}
            </div>

            <dl className='mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5'>
              {QUALITY_SEGMENTS.map((segment) => (
                <div
                  className='flex items-baseline justify-between gap-2'
                  key={segment.key}
                >
                  <dt className='flex items-center gap-1.5 text-xs text-muted-foreground'>
                    <span
                      className={cn('size-1.5 rounded-full', segment.dot)}
                    />
                    {segment.label}
                  </dt>
                  <dd className='text-sm font-semibold tabular-nums'>
                    {segment.value(recognitionSummary)}
                  </dd>
                </div>
              ))}
            </dl>
          </PageCard>
        )}
      </div>

      <PageCard className='flex flex-col p-5 mt-5'>
        <h3 className='text-sm font-semibold'>发布与问答</h3>

        <dl className='mt-3 grid gap-3'>
          <div className='flex items-center justify-between gap-3'>
            <dt className='text-sm text-muted-foreground'>发布状态</dt>
            <dd>
              <Badge
                dot
                variant={
                  published ? 'success' : canPublish ? 'info' : 'warning'
                }
              >
                {published ? '已发布' : canPublish ? '可发布' : '未满足条件'}
              </Badge>
            </dd>
          </div>
          <div className='flex items-center justify-between gap-3'>
            <dt className='text-sm text-muted-foreground'>问答可用</dt>
            <dd>
              <Badge dot variant={canAskAi ? 'success' : 'secondary'}>
                {canAskAi ? '可以使用' : '暂不能使用'}
              </Badge>
            </dd>
          </div>
          <div className='flex items-center justify-between gap-3'>
            <dt className='text-sm text-muted-foreground'>问答内容</dt>
            <dd>
              <Badge
                dot
                variant={
                  index?.indexStatus === 'INDEX_FAILED'
                    ? 'destructive-soft'
                    : isKnowledgeIndexReady(index)
                      ? 'success'
                      : 'info'
                }
              >
                {indexMeta.label}
              </Badge>
            </dd>
          </div>
        </dl>

        {index?.indexBuiltAt ? (
          <p className='mt-3 border-t border-split pt-3 text-xs text-muted-foreground'>
            问答内容更新于 {formatKnowledgeDateTime(index.indexBuiltAt)}
          </p>
        ) : null}

        {blockers.length > 0 && (
          <div className='mt-3 border-t border-split pt-3'>
            <h4 className='flex items-center gap-1.5 text-xs font-medium text-amber-600'>
              <CircleAlert className='size-3.5' />
              还需完成
            </h4>
            <ul className='mt-2 grid gap-1.5'>
              {blockers.map((item) => (
                <li
                  className='text-xs leading-5 break-words text-muted-foreground'
                  key={item}
                >
                  · {item}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className='mt-auto flex flex-wrap gap-2 border-t border-split pt-4'>
          {canRebuildIndex && (
            <Button
              className='flex-1'
              disabled={rebuilding || index?.indexStatus === 'INDEXING'}
              size='sm'
              variant='outline'
              onClick={onRebuild}
            >
              <RefreshCw />
              {rebuilding ? '正在更新…' : '更新问答内容'}
            </Button>
          )}
          {canOpenPublish && (
            <Button
              className='flex-1'
              size='sm'
              variant='outline'
              onClick={onPublish}
            >
              发布设置
            </Button>
          )}
        </div>

        {versionStatus === 'PUBLISHED' && !isKnowledgeIndexReady(index) && (
          <p className='mt-3 text-xs leading-5 text-amber-600'>
            当前版本已发布，更新问答内容会同步刷新检索索引。
          </p>
        )}
      </PageCard>
    </div>
  )
}
