<script setup lang="ts">
import type { LibraryDocumentDetail, LibrarySignedUrlResult } from '@/api/modules/library'
import type { ApiEnvelope } from '@/api/types'
import type { PdfPageImage } from '@/composables/usePdfPages'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { libraryApi } from '@/api/modules/library'
import FileKindIcon from '@/components/FileKindIcon.vue'
import PdfPagesViewer from '@/components/PdfPagesViewer.vue'
import { useAuthGate } from '@/composables/useAuthGate'
import { useBackNavigation } from '@/composables/useBackNavigation'
import { openOriginalFile } from '@/services/files/openOriginalFile'
import { getPlatformInfo } from '@/services/platform'
import { useAuthStore } from '@/store/auth'

/**
 * C 端公开文库详情：PDF 页内连续预览为主体，下载收进右上菜单。
 *
 * 打开方式按平台分流（由 openOriginalFile 统一处理，不在本页写 H5 兜底）：
 * - H5 PDF：页内逐页渲染（GET /client/library/documents/:id/pages/:page）；
 * - H5 Word / 小程序 / App：签名地址 + 系统阅读器，保存仅发生在下载动作。
 * 签名地址每次点击重新申请，过期或已下架时给出明确提示。
 */
definePage({
  name: 'library-detail',
  layout: 'default',
  style: { navigationStyle: 'custom' },
})

const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()
const toast = useGlobalToast()
const auth = useAuthStore()
const platform = getPlatformInfo().platform

