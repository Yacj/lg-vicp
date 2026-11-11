import { useRef, useState } from 'react'
import { Search, Sparkles, Square } from 'lucide-react'
import {
  inspectKnowledgeVersionTest,
  postKnowledgeVersionTestQa,
} from '@/api/modules/knowledge'
import type {
  KnowledgeQaSource,
  KnowledgeVersionTestInspectResult,
} from '@/types/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { PageCard } from '@/components/layout/page'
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

export interface KnowledgeTestPanelProps {
  versionId: string | null
}

/**
 * 问答测试：只检索当前版本（允许草稿），用于发布前核对引用与命中。
 * 「仅检索」用 test-inspect（answer 恒为 null，属正常）；「回答」走 SSE。
 */
export function KnowledgeTestPanel({ versionId }: KnowledgeTestPanelProps) {
  const abortRef = useRef<AbortController | null>(null)

  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [inspect, setInspect] = useState<KnowledgeVersionTestInspectResult | null>(
    null
  )
  const [searchError, setSearchError] = useState<string | null>(null)

  const [answering, setAnswering] = useState(false)
  const [answer, setAnswer] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [sources, setSources] = useState<KnowledgeQaSource[]>([])
  const [answerError, setAnswerError] = useState<string | null>(null)

  const runInspect = async () => {
    const text = query.trim()
    if (!versionId || !text) {
      return
    }
    setSearching(true)
    setSearchError(null)
    try {
      const result = await inspectKnowledgeVersionTest(versionId, {
        limit: 8,
        query: text,
      })
      setInspect(result)
    } catch (error) {
      setSearchError(errorMessage(error))
      setInspect(null)
    } finally {
      setSearching(false)
    }
  }

  const runAnswer = async () => {
    const text = query.trim()
    if (!versionId || !text) {
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setAnswering(true)
    setAnswer('')
    setSources([])
    setProgress('正在检索当前版本…')
    setAnswerError(null)

    try {
      await postKnowledgeVersionTestQa(
        versionId,
        { limit: 8, query: text },
        {
          onEvent: (event) => {
            if (event.type === 'progress') {
              setProgress(event.data.message ?? '正在检索当前版本…')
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
    }
  }

  if (!versionId) {
    return (
      <PageCard className='p-6 text-sm text-muted-foreground'>
        当前版本还没有内容，无法测试问答。
      </PageCard>
    )
  }

  return (
    <div className='grid gap-4'>
      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid min-w-0 flex-1 gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            测试问题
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
        <Button disabled={searching} variant='outline' onClick={() => void runInspect()}>
          <Search />
          {searching ? '检索中…' : '仅检索'}
        </Button>
        {answering ? (
          <Button
            variant='outline'
            onClick={() => {
              abortRef.current?.abort()
              setAnswering(false)
              setProgress(null)
            }}
          >
            <Square />
            停止
          </Button>
        ) : (
          <Button onClick={() => void runAnswer()}>
            <Sparkles />
            AI 回答
          </Button>
        )}
        <p className='w-full text-xs text-muted-foreground'>
          只使用当前版本的内容，草稿也可以测试；发布前请确认引用页面。
        </p>
      </PageCard>

      <div className='grid gap-4 xl:grid-cols-2'>
        <PageCard className='flex min-w-0 flex-col p-4'>
          <h3 className='text-sm font-semibold'>命中内容</h3>
          {searchError ? (
            <p className='mt-2 text-sm text-destructive'>{searchError}</p>
          ) : !inspect ? (
            <p className='mt-2 text-sm text-muted-foreground'>
              点击「仅检索」查看当前版本命中的分块与页码。
            </p>
          ) : inspect.retrievedChunks.length === 0 &&
            inspect.sources.length === 0 ? (
            <p className='mt-2 text-sm text-muted-foreground'>
              当前版本没有命中内容，可能还没有更新问答内容。
            </p>
          ) : (
            <div className='mt-2 grid gap-3'>
              {inspect.sources.length > 0 && (
                <div className='grid gap-2'>
                  <h4 className='text-xs font-medium text-muted-foreground'>
                    引用来源
                  </h4>
                  <ul className='grid gap-2'>
                    {inspect.sources.map((source, index) => (
                      <li
                        key={`${source.pageId ?? source.title}-${index}`}
                        className='rounded-md border px-3 py-2 text-sm'
                      >
                        <div className='flex items-center justify-between gap-2'>
                          <span className='truncate font-medium'>
                            {source.title}
                          </span>
                          <span className='shrink-0 text-xs text-muted-foreground'>
                            {source.pageLabel
                              ? `第 ${source.pageLabel} 页`
                              : source.physicalPageNumber != null
                                ? `物理页 ${source.physicalPageNumber}`
                                : ''}
                          </span>
                        </div>
                        {source.quote && (
                          <p className='mt-1 line-clamp-2 text-xs text-muted-foreground'>
                            {source.quote}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {inspect.retrievedChunks.length > 0 && (
                <div className='grid gap-2'>
                  <h4 className='text-xs font-medium text-muted-foreground'>
                    命中分块
                  </h4>
                  <ul className='grid gap-2'>
                    {inspect.retrievedChunks.map((chunk, index) => (
                      <li
                        key={chunk.chunkId ?? `chunk-${index}`}
                        className='rounded-md border px-3 py-2'
                      >
                        <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                          {chunk.score != null && (
                            <Badge variant='secondary'>
                              得分 {chunk.score.toFixed(3)}
                            </Badge>
                          )}
                          {chunk.pageLabel && <span>第 {chunk.pageLabel} 页</span>}
                          {chunk.retrievalUnit && (
                            <span>单位：{chunk.retrievalUnit}</span>
                          )}
                          {chunk.traceable === false && (
                            <span className='text-amber-600'>不可追溯</span>
                          )}
                        </div>
                        <p className='mt-1 line-clamp-3 text-sm text-muted-foreground'>
                          {chunk.content || '—'}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </PageCard>

        <PageCard className='flex min-w-0 flex-col p-4'>
          <h3 className='text-sm font-semibold'>回答</h3>
          {answerError ? (
            <p className='mt-2 text-sm text-destructive'>{answerError}</p>
          ) : null}
          {progress && !answer ? (
            <p className='mt-2 text-sm text-muted-foreground'>{progress}</p>
          ) : null}
          {answer ? (
            <div className='mt-2 rounded-md border bg-muted/20 p-4 text-sm leading-7 whitespace-pre-wrap'>
              {answer}
            </div>
          ) : !progress && !answerError ? (
            <p className='mt-2 text-sm text-muted-foreground'>
              点击「AI 回答」生成带引用的答案。
            </p>
          ) : null}

          {sources.length > 0 && (
            <div className='mt-3 grid gap-2 border-t pt-3'>
              <h4 className='text-sm font-medium'>回答引用</h4>
              <ul className='grid gap-2'>
                {sources.map((source, index) => (
                  <li
                    key={`${source.title}-${index}`}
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
                  </li>
                ))}
              </ul>
            </div>
          )}
        </PageCard>
      </div>
    </div>
  )
}
