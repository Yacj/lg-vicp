import { useCallback, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Search, Sparkles, Square } from 'lucide-react'
import { toast } from 'sonner'
import {
  postKnowledgeQa,
  searchKnowledge,
} from '@/api/modules/knowledge'
import type {
  KnowledgeQaSource,
  KnowledgeSearchHit,
  KnowledgeSearchResult,
} from '@/types/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return '已停止'
  }
  return '请求失败，请稍后重试'
}

/**
 * 知识问答测试：左侧问题与命中列表，右侧 AI 流式回答。
 *
 * 两件事分开做，不合并：
 * - 「检索」走 `/platform/knowledge/search`，拿到可解释命中（得分 / 命中原因 / 片段）；
 * - 「AI 回答」走 `/ai/knowledge-qa` 的 SSE，流式正文与引用来源。
 */
export function KnowledgeSearchTestPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const abortRef = useRef<AbortController | null>(null)

  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [result, setResult] = useState<KnowledgeSearchResult | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)

  const [answering, setAnswering] = useState(false)
  const [answer, setAnswer] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [sources, setSources] = useState<KnowledgeQaSource[]>([])
  const [answerError, setAnswerError] = useState<string | null>(null)

  const runSearch = useCallback(async () => {
    const text = query.trim()
    if (!text) {
      toast.warning('请先输入问题')
      return
    }
    setSearching(true)
    setSearchError(null)
    try {
      const data = await searchKnowledge({ limit: 10, query: text })
      setResult(data)
    } catch (error) {
      setSearchError(errorMessage(error))
      setResult(null)
    } finally {
      setSearching(false)
    }
  }, [query])

  const runAnswer = useCallback(async () => {
    const text = query.trim()
    if (!text) {
      toast.warning('请先输入问题')
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setAnswering(true)
    setAnswer('')
    setSources([])
    setProgress('正在检索知识库…')
    setAnswerError(null)

    try {
      await postKnowledgeQa(
        { query: text },
        {
          onEvent: (event) => {
            if (event.type === 'progress') {
              setProgress(event.data.message ?? '正在检索知识库…')
              return
            }
            if (event.type === 'delta') {
              setProgress(null)
              setAnswer((prev) => prev + (event.data.text ?? ''))
              return
            }
            if (event.type === 'sources') {
              setSources(event.data.items ?? [])
              return
            }
            if (event.type === 'message') {
              setProgress(event.data.message ?? null)
              return
            }
            if (event.type === 'error') {
              setAnswerError(event.data.message ?? '回答生成失败')
              setProgress(null)
            }
          },
          signal: controller.signal,
        }
      )
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setAnswerError(errorMessage(error))
      }
    } finally {
      setAnswering(false)
      setProgress(null)
      abortRef.current = null
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-search-logs'],
      })
    }
  }, [query, queryClient])

  const stopAnswer = () => {
    abortRef.current?.abort()
    setAnswering(false)
    setProgress(null)
  }

  const openDocument = (documentId: string | undefined) => {
    if (!documentId) {
      return
    }
    void navigate({
      params: { id: documentId },
      to: '/knowledge/documents/$id',
    })
  }

  return (
    <Page>
      <PageHeader
        title='知识问答'
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid min-w-0 flex-1 gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            问题
          </span>
          <Input
            placeholder='例如：岩棉板 100mm 的外墙传热系数是多少'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !answering) {
                void runAnswer()
              }
            }}
          />
        </div>
        <Button disabled={searching} variant='outline' onClick={() => void runSearch()}>
          <Search />
          {searching ? '检索中…' : '仅检索'}
        </Button>
        {answering ? (
          <Button variant='outline' onClick={stopAnswer}>
            <Square />
            停止回答
          </Button>
        ) : (
          <Button onClick={() => void runAnswer()}>
            <Sparkles />
            AI 回答
          </Button>
        )}
        <Button
          variant='ghost'
          onClick={() =>
            void navigate({
              params: { _splat: 'knowledge/search-test/evaluations' },
              to: '/$',
            })
          }
        >
          检索效果评测
        </Button>
      </PageCard>

      <div className='grid gap-4 xl:grid-cols-2'>
        <PageCard className='flex min-w-0 flex-col p-4'>
          <div className='flex items-center justify-between gap-2'>
            <h3 className='text-sm font-semibold'>检索命中</h3>
            {result && (
              <span className='text-xs text-muted-foreground'>
                {result.items.length} 条 · {result.took} ms
              </span>
            )}
          </div>

          {searchError ? (
            <p className='mt-3 text-sm text-destructive'>{searchError}</p>
          ) : !result ? (
            <p className='mt-3 text-sm text-muted-foreground'>
              点击「仅检索」查看命中分块、页码与得分。
            </p>
          ) : result.items.length === 0 ? (
            <p className='mt-3 text-sm text-muted-foreground'>
              没有命中内容。可以换一种说法，或在「检索日志」里查看归一化结果。
            </p>
          ) : (
            <ul className='mt-3 grid gap-3'>
              {result.items.map((hit, index) => (
                <SearchHitItem
                  key={`${hit.documentId}-${hit.pageId ?? hit.citationAnchor}-${index}`}
                  hit={hit}
                  onOpen={openDocument}
                />
              ))}
            </ul>
          )}
        </PageCard>

        <PageCard className='flex min-w-0 flex-col p-4'>
          <h3 className='text-sm font-semibold'>回答</h3>
          {answerError ? (
            <p className='mt-3 text-sm text-destructive'>{answerError}</p>
          ) : null}
          {progress && !answer ? (
            <p className='mt-3 text-sm text-muted-foreground'>{progress}</p>
          ) : null}
          {answer ? (
            <div className='mt-3 rounded-md border bg-muted/20 p-4 text-sm leading-7 whitespace-pre-wrap'>
              {answer}
            </div>
          ) : !progress && !answerError ? (
            <p className='mt-3 text-sm text-muted-foreground'>
              点击「AI 回答」生成带引用的答案。
            </p>
          ) : null}

          {sources.length > 0 && (
            <div className='mt-4 grid gap-2 border-t pt-3'>
              <h4 className='text-sm font-medium'>引用来源</h4>
              <ul className='grid gap-2'>
                {sources.map((source, index) => (
                  <li
                    key={`${source.documentId ?? source.title}-${index}`}
                    className='rounded-md border px-3 py-2 text-sm'
                  >
                    <div className='flex items-start justify-between gap-2'>
                      <span className='font-medium'>{source.title}</span>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {source.pageLabel
                          ? `第 ${source.pageLabel} 页`
                          : source.physicalPageNumber != null
                            ? `物理页 ${source.physicalPageNumber}`
                            : ''}
                      </span>
                    </div>
                    {(source.quote || source.snippet) && (
                      <p className='mt-1 line-clamp-2 text-xs text-muted-foreground'>
                        {source.quote ?? source.snippet}
                      </p>
                    )}
                    {source.documentId && (
                      <Button
                        className='mt-1 h-auto p-0 text-xs'
                        size='inline'
                        variant='link'
                        onClick={() => openDocument(source.documentId)}
                      >
                        查看资料
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </PageCard>
      </div>
    </Page>
  )
}

function SearchHitItem({
  hit,
  onOpen,
}: {
  hit: KnowledgeSearchHit
  onOpen: (documentId: string | undefined) => void
}) {
  const pageText =
    hit.pageLabel ??
    (hit.physicalPageNumber != null ? String(hit.physicalPageNumber) : null)

  return (
    <li className='rounded-md border px-3 py-2'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='min-w-0 truncate font-medium'>{hit.sourceTitle}</span>
        <span className='flex shrink-0 items-center gap-2 text-xs text-muted-foreground'>
          {hit.score != null && (
            <Badge variant='secondary'>得分 {hit.score.toFixed(3)}</Badge>
          )}
          {pageText && <span>第 {pageText} 页</span>}
        </span>
      </div>
      <div className='mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
        {hit.sourceSection && <span>{hit.sourceSection}</span>}
        {hit.retrievalUnit && <span>单位：{hit.retrievalUnit}</span>}
        {hit.hitReason && <span>原因：{hit.hitReason}</span>}
      </div>
      <p className='mt-1 line-clamp-3 text-sm text-muted-foreground'>
        {hit.snippet || hit.content || '—'}
      </p>
      {hit.matchedTerms && hit.matchedTerms.length > 0 && (
        <div className='mt-1 flex flex-wrap gap-1'>
          {hit.matchedTerms.map((term) => (
            <Badge key={term} variant='info'>
              {term}
            </Badge>
          ))}
        </div>
      )}
      <Button
        className='mt-1 h-auto p-0 text-xs'
        size='inline'
        variant='link'
        onClick={() => onOpen(hit.documentId)}
      >
        查看资料
      </Button>
    </li>
  )
}

export default KnowledgeSearchTestPage
