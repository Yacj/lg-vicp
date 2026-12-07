<script setup lang="ts">
import type { ApiEnvelope, PublicShareResult, ShareMessageSnapshot } from '@/api/types'
import AiComparisonCard from '@/components/ai/AiComparisonCard.vue'
import AiKnowledgeCompare from '@/components/ai/AiKnowledgeCompare.vue'
import AiMaterialComparisonList from '@/components/ai/AiMaterialComparisonList.vue'
import AiProductCard from '@/components/ai/AiProductCard.vue'
import AiReferenceAnswer from '@/components/ai/AiReferenceAnswer.vue'
import { shareApi } from '@/api/modules/shares'
import { openOriginalFile } from '@/services/files/openOriginalFile'
import MpHtml from '@/uni_modules/mp-html/components/mp-html/mp-html.vue'
import { markdownTagStyle, renderMarkdown } from '@/utils/markdown'

definePage({
  name: 'share',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
  },
})

const { goBack } = useBackNavigation()

const token = ref('')
const loading = ref(true)
const failed = ref(false)
const share = ref<PublicShareResult | null>(null)
const shareMessages = computed(() => share.value?.payload.messages ?? [])
const isFileShare = computed(() => share.value?.targetType === 'REPORT_ARTIFACT')
const fileName = computed(() => share.value?.payload.fileName ?? '')
const opening = ref(false)
const openError = ref('')
let openRevision = 0

/** 下载地址是短期签名，每次点击都重新向公开接口取一次，过期也能继续下载。 */
async function openFile() {
  if (opening.value || !token.value)
    return
  const revision = ++openRevision
  opening.value = true
  openError.value = ''
  try {
    await openOriginalFile({
      mimeType: share.value?.payload.artifactType === 'PDF' ? 'application/pdf' : null,
      mode: 'download',
      isCurrent: () => revision === openRevision,
      getUrl: async () => {
        const response = await shareApi.getPublic(token.value).send() as ApiEnvelope<PublicShareResult>
        const payload = response.data?.payload
        if (!payload?.downloadUrl)
          throw new Error('分享链接不存在或已失效')
        return { url: payload.downloadUrl, expiresIn: payload.expiresIn ?? 0 }
      },
    })
  }
  catch (error) {
    if (revision === openRevision)
      openError.value = error instanceof Error ? error.message : '文件打开失败，请重试'
  }
  finally {
    if (revision === openRevision)
      opening.value = false
  }
}

function resolveShareToken(options?: Record<string, any>): string {
  if (options?.token) {
    return String(options.token)
  }

  let token = ''

  // #ifdef H5
  const query = (location.hash || '').split('?')[1] || ''
  token = new URLSearchParams(query).get('token') || ''
  // #endif

  return token
}

async function loadShare() {
  loading.value = true
  failed.value = false
  share.value = null
  openRevision++
  opening.value = false
  openError.value = ''
  try {
    const response = await shareApi.getPublic(token.value).send() as ApiEnvelope<PublicShareResult>
    share.value = response.data
  }
  catch {
    failed.value = true
  }
  finally {
    loading.value = false
  }
}

onLoad((options) => {
  token.value = resolveShareToken(options)
  loadShare()
})

function messageHtml(message: ShareMessageSnapshot) {
  return message.role === 'USER' ? '' : renderMarkdown(message.content)
}

const { info: toastInfo } = useGlobalToast()

/** 分享是只读快照，没有原页详情接口；点图时明确说一声，避免客户以为点击失效 */
function handleOpenSource() {
  toastInfo('分享页为只读，原图请在 App 内查看')
}
</script>

