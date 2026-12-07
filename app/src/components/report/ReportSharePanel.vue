<script setup lang="ts">
import type { AiShareLinkRecord, ApiEnvelope, CreateShareResult, DownloadUrlResult } from '@/api/types'
import { reportApi } from '@/api/modules/reports'
import { shareApi } from '@/api/modules/shares'
import { formatReportDate } from '@/constants/reports'

const props = defineProps<{
  modelValue: boolean
  reportId: string
  defaultTitle: string
  links: AiShareLinkRecord[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'created': [result: CreateShareResult]
  'disabled': [id: string]
}>()

const { info: toastInfo, success: toastSuccess } = useGlobalToast()
const { loading: showLoading, close: hideLoading } = useGlobalLoading()
const globalDialog = useGlobalDialog()

const title = ref('')
const creating = ref(false)
const created = ref<CreateShareResult | null>(null)
const disablingId = ref('')
const filePath = ref('')
const preparingFile = ref(false)
const prepareFailed = ref(false)
const prepareMessage = ref('')
let prepareRevision = 0
/** 小程序直接转发 PDF 文件，不创建分享页，也不展示历史链接 */
const isMiniProgram = ref(false)
// #ifdef MP-WEIXIN
isMiniProgram.value = true
// #endif

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value),
})

const fileShareHint = computed(() => {
  if (prepareFailed.value)
    return prepareMessage.value || '文件准备失败，请重试'
  if (filePath.value)
    return '将把 PDF 文件发给微信好友'
  return '正在准备 PDF 文件'
})

watch(
  () => props.modelValue,
  (value) => {
    if (!value) {
      prepareRevision++
      return
    }
    title.value = props.defaultTitle
    created.value = null
    creating.value = false
    disablingId.value = ''
    filePath.value = ''
    preparingFile.value = false
    prepareFailed.value = false
    prepareMessage.value = ''
    if (isMiniProgram.value)
      void preparePdfFile()
  },
)

