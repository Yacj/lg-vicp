import { onScopeDispose, ref, watch } from 'vue'

export interface PdfPageImage { pageNumber: number, pageCount: number, imageDataUrl: string, pdfSha256: string }
interface Context { visible: boolean, resourceId: string, userId: string | null }

export function usePdfPages(context: () => Context, fetchPage: (id: string, page: number) => Promise<PdfPageImage>) {
  const pages = ref<PdfPageImage[]>([])
  const pageCount = ref(0)
  const loading = ref(false)
  const error = ref('')
  const zoom = ref(100)
  const staleError = new Error('文件已更新，请重试加载')
  let revision = 0
  let pdfHash = ''
  let failedPage = 0

  // 后端交互渲染限 2 并发，逐页串行加载；每页落地前都校验身份与文件指纹。
  async function loadFrom(number: number) {
    if (!context().visible || !context().userId || loading.value)
      return
    const requestRevision = ++revision
    const id = context().resourceId
    const userId = context().userId
    const current = () => context().visible && revision === requestRevision && id === context().resourceId && userId === context().userId
    loading.value = true
    error.value = ''
    let next = number
    try {
      while (current() && (pageCount.value === 0 || next <= pageCount.value)) {
        const value = await fetchPage(id, next)
        if (!current())
          return
        if (value.pageNumber !== next || value.pageCount < next || !value.imageDataUrl.startsWith('data:image/png;base64,'))
          throw new Error('这页暂时无法显示，请重试')
        if (pdfHash && value.pdfSha256 !== pdfHash) {
          pages.value = []
          pageCount.value = 0
          pdfHash = ''
          throw staleError
        }
        pdfHash = value.pdfSha256
        pageCount.value = value.pageCount
        pages.value.push(value)
        next++
      }
      failedPage = 0
    }
    catch (cause) {
      if (current()) {
        failedPage = cause === staleError ? 1 : next
        error.value = cause instanceof Error ? cause.message : '页面加载失败，请重试或下载文件查看'
      }
    }
    finally {
      if (current())
        loading.value = false
    }
  }

  function retry() {
    if (failedPage && !loading.value)
      void loadFrom(failedPage)
  }

  function reset() {
    revision++
    pages.value = []
    pageCount.value = 0
    pdfHash = ''
    failedPage = 0
    error.value = ''
    loading.value = false
    zoom.value = 100
  }
  watch([() => context().visible, () => context().resourceId, () => context().userId], () => {
    reset()
    if (context().visible)
      void loadFrom(1)
  }, { immediate: true })
  onScopeDispose(reset)
  return { pages, pageCount, loading, error, zoom, retry }
}