// uni-app 页面参数以 onLoad 回调为准（H5/小程序一致），route.query/params 仅作兜底
const documentId = ref('')
onLoad((options) => {
  documentId.value = typeof options?.id === 'string' ? options.id : ''
})
// #ifdef H5
// 浏览器同页只切换query时，uni-app可能复用页面而不再触发onLoad。
function syncDocumentLocation() {
  const [path, query = ''] = window.location.hash.slice(1).split('?')
  if (path === '/pages/library-detail/index')
    documentId.value = new URLSearchParams(query).get('id') ?? ''
}
onMounted(() => {
  if (platform === 'h5')
    window.addEventListener('hashchange', syncDocumentLocation)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', syncDocumentLocation))
// #endif

const detail = ref<LibraryDocumentDetail | null>(null)
const status = ref<'loading' | 'success' | 'error' | 'unavailable'>('loading')
const errorMessage = ref('')
const fileAction = ref<'preview' | 'download' | null>(null)
const fileError = ref('')
// 页面可见性同时是内嵌阅读器的取数开关；隐藏后迟到的响应不再落地。
const visible = ref(false)
const moreVisible = ref(false)
let loadRevision = 0
let fileRevision = 0

const isPdf = computed(() => detail.value?.mimeType === 'application/pdf')
const fileKind = computed(() => (isPdf.value ? 'PDF' : 'Word'))
const inlineViewerActive = computed(() => platform === 'h5' && visible.value && status.value === 'success' && isPdf.value)
const moreActions = computed(() => (detail.value ? [{ name: platform === 'h5' ? '下载' : '保存并打开', value: 'download' }] : []))
const metaLine = computed(() => {
  const doc = detail.value
  if (!doc)
    return ''
  const published = doc.publishedAt ? formatDate(doc.publishedAt) : ''
  return [fileKind.value, formatSize(doc.sizeBytes), published ? `发布于 ${published}` : ''].filter(Boolean).join(' · ')
})
const tagLine = computed(() => {
  const doc = detail.value
  if (!doc)
    return ''
  return [doc.categoryName, doc.region, doc.year ? `${doc.year} 年` : null].filter(Boolean).join(' · ')
})
const openHint = computed(() => {
  if (platform === 'app')
    return '使用设备文档阅读器打开，保存后可在阅读器中导出。'
  return '使用小程序文档阅读器打开，可通过右上角菜单导出。'
})

onShow(() => {
  visible.value = true
  void load()
})

function stopPage() {
  visible.value = false
  loadRevision++
  fileRevision++
  fileAction.value = null
  moreVisible.value = false
}
onHide(stopPage)
onUnload(stopPage)
onBeforeUnmount(stopPage)

watch([documentId, () => auth.user?.id], () => {
  loadRevision++
  fileRevision++
  fileAction.value = null
  fileError.value = ''
  moreVisible.value = false
  detail.value = null
  errorMessage.value = ''
  status.value = 'loading'
  if (visible.value)
    void load()
})

function messageOf(error: unknown) {
  return (error as { message?: string })?.message || '请稍后重试'
}

function isUnavailable(error: unknown) {
  const message = messageOf(error)
  return /下架|不存在/.test(message)
}

async function load() {
  if (!requireLogin({ showToast: false })) {
    detail.value = null
    status.value = 'error'
    errorMessage.value = '请登录后查看公开资料'
    return
  }
  if (!documentId.value) {
    detail.value = null
    status.value = 'error'
    errorMessage.value = '缺少资料标识'
    return
  }
  const revision = ++loadRevision
  const id = documentId.value
  const userId = auth.user?.id
  const current = () => visible.value && revision === loadRevision && documentId.value === id && auth.user?.id === userId
  status.value = 'loading'
  errorMessage.value = ''
  fileError.value = ''
  try {
    const response = await libraryApi.detail(id).send() as ApiEnvelope<{ document: LibraryDocumentDetail }>
    if (!current())
      return
    const doc = response?.data?.document ?? null
    if (!doc) {
      detail.value = null
      status.value = 'unavailable'
      errorMessage.value = '该资料已下架或不存在'
      return
    }
    detail.value = doc
    status.value = 'success'
  }
  catch (error) {
    if (!current())
      return
    detail.value = null
    if (isUnavailable(error)) {
      status.value = 'unavailable'
      errorMessage.value = '该资料已下架或不存在'
    }
    else {
      status.value = 'error'
      errorMessage.value = messageOf(error)
    }
  }
}

function signedUrlIsFresh(result: LibrarySignedUrlResult, requestedAt: number) {
  if (!result?.url)
    return false
  const ttlMs = Number(result.expiresIn) * 1000
  return Number.isFinite(ttlMs) && ttlMs > 0 && Date.now() - requestedAt < ttlMs
}

async function fetchLibraryPdfPage(id: string, page: number): Promise<PdfPageImage> {
  return (await libraryApi.getPdfPage(id, page).send(true) as ApiEnvelope<PdfPageImage>).data
}

async function handlePreview() {
  if (fileAction.value || !detail.value || !visible.value || !requireLogin())
    return
  const id = documentId.value
  const userId = auth.user?.id
  const revision = ++fileRevision
  const current = () => visible.value && revision === fileRevision && documentId.value === id && auth.user?.id === userId
  const mimeType = detail.value.mimeType
  fileAction.value = 'preview'
  fileError.value = ''
  try {
    await openOriginalFile({
      mimeType,
      mode: 'preview',
      isCurrent: current,
      getUrl: async () => {
        const requestedAt = Date.now()
        const response = await libraryApi.previewUrl(id).send(true) as ApiEnvelope<LibrarySignedUrlResult>
        const signed = response?.data
        if (!signed || !signedUrlIsFresh(signed, requestedAt))
          throw new Error('预览地址已过期，请重新点击')
        return { url: signed.url, expiresIn: signed.expiresIn }
      },
    })
  }
  catch (error) {
    if (!current())
      return
    if (isUnavailable(error)) {
      detail.value = null
      status.value = 'unavailable'
      errorMessage.value = '该资料已下架或不存在'
      return
    }
    fileError.value = messageOf(error)
  }
  finally {
    if (current())
      fileAction.value = null
  }
}

async function handleDownload() {
  if (fileAction.value || !detail.value || !visible.value || !requireLogin())
    return
  const id = documentId.value
  const userId = auth.user?.id
  const revision = ++fileRevision
  const current = () => visible.value && revision === fileRevision && documentId.value === id && auth.user?.id === userId
  const mimeType = detail.value.mimeType
  fileAction.value = 'download'
  fileError.value = ''
  try {
    await openOriginalFile({
      mimeType,
      mode: 'download',
      isCurrent: current,
      getUrl: async () => {
        const requestedAt = Date.now()
        const response = await libraryApi.downloadUrl(id).send(true) as ApiEnvelope<LibrarySignedUrlResult>
        const signed = response?.data
        if (!signed || !signedUrlIsFresh(signed, requestedAt))
          throw new Error('下载地址已过期，请重新点击')
        return { url: signed.url, expiresIn: signed.expiresIn }
      },
    })
    if (current())
      toast.success(platform === 'h5' ? '文件已开始下载' : '文件已保存到应用并打开')
  }
  catch (error) {
    if (!current())
      return
    if (isUnavailable(error)) {
      detail.value = null
      status.value = 'unavailable'
      errorMessage.value = '该资料已下架或不存在'
      return
    }
    fileError.value = messageOf(error)
  }
  finally {
    if (current())
      fileAction.value = null
  }
}

function handleMoreSelect(event: { item: { value?: string } }) {
  moreVisible.value = false
  if (event.item.value === 'download')
    void handleDownload()
}

function formatSize(bytes: number) {
  if (!bytes || bytes <= 0)
    return ''
  if (bytes < 1024 * 1024)
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatDate(value: string | null) {
  if (!value)
    return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime()))
    return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
</script>

<template>
  <view class="app-page library-detail box-border min-h-screen">
    <wd-navbar
      safe-area-inset-top left-arrow placeholder fixed
      title="资料详情"
      @click-left="goBack"
    >
      <template v-if="detail" #right>
        <view class="flex items-center justify-center px-2" aria-label="更多" @click="moreVisible = true">
          <wd-icon name="more" size="36rpx" color="var(--app-text-primary)" />
        </view>
      </template>
    </wd-navbar>

    <view class="library-detail__body">
      <view v-if="status === 'loading'" class="library-detail__state">
        <wd-loading size="44rpx" color="var(--app-action-primary)" />
        <text class="app-muted mt-3 text-3">
          正在加载资料
        </text>
      </view>

      <view v-else-if="status === 'unavailable'" class="library-detail__state">
        <wd-empty icon="content" :tip="errorMessage || '该资料已下架或不存在'" />
        <wd-button size="small" variant="plain" custom-class="mt-4!" @click="goBack">
          返回文库
        </wd-button>
      </view>

      <view v-else-if="status === 'error'" class="library-detail__state">
        <wd-empty icon="content" :tip="errorMessage || '资料加载失败'" />
        <wd-button size="small" custom-class="mt-4!" @click="load">
          重新加载
        </wd-button>
      </view>

      <template v-else-if="detail">
        <view class="library-detail__header">
          <view class="text-4.5 font-bold leading-6">
            {{ detail.title }}
          </view>
          <view class="app-muted mt-1.5 text-2.5">
            {{ metaLine }}
          </view>
          <view v-if="tagLine" class="app-muted mt-1 text-2.5">
            {{ tagLine }}
          </view>
          <view v-if="detail.summary" class="app-muted mt-2 text-3 leading-5.5">
            {{ detail.summary }}
          </view>
        </view>

        <PdfPagesViewer
          v-if="isPdf && platform === 'h5'"
          class="mt-3"
          :active="inlineViewerActive"
          :resource-id="documentId"
          :user-id="auth.user?.id ?? null"
          :fetch-page="fetchLibraryPdfPage"
        />
        <view v-else class="library-detail__file-state">
          <template v-if="platform === 'h5' && !isPdf">
            <wd-empty icon="no-result" tip="该格式暂不支持在线预览" />
            <text class="app-muted mt-2 text-2.5 leading-4.5">
              可在右上角「更多」菜单中下载后查看
            </text>
          </template>
          <template v-else>
            <FileKindIcon :mime-type="detail.mimeType" size="120rpx" />
            <text class="library-detail__file-name">
              {{ detail.fileName }}
            </text>
            <text class="app-muted mt-2 text-2.5 leading-4.5">
              {{ openHint }}
            </text>
            <wd-button size="small" custom-class="mt-4!" :loading="fileAction === 'preview'" :disabled="Boolean(fileAction)" @click="handlePreview">
              {{ isPdf ? '打开 PDF' : '打开文档' }}
            </wd-button>
          </template>
        </view>
        <view v-if="fileError" class="app-danger-text mt-2 px-1 text-3">
          {{ fileError }}
        </view>
      </template>
    </view>

    <wd-action-sheet
      v-model="moreVisible"
      title="更多"
      cancel-text="取消"
      :actions="moreActions"
      @select="handleMoreSelect"
    />
  </view>
</template>

<style lang="scss" scoped>
.library-detail {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background: var(--app-bg-canvas);
}

.library-detail__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding: var(--app-space-3) var(--app-page-padding) calc(48rpx + env(safe-area-inset-bottom));
}

.library-detail__state {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 120rpx 0;
  text-align: center;
}

.library-detail__file-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: var(--app-space-3);
  padding: 72rpx 32rpx;
  border: 1px solid var(--app-border-default);
  border-radius: 16rpx;
  background: var(--app-bg-surface);
  text-align: center;
}

.library-detail__file-name {
  max-width: 100%;
  overflow: hidden;
  margin-top: 20rpx;
  color: var(--app-text-secondary);
  font-size: 26rpx;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