function pdfFileName(value: string) {
  const cleaned = value.replace(/[\\/:*?"<>|\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  const base = cleaned || '报告'
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}

async function preparePdfFile() {
  if (!props.reportId || !isMiniProgram.value)
    return
  const id = props.reportId
  const revision = ++prepareRevision
  const current = () => props.modelValue && revision === prepareRevision && props.reportId === id
  filePath.value = ''
  prepareFailed.value = false
  prepareMessage.value = ''
  preparingFile.value = true
  try {
    const response = await reportApi.getArtifactDownloadUrl(id, 'PDF').send(true) as ApiEnvelope<DownloadUrlResult>
    if (!current())
      return
    const url = response.data?.url
    if (!url)
      throw new Error('报告文件地址为空，请稍后重试')
    const tempFilePath = await new Promise<string>((resolve, reject) => {
      uni.downloadFile({
        url,
        success: (result) => {
          if (typeof result.statusCode === 'number' && result.statusCode !== 200) {
            reject(new Error('文件下载失败，请重试'))
            return
          }
          if (!result.tempFilePath) {
            reject(new Error('文件下载失败，未获得临时文件'))
            return
          }
          resolve(result.tempFilePath)
        },
        fail: () => reject(new Error('文件下载失败，请检查网络')),
      })
    })
    if (!current())
      return
    filePath.value = tempFilePath
  }
  catch (error) {
    if (!current())
      return
    prepareFailed.value = true
    prepareMessage.value = error instanceof Error ? error.message : '文件准备失败，请重试'
  }
  finally {
    if (current())
      preparingFile.value = false
  }
}

function sharePdfFile() {
  const path = filePath.value
  if (!path)
    return
  if (typeof uni.shareFileMessage !== 'function') {
    toastInfo('当前微信版本不支持转发文件')
    return
  }
  uni.shareFileMessage({
    filePath: path,
    fileName: pdfFileName(props.defaultTitle),
    success: () => {
      visible.value = false
    },
    fail: (error) => {
      const message = (error as { errMsg?: string }).errMsg || ''
      if (message.includes('cancel'))
        return
      toastInfo('分享失败，请重试')
    },
  })
}

function linkMeta(link: AiShareLinkRecord) {
  const views = `已访问 ${link.viewCount} 次`
  const expiry = link.expiresAt ? `有效期至 ${formatReportDate(link.expiresAt)}` : '长期有效'
  const limit = link.maxViews ? `最多 ${link.maxViews} 次` : ''
  return [views, expiry, limit].filter(Boolean).join(' · ')
}

async function create() {
  const content = title.value.trim()
  if (!content) {
    toastInfo('请输入分享标题')
    return
  }
  if (!props.reportId || creating.value)
    return

  creating.value = true
  showLoading('正在生成分享链接')
  try {
    const response = await shareApi
      .create({ targetType: 'REPORT_ARTIFACT', reportId: props.reportId, artifactType: 'PDF', title: content })
      .send() as ApiEnvelope<CreateShareResult>
    created.value = response.data
    emit('created', response.data)
    // #ifdef H5
    copyLink(response.data.share.token)
    // #endif
  }
  catch (error) {
    toastInfo(error instanceof Error ? error.message : '创建分享失败，请重试')
  }
  finally {
    creating.value = false
    hideLoading()
  }
}

function copyLink(token: string) {
  // #ifdef H5
  uni.setClipboardData({
    data: `${location.origin}${location.pathname}#/pages/share/index?token=${token}`,
  })
  // #endif
}

function confirmDisable(link: AiShareLinkRecord) {
  if (disablingId.value)
    return
  globalDialog.confirm({
    title: '停用分享链接',
    msg: `停用后「${link.title}」立即无法打开，确定停用？`,
    confirmButtonText: '停用',
    cancelButtonText: '取消',
    confirmButtonProps: { type: 'danger' },
    success: () => {
      void disable(link)
    },
  })
}

async function disable(link: AiShareLinkRecord) {
  disablingId.value = link.id
  try {
    await shareApi.disable(link.id).send()
    emit('disabled', link.id)
    toastSuccess('分享链接已停用')
  }
  catch (error) {
    toastInfo(error instanceof Error ? error.message : '停用失败，请重试')
  }
  finally {
    disablingId.value = ''
  }
}

function close() {
  visible.value = false
}
</script>

<template>
  <wd-popup
    v-model="visible"
    position="bottom"
    :z-index="2000"
    :close-on-click-modal="false"
    custom-class="report-share-panel"
    @close="close"
  >
    <view class="report-share-panel__body">
      <view class="report-share-panel__header">
        <text class="report-share-panel__title">
          分享报告 PDF
        </text>
        <view class="report-share-panel__close" @click="close">
          <wd-icon name="close" size="32rpx" color="var(--app-text-tertiary)" />
        </view>
      </view>

      <!-- #ifdef MP-WEIXIN -->
      <text class="report-share-panel__hint">
        {{ fileShareHint }}
      </text>
      <button v-if="prepareFailed" class="report-share-panel__primary" @click="preparePdfFile">
        重试
      </button>
      <button v-else class="report-share-panel__primary" :disabled="!filePath || preparingFile" @click="sharePdfFile">
        分享给微信好友
      </button>
      <!-- #endif -->

      <!-- #ifndef MP-WEIXIN -->
      <template v-if="!created">
        <view class="report-share-panel__field">
          <text class="report-share-panel__label">
            分享标题
          </text>
          <input
            v-model="title"
            class="report-share-panel__input"
            :maxlength="160"
            placeholder="给这次分享起个标题"
            placeholder-class="report-share-panel__placeholder"
          >
        </view>
        <text class="report-share-panel__hint">
          对方打开链接即可下载这份 PDF，不会看到项目资料或对话内容。
        </text>
        <button class="report-share-panel__primary" :disabled="creating" @click="create">
          {{ creating ? '生成中...' : '生成分享链接' }}
        </button>
      </template>

      <template v-else>
        <view class="report-share-panel__card">
          <text class="report-share-panel__card-title">
            {{ created.share.title }}
          </text>
          <text class="report-share-panel__card-meta">
            {{ created.message }}
          </text>
        </view>
        <button class="report-share-panel__primary" @click="copyLink(created.share.token)">
          复制链接
        </button>
      </template>

      <view v-if="links.length" class="report-share-panel__links">
        <text class="report-share-panel__label">
          已生成的链接
        </text>
        <view v-for="link in links" :key="link.id" class="report-share-panel__link">
          <view class="min-w-0 flex-1">
            <text class="report-share-panel__link-title">
              {{ link.title }}
            </text>
            <text class="report-share-panel__link-meta">
              {{ linkMeta(link) }}
            </text>
          </view>
          <wd-button
            size="small"
            variant="plain"
            :loading="disablingId === link.id"
            :disabled="Boolean(disablingId)"
            @click="confirmDisable(link)"
          >
            停用
          </wd-button>
        </view>
      </view>
      <!-- #endif -->
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
:deep(.report-share-panel) {
  border-radius: 32rpx 32rpx 0 0;
  overflow: hidden;
  background: var(--app-bg-surface);
}

.report-share-panel__body {
  max-height: 76vh;
  padding: 32rpx 32rpx;
  padding-bottom: calc(32rpx + env(safe-area-inset-bottom));
  overflow-y: auto;
}

.report-share-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 28rpx;
}

.report-share-panel__title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--app-text-primary);
}

.report-share-panel__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
}

.report-share-panel__field {
  padding: 24rpx;
  border-radius: 20rpx;
  background: var(--app-bg-drawer);
  border: 1px solid var(--app-border-default);
}

.report-share-panel__label {
  display: block;
  margin-bottom: 16rpx;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.report-share-panel__input {
  width: 100%;
  font-size: 28rpx;
  color: var(--app-text-primary);
}

.report-share-panel__placeholder {
  color: var(--app-text-disabled);
}

.report-share-panel__hint {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  line-height: 1.6;
  color: var(--app-text-tertiary);
}

.report-share-panel__card {
  padding: 28rpx 24rpx;
  border-radius: 20rpx;
  background: var(--app-bg-drawer);
  border: 1px solid var(--app-border-default);
}

.report-share-panel__card-title {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: var(--app-text-primary);
  word-break: break-all;
}

.report-share-panel__card-meta {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.report-share-panel__primary {
  width: 100%;
  margin-top: 28rpx;
  padding: 0;
  font-size: 30rpx;
  font-weight: 500;
  line-height: 88rpx;
  color: var(--app-text-inverse);
  text-align: center;
  border: none;
  border-radius: 999rpx;
  background: var(--app-action-primary);
}

.report-share-panel__primary::after {
  border: none;
}

.report-share-panel__primary[disabled] {
  opacity: 0.6;
}

.report-share-panel__links {
  margin-top: 32rpx;
  padding-top: 24rpx;
  border-top: 1px solid var(--app-border-default);
}

.report-share-panel__link {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 20rpx 0;
  border-bottom: 1px solid var(--app-border-default);
}

.report-share-panel__link:last-child {
  border-bottom: 0;
}

.report-share-panel__link-title {
  display: block;
  font-size: 28rpx;
  color: var(--app-text-primary);
  word-break: break-all;
}

.report-share-panel__link-meta {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: var(--app-text-tertiary);
}
</style>
