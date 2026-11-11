import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { SiteRecord, SiteRecordAiSummary } from '@/types/collection'
import { ExternalLink } from 'lucide-react'
import { fetchSiteRecord } from '@/api/modules/collection'
import {
  countKeywordHits,
  formatDateTime,
  readableUrl,
  siteReviewStatusMeta,
  splitByKeywords,
  toArticleBlocks,
} from '@/lib/collection'
import { cn } from '@/lib/utils'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { ListState } from '@/components/list-state'

type SiteRecordDetailSheetProps = {
  record: SiteRecord | null
  canReview?: boolean
  isReviewing?: boolean
  onOpenChange: (open: boolean) => void
  onReview?: (status: 'REVIEWED' | 'REJECTED') => void
}

/** 采集记录详情：列表行先渲染标题，正文与命中关键词再补 */
export function SiteRecordDetailSheet({
  record,
  canReview = false,
  isReviewing = false,
  onOpenChange,
  onReview,
}: SiteRecordDetailSheetProps) {
  const open = Boolean(record)
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <SheetContent className='w-full gap-0 p-0 sm:max-w-2xl' side='right'>
        {present && record ? (
          <SiteRecordDetailBody
            canReview={canReview}
            isReviewing={isReviewing}
            key={record.id}
            record={record}
            onOpenChange={onOpenChange}
            onReview={onReview}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SiteRecordDetailBody({
  record,
  canReview,
  isReviewing,
  onOpenChange,
  onReview,
}: {
  record: SiteRecord
  canReview: boolean
  isReviewing: boolean
  onOpenChange: (open: boolean) => void
  onReview?: (status: 'REVIEWED' | 'REJECTED') => void
}) {
  const detailQuery = useQuery({
    queryFn: ({ signal }) => fetchSiteRecord(record.id, signal),
    queryKey: ['collection-site-record', record.id],
  })

  const detail = detailQuery.data
  const review =
    siteReviewStatusMeta[detail?.reviewStatus ?? record.reviewStatus]
  const keywords = detail?.keywords ?? record.keywords ?? []
  const sourceName = detail?.taskName ?? record.taskName ?? null
  const failed = (detail?.runStatus ?? record.runStatus) === 'FAILED'
  const title = detail?.title ?? record.title
  const url = detail?.url ?? record.url
  const summary = (detail?.summary ?? record.summary ?? '').trim()
  const contentText = (detail?.contentText ?? '').trim()
  const ai = detail?.aiSummary ?? null

  return (
    <>
      <SheetHeader className='border-b border-split px-5 py-3 pe-12'>
        <SheetTitle className='line-clamp-2 text-base leading-6'>
          {title}
        </SheetTitle>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Badge dot variant={review.tone}>
            {review.label}
          </Badge>
          {failed ? <Badge variant='destructive-soft'>采集失败</Badge> : null}
          {sourceName ? (
            <span className='text-xs text-muted-foreground'>{sourceName}</span>
          ) : null}
        </div>
      </SheetHeader>

      <div className='min-h-0 flex-1 overflow-y-auto px-5 py-4'>
        {detailQuery.isPending ? (
          <div className='grid gap-2'>
            <Skeleton className='h-4 w-2/3' />
            <Skeleton className='h-4 w-1/2' />
            <Skeleton className='h-24 w-full' />
          </div>
        ) : detailQuery.isError ? (
          <ListState
            description='请检查网络或权限后重试'
            variant='error'
            onRetry={() => void detailQuery.refetch()}
          />
        ) : (
          <div className='flex flex-col gap-4'>
            <KeywordHitPanel
              keywords={keywords}
              text={`${summary}\n${contentText}`}
            />

            <dl className='grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 text-sm'>
              <DetailItem label='发布时间'>
                {formatDateTime(detail?.publishedAt ?? record.publishedAt)}
              </DetailItem>
              <DetailItem label='采集时间'>
                {formatDateTime(detail?.collectedAt ?? record.collectedAt)}
              </DetailItem>
              <DetailItem label='数据源'>
                {sourceName ?? '未知数据源'}
              </DetailItem>
              <DetailItem label='原文地址'>
                <a
                  className='line-clamp-2 break-all text-primary hover:underline'
                  href={url}
                  rel='noreferrer'
                  target='_blank'
                  title={readableUrl(url)}
                >
                  {readableUrl(url)}
                </a>
              </DetailItem>
              <DetailItem label='HTTP 状态'>
                {detail?.httpStatus ?? record.httpStatus ?? '—'}
              </DetailItem>
            </dl>

            {failed && detail?.failureReason ? (
              <p className='rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-xs text-destructive'>
                {detail.failureReason}
              </p>
            ) : null}

            {summary ? (
              <SummarySection ai={ai} keywords={keywords} text={summary} />
            ) : null}

            {ai && ai.findings.length > 0 ? (
              <KeywordFindings findings={ai.findings} />
            ) : null}

            <section className='flex flex-col gap-1.5'>
              <h3 className='text-sm font-medium'>正文</h3>
              <div className='rounded-md border border-split bg-fill/40 px-4 py-3.5'>
                <ArticleBody
                  keywords={keywords}
                  text={contentText}
                  title={title}
                />
              </div>
            </section>
          </div>
        )}
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2 border-t border-split px-5 py-3'>
        <div className='flex items-center gap-2'>
          {canReview && onReview ? (
            <>
              <Button
                disabled={isReviewing}
                size='sm'
                variant='outline'
                onClick={() => onReview('REJECTED')}
              >
                驳回
              </Button>
              <Button
                disabled={isReviewing}
                size='sm'
                onClick={() => onReview('REVIEWED')}
              >
                通过
              </Button>
            </>
          ) : null}
        </div>
        <div className='flex items-center gap-2'>
          <Button
            nativeButton={false}
            render={<a href={url} rel='noreferrer' target='_blank' />}
            size='sm'
            variant='outline'
          >
            <ExternalLink />
            查看原文
          </Button>
          <Button
            size='sm'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </div>
      </div>
    </>
  )
}

function DetailItem({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <>
      <dt className='text-muted-foreground'>{label}</dt>
      <dd className='min-w-0 text-foreground'>{children}</dd>
    </>
  )
}

/** 摘要：默认折三行，避免和正文重复占满一屏 */
function SummarySection({
  text,
  keywords,
  ai,
}: {
  text: string
  keywords: string[]
  ai?: SiteRecordAiSummary | null
}) {
  const [expanded, setExpanded] = useState(false)
  const collapsible = text.length > 140

  return (
    <section className='flex flex-col gap-1.5'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex items-center gap-1.5'>
          <h3 className='text-sm font-medium'>摘要</h3>
          {ai ? <Badge variant='info'>AI 生成</Badge> : null}
        </div>
        {collapsible ? (
          <Button
            size='inline'
            variant='link'
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? '收起' : '展开全部'}
          </Button>
        ) : null}
      </div>
      <HighlightedText
        className={cn(
          'text-sm leading-6 text-muted-foreground',
          collapsible && !expanded && 'line-clamp-3'
        )}
        keywords={keywords}
        text={text}
      />
    </section>
  )
}

/**
 * 正文：按段落重排。
 *
 * 采集器存的是「块级元素拼成的纯文本」——面包屑、标题、正文、页脚控件都在同一串里，
 * 直接 whitespace-pre-wrap 会变成一坨。这里做三件事：按换行切段、丢掉标题之前的面包屑
 * 与重复标题行、丢掉页脚控件文本，剩下的按段落渲染。
 */
function ArticleBody({
  text,
  title,
  keywords,
}: {
  text: string
  title: string
  keywords: string[]
}) {
  const blocks = toArticleBlocks(text, title)

  if (blocks.length === 0) {
    return <p className='text-sm text-muted-foreground'>该记录没有正文快照</p>
  }

  return (
    <div className='flex flex-col gap-2.5 text-[15px] leading-7 text-foreground'>
      {blocks.map((block, index) => (
        <p
          className={cn(block.length > 40 && 'indent-8')}
          key={`${index}-${block.slice(0, 12)}`}
        >
          <HighlightedInline keywords={keywords} text={block} />
        </p>
      ))}
    </div>
  )
}

/** 命中关键词高亮：只标命中的片段，不改动原文顺序 */
function HighlightedInline({
  text,
  keywords,
}: {
  text: string
  keywords: string[]
}) {
  return (
    <>
      {splitByKeywords(text, keywords).map((segment, index) =>
        segment.hit ? (
          <mark
            className='rounded-xs bg-warning-bg px-0.5 text-warning'
            key={`${segment.text}-${index}`}
          >
            {segment.text}
          </mark>
        ) : (
          <span key={`${segment.text}-${index}`}>{segment.text}</span>
        )
      )}
    </>
  )
}

function HighlightedText({
  text,
  keywords,
  className,
}: {
  text: string
  keywords: string[]
  className?: string
}) {
  return (
    <p className={className}>
      <HighlightedInline keywords={keywords} text={text} />
    </p>
  )
}

/** 关键词命中信息：模型从正文里抽到的「哪个词 → 具体是什么」，比命中次数更有用 */
function KeywordFindings({
  findings,
}: {
  findings: Array<{ keyword: string; value: string }>
}) {
  return (
    <section className='flex flex-col gap-1.5'>
      <div className='flex items-center gap-1.5'>
        <h3 className='text-sm font-medium'>关键词命中信息</h3>
        <span className='text-xs text-muted-foreground tabular-nums'>
          {findings.length} 项
        </span>
      </div>
      <div className='rounded-md border border-split bg-fill/40 px-3 py-2'>
        <dl className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs leading-5'>
          {findings.map((item) => (
            <div className='contents' key={`${item.keyword}-${item.value}`}>
              <dt className='whitespace-nowrap text-muted-foreground'>
                {item.keyword}
              </dt>
              <dd className='min-w-0 text-foreground'>{item.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

/** 关键词命中面板：命中词 + 出现次数，让「抓到了什么」一眼可见 */
function KeywordHitPanel({
  keywords,
  text,
}: {
  keywords: string[]
  text: string
}) {
  const hits = countKeywordHits(text, keywords)
  const total = hits.reduce((sum, item) => sum + item.count, 0)

  return (
    <section className='rounded-md border border-primary/30 bg-primary/5 px-3 py-2.5'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-xs font-medium text-foreground'>关键词命中</span>
        <span className='text-xs text-muted-foreground tabular-nums'>
          {hits.length > 0
            ? `${hits.length} 个词 · 共 ${total} 次`
            : '未命中任何关键词'}
        </span>
      </div>
      <div className='mt-1.5 flex flex-wrap gap-1.5'>
        {hits.length > 0 ? (
          hits.map((item) => (
            <Badge key={item.keyword} variant='default'>
              {item.keyword}
              <span className='tabular-nums opacity-80'>×{item.count}</span>
            </Badge>
          ))
        ) : (
          <span className='text-xs text-fg-tertiary'>
            该记录靠「抓取范围」入库，没有命中配置的关键词
          </span>
        )}
      </div>
    </section>
  )
}
