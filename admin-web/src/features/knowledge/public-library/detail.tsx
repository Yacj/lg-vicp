import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  fetchPublicLibraryDocumentDetail,
  fetchPublicLibraryDocumentPage,
  fetchPublicLibraryDocumentPages,
  fetchPublicLibraryDocumentToc,
} from '@/api/modules/knowledge'
import type { KnowledgeTocItem } from '@/types/knowledge'
import { useGoBack } from '@/hooks/use-go-back'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'

const TOC_PAGE_SIZE = 100

/** 目录缩进走固定档位，避免动态内联样式 */
const TOC_INDENT = ['ps-2', 'ps-5', 'ps-8', 'ps-11'] as const

function tocIndent(depth: number): string {
  return TOC_INDENT[Math.min(depth, TOC_INDENT.length - 1)] ?? 'ps-2'
}

function flattenToc(items: readonly KnowledgeTocItem[], depth = 0): Array<{
  item: KnowledgeTocItem
  depth: number
}> {
  return items.flatMap((item) => [
    { depth, item },
    ...flattenToc(item.children ?? [], depth + 1),
  ])
}

/** 只读阅读器：目录跳页 + 上一页/下一页，不做任何编辑入口 */
export function KnowledgePublicDocumentPage({
  documentId,
}: {
  documentId: string
}) {
  const navigate = useNavigate()
  const [physicalPage, setPhysicalPage] = useState<number | null>(null)

  const goBack = useGoBack(() => {
    void navigate({ params: { _splat: 'knowledge/public-library' }, to: '/$' })
  })

  const detailQuery = useQuery({
    queryFn: ({ signal }) => fetchPublicLibraryDocumentDetail(documentId, signal),
    queryKey: ['knowledge-public-document', documentId],
  })
  const tocQuery = useQuery({
    queryFn: ({ signal }) => fetchPublicLibraryDocumentToc(documentId, signal),
    queryKey: ['knowledge-public-toc', documentId],
  })
  const pagesQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchPublicLibraryDocumentPages(documentId, 1, TOC_PAGE_SIZE, signal),
    queryKey: ['knowledge-public-pages', documentId],
  })

  const pages = pagesQuery.data?.items ?? []
  const activePageNumber = physicalPage ?? pages[0]?.physicalPageNumber ?? 1

  const pageQuery = useQuery({
    enabled: pages.length > 0,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchPublicLibraryDocumentPage(documentId, activePageNumber, signal),
    queryKey: ['knowledge-public-page', documentId, activePageNumber],
  })

  const tocRows = flattenToc(tocQuery.data?.items ?? [])
  const page = pageQuery.data?.page ?? null
  const document = detailQuery.data?.document ?? null
  const activeIndex = pages.findIndex(
    (item) => item.physicalPageNumber === activePageNumber
  )

  return (
    <Page>
      <PageHeader
        title={document?.title ?? '公开知识阅读'}
        breadcrumbTail={document?.title}
        back={{ label: '返回列表', onClick: goBack }}
      />

      <div className='grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]'>
        <PageCard className='p-3'>
          <h3 className='px-2 pb-2 text-sm font-semibold'>目录</h3>
          {tocQuery.isPending ? (
            <p className='px-2 text-sm text-muted-foreground'>加载中…</p>
          ) : tocRows.length === 0 ? (
            <p className='px-2 text-sm text-muted-foreground'>该资料没有目录</p>
          ) : (
            <ul className='max-h-[60vh] overflow-y-auto'>
              {tocRows.map(({ item, depth }) => (
                <li key={item.id}>
                  <button
                    className={`w-full rounded py-1.5 pe-2 text-left text-sm hover:bg-accent ${tocIndent(depth)}`}
                    type='button'
                    onClick={() => {
                      if (item.physicalPageNumber != null) {
                        setPhysicalPage(item.physicalPageNumber)
                      }
                    }}
                  >
                    <span className='line-clamp-2'>{item.title}</span>
                    {item.pageLabel && (
                      <span className='text-xs text-muted-foreground'>
                        {item.pageLabel}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PageCard>

        <PageCard className='flex min-w-0 flex-col p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-3'>
            <div className='min-w-0'>
              <div className='truncate text-sm font-medium'>
                第 {page?.pageLabel ?? activePageNumber} 页
                {page?.pageTitle ? ` · ${page.pageTitle}` : ''}
              </div>
              <div className='text-xs text-muted-foreground'>
                物理页 {activePageNumber} / {pages.length}
              </div>
            </div>
            <div className='flex items-center gap-2'>
              <Button
                disabled={activeIndex <= 0}
                size='sm'
                variant='outline'
                onClick={() => {
                  const prev = pages[activeIndex - 1]
                  if (prev?.physicalPageNumber != null) {
                    setPhysicalPage(prev.physicalPageNumber)
                  }
                }}
              >
                <ChevronLeft />
                上一页
              </Button>
              <Button
                disabled={activeIndex < 0 || activeIndex >= pages.length - 1}
                size='sm'
                variant='outline'
                onClick={() => {
                  const next = pages[activeIndex + 1]
                  if (next?.physicalPageNumber != null) {
                    setPhysicalPage(next.physicalPageNumber)
                  }
                }}
              >
                下一页
                <ChevronRight />
              </Button>
            </div>
          </div>

          {pageQuery.isPending ? (
            <p className='p-6 text-sm text-muted-foreground'>正在加载页面…</p>
          ) : pageQuery.isError ? (
            <p className='p-6 text-sm text-destructive'>页面加载失败</p>
          ) : !page ? (
            <p className='p-6 text-sm text-muted-foreground'>
              该资料没有可阅读的页面。
            </p>
          ) : (
            <div className='grid gap-4 pt-3'>
              {page.pageImageUrl && (
                <div className='grid place-items-center overflow-auto rounded-md border bg-muted/30 p-2'>
                  <img
                    alt={`第 ${page.pageLabel ?? page.physicalPageNumber} 页`}
                    className='max-h-[70vh] w-auto object-contain'
                    src={page.pageImageUrl}
                  />
                </div>
              )}
              <div className='rounded-md border p-4 text-sm leading-7 whitespace-pre-wrap'>
                {page.fullText || page.extractedText || '该页没有提取到文字'}
              </div>
            </div>
          )}
        </PageCard>
      </div>
    </Page>
  )
}