<template>
  <view class="app-page share-page">
    <wd-navbar
      :title="share?.title || '分享'"
      left-arrow
      safe-area-inset-top
      custom-class="share-page__navbar"
      @click-left="goBack"
    />

    <view class="share-page__body">
      <view v-if="loading" class="share-page__state">
        <wd-loading size="44rpx" color="var(--app-action-primary)" />
      </view>

      <view v-else-if="failed" class="share-page__state">
        <wd-icon name="warning" size="88rpx" color="var(--app-text-disabled)" />
        <text class="share-page__state-text">
          分享链接不存在或已失效
        </text>
      </view>

      <template v-else-if="share">
        <view class="share-page__banner">
          <text class="share-page__banner-title">
            {{ share.title }}
          </text>
          <text class="share-page__banner-meta">
            {{ isFileShare ? (fileName || '报告文件') : `${shareMessages.length} 条对话消息` }}
          </text>
        </view>

        <view v-if="isFileShare" class="share-page__file">
          <text class="share-page__file-name">
            {{ fileName || '报告文件' }}
          </text>
          <text class="share-page__state-text">
            下载后可用设备阅读器打开
          </text>
          <wd-button type="primary" block :loading="opening" :disabled="opening" custom-class="mt-4!" @click="openFile">
            下载并打开
          </wd-button>
          <text v-if="openError" class="share-page__error">
            {{ openError }}
          </text>
        </view>

        <view v-else-if="shareMessages.length" class="share-page__messages space-y-5">
          <view
            v-for="message in shareMessages"
            :key="message.id"
            class="flex gap-2.5"
            :class="message.role === 'USER' ? 'justify-end' : 'items-start'"
          >
            <view v-if="message.role !== 'USER'" class="share-avatar flex shrink-0 items-center justify-center rounded-full">
              <image class="share-avatar__logo" src="/static/my-icons/logo.svg" mode="aspectFit" />
            </view>

            <view
              v-if="message.role === 'USER'"
              class="share-message__user inline-block max-w-[82%] rounded-3 px-3.5 py-3 text-3.5 leading-5"
            >
              <text class="whitespace-pre-wrap break-words">
                {{ message.content }}
              </text>
            </view>

            <!-- 和对话里同一套卡片：产品卡 → 产品对比 → 材质对比 → 参考页表格；只存正文时这些块会全部消失 -->
            <view v-else class="share-message__assistant flex-1 px-3.5 py-3">
              <AiProductCard
                v-if="message.attachments?.products?.length && !message.attachments?.comparison"
                :products="message.attachments.products"
              />
              <AiComparisonCard
                v-if="message.attachments?.comparison"
                :comparison="message.attachments.comparison"
                :explanation="message.content"
              />
              <AiMaterialComparisonList
                v-if="message.attachments?.materialComparison"
                :comparison="message.attachments.materialComparison"
              />
              <AiReferenceAnswer
                v-if="message.attachments?.referencePages?.length"
                :answer="message.content"
                :pages="message.attachments.referencePages"
                @open="handleOpenSource"
                @open-table="handleOpenSource"
              />
              <AiKnowledgeCompare
                v-if="message.attachments?.referencePages?.length"
                :pages="message.attachments.referencePages"
              />
              <mp-html
                v-else-if="messageHtml(message)"
                selectable
                :content="messageHtml(message)"
                :tag-style="markdownTagStyle"
                scroll-table
                preview-img
                container-style="font-size: 28rpx; line-height: 1.7; overflow-wrap: break-word; word-break: break-word;"
              />
            </view>
          </view>
        </view>

        <view v-else class="share-page__state">
          <text class="share-page__state-text">
            暂不支持在此查看的分享内容
          </text>
        </view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.share-page {
  min-height: 100vh;
  background: var(--app-bg-canvas);
}

.share-page__navbar {
  background: var(--app-bg-surface);
}

.share-page__body {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding: 24rpx 32rpx 64rpx;
}

.share-page__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 24rpx;
  min-height: 480rpx;
}

.share-page__state-text {
  font-size: 28rpx;
  color: var(--app-text-tertiary);
}

.share-page__banner {
  padding: 32rpx;
  margin-bottom: 24rpx;
  border-radius: 28rpx;
  background: var(--app-bg-surface);
  border: 1px solid var(--app-border-default);
}

.share-page__banner-title {
  display: block;
  font-size: 34rpx;
  font-weight: 600;
  color: var(--app-text-primary);
  word-break: break-all;
}

.share-page__banner-meta {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.share-page__file {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  padding: 40rpx 32rpx;
  border-radius: 28rpx;
  background: var(--app-bg-surface);
  border: 1px solid var(--app-border-default);
}

.share-page__file-name {
  font-size: 30rpx;
  font-weight: 600;
  color: var(--app-text-primary);
  word-break: break-all;
}

.share-page__error {
  font-size: 24rpx;
  color: var(--app-danger);
}

.share-page__messages {
  padding-bottom: 24rpx;
}

.share-avatar {
  width: 56rpx;
  height: 56rpx;
  margin-top: 4rpx;
  background: var(--app-bg-elevated);
  border: 1px solid var(--app-border-default);
}

.share-avatar__logo {
  width: 38rpx;
  height: 38rpx;
}

/* 气泡配色与对话页保持一致：用户浅色底 + 深色字，助手用画布底色而不是白卡片 */
.share-message__user {
  color: var(--app-text-primary);
  background: var(--app-action-primary-soft);
  border-bottom-right-radius: 8rpx;
}

.share-message__assistant {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: var(--app-space-2);
  border-radius: var(--app-radius-sm);
  background: var(--app-bg-canvas);
}
</style>
