<script setup lang="ts">
import type { AiReferencePage, ReferenceHighlight } from '@/api/reference-page'
import type { AiFeedbackReaction, AiMessageFeedback, AiSourceRef, ApiEnvelope, DownloadUrlResult, MessageAttachment } from '@/api/types'
import type { LocalMessage } from '@/store/assistant'
import { fileApi } from '@/api/modules/files'
import AiAgentStatus from '@/components/ai/AiAgentStatus.vue'
import AiComparisonCard from '@/components/ai/AiComparisonCard.vue'
import AiMaterialComparisonList from '@/components/ai/AiMaterialComparisonList.vue'
import AiKnowledgeCompare from '@/components/ai/AiKnowledgeCompare.vue'
import AiProductCard from '@/components/ai/AiProductCard.vue'
import AiReferenceAnswer from '@/components/ai/AiReferenceAnswer.vue'
import AiSourceCard from '@/components/ai/AiSourceCard.vue'
import AiSystemChoice from '@/components/ai/AiSystemChoice.vue'
import { CHAT_IMAGE_ONLY_CONTENT, VISION_FAILURE_MESSAGE } from '@/constants/chatImage'
import MpHtml from '@/uni_modules/mp-html/components/mp-html/mp-html.vue'
import { useSelectionTaskStore } from '@/store/selectionTask'
import { isSourceInquiry, previousUserText, splitAnswerLayers } from '@/utils/aiAnswerUx'
import { markdownTagStyle, markdownToPlainText, renderMarkdown } from '@/utils/markdown'

const props = defineProps<{
  messages: LocalMessage[]
  isStreaming: boolean
  streamingMessageId: string | null
  progressMessage: string | null
  feedbacks?: Record<string, AiMessageFeedback[]>
  selectionMode?: boolean
  selectedIds?: string[]
}>()

/** 重新生成开关：等每条消息都带 selectionSnapshot 后再打开 */
const REGENERATE_ENABLED = false

const emit = defineEmits<{
  regenerate: [messageId: string]
  resend: [messageId: string]
  feedback: [messageId: string, reaction: 'LIKE' | 'DISLIKE' | null]
  share: []
  toggleSelect: [messageId: string]
  openSource: [source: AiSourceRef]
  openReference: [page: AiReferencePage, messageId: string, match?: ReferenceHighlight]
  openTable: [page: AiReferencePage, messageId: string, match: ReferenceHighlight | undefined, highlightEnabled: boolean]
  /** 客户点了系统选项卡：把总系统名当一句话发出去 */
  pickSystem: [label: string]
}>()

const { info: toastInfo } = useGlobalToast()
const selectionTask = useSelectionTaskStore()
/**
 * 推荐语的城市必须按「这条回答生成时的条件」来。
 * 以前读的是全局选型状态，切换会话时它可能还停在上一个项目，
 * 于是出现「系统说芜湖，推荐却写成另一个城市」。
 */
function recommendationLeadFor(message: LocalMessage) {
  const snapshot = message.selectionSnapshot
  const task = selectionTask.task
  // 没有快照的历史消息：只有「当前选型状态确实属于这条消息所在会话」时才敢用，否则宁可只说系统不说城市
  const sameConversation = Boolean(task && message.conversationId && task.conversationId === message.conversationId)
  const city = snapshot
    ? (snapshot.regionName ?? '')
    : (sameConversation && task!.regionResolution === 'RESOLVED' ? task!.regionName ?? '' : '')
  const hasSystem = snapshot
    ? (snapshot.systemNames?.length ?? 0) > 0
    : Boolean(sameConversation && task?.parts.some(part => part.systemScope.length > 0))
  if (city && hasSystem)
    return `按你前面提供的${city}和系统，有下面这些推荐。`
  if (city)
    return `按你前面提供的${city}，有下面这些推荐。`
  if (hasSystem)
    return '按你前面选定的系统，有下面这些推荐。'
  return ''
}

/**
 * 系统卡片选过一次就锁住。
 *
 * 以前只靠组件内部的 pickedKey：消息重新渲染（流式结束、切会话回来）时组件重建，
 * pickedKey 丢失，卡片又变成可点状态，客户能重复选、也能把已定的系统再点一次。
 * 这里按「任务里是否所有部位都已选系统」+「是否还有更新的助手消息」双重判断：
 * 客户明确说换系统时后端会清空 scope，卡片自然重新可点。
 */
const lastAssistantMessageId = computed(() => {
  for (let index = props.messages.length - 1; index >= 0; index -= 1) {
    const item = props.messages[index]!
    if (!isUser(item)) return item.id
  }
  return ''
})

/**
 * 只认「和当前消息同一会话」的选型任务。
 *
 * 切换或新建会话时，store 里的旧任务要等 align 的网络请求回来才被换掉；
 * 这几秒里卡片会按上一个会话的系统去回显、并且因为那边已经选完而整组锁死——
 * 客户看到的就是「刚问我要选哪个系统，却已经勾了一个、还点不动」。
 */
const currentConversationId = computed(() => {
  const first = props.messages[0]
  return first?.conversationId ?? ''
})

const activeTask = computed(() => {
  const task = selectionTask.task
  if (!task) return null
  const conversationId = currentConversationId.value
  if (conversationId && task.conversationId !== conversationId) return null
  return task
})


/**
 * 表格顺序按「客户勾选系统的顺序 + 构造编号」重排。
 *
 * 后端块顺序受页面绑定影响，实际会跳成「复合Ⅱ → 薄抹灰Ⅰ → 薄抹灰Ⅱ → 复合Ⅰ」。
 * 构造编号本身是可靠的（A1/A2 薄抹灰、A4/A5 超低能耗、C 装饰板、D 外模板…），
 * 所以前端按编号归族、族再对到 systemScopeNames 里的位置来排。
 */
function referencePageFamily(code: string): string {
  const value = String(code || "").replace(/^外墙/, "").trim()
  if (/^A[1-3]-/.test(value)) return "薄抹灰"
  if (/^A[4-6]-/.test(value)) return "超低能耗薄抹灰"
  if (/^C/.test(value)) return "装饰板"
  if (/^D/.test(value)) return "外模板"
  if (/^E/.test(value)) return "CB"
  if (/^F/.test(value)) return "预制"
  if (/^G/.test(value)) return "加气"
  if (/^屋面/.test(value)) return "屋面"
  return ""
}

function referencePageCode(page: AiReferencePage): string {
  const fromMatch = page.matches?.find(item => item.summary?.constructionCode)?.summary?.constructionCode
  if (fromMatch) return String(fromMatch)
  const first = (page.renderModel?.constructions ?? [])[0] as { constructionCode?: string, code?: string } | undefined
  return String(first?.constructionCode ?? first?.code ?? "")
}

function orderReferencePages(pages: AiReferencePage[]): AiReferencePage[] {
  if (pages.length <= 1) return pages
  const scopeNames = (activeTask.value?.parts ?? []).flatMap(part => part.systemScopeNames ?? [])
  if (!scopeNames.length) return pages
  const rankOf = (page: AiReferencePage) => {
    const family = referencePageFamily(referencePageCode(page))
    if (!family) return scopeNames.length
    const index = scopeNames.findIndex(name => name.includes(family))
    return index < 0 ? scopeNames.length : index
  }
  return pages
    .map((page, index) => ({ page, index, rank: rankOf(page), code: referencePageCode(page) }))
    .sort((left, right) => left.rank - right.rank || left.code.localeCompare(right.code) || left.index - right.index)
    .map(item => item.page)
}

const referencePagesFor = (message: LocalMessage): AiReferencePage[] => orderReferencePages(message.referencePages ?? [])



/** 任务里已定的系统名，用来在历史卡片上回显勾选 */
const chosenSystemNames = computed(() => (activeTask.value?.parts ?? [])
  .flatMap(part => part.systemScopeNames ?? []))

function systemChoiceLocked(message: LocalMessage) {
  const task = activeTask.value
  const everyPartChosen = Boolean(task && task.parts.length
    && task.parts.every(part => (part.systemScope?.length ?? 0) > 0))
  return everyPartChosen || (Boolean(lastAssistantMessageId.value) && message.id !== lastAssistantMessageId.value)
}

/** AI 消息渲染缓存：messageId → html（流式消息除外，完成态只解析一次） */
const htmlCache = reactive<Record<string, string>>({})
/** 流式消息的节流渲染结果 */
const streamingHtml = ref('')
const streamingReferenceText = ref('')
let streamingTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 同一毫秒内用户消息和助手回复的时间戳完全相同，后端按 createdAt 排序时顺序不确定，
 * 会出现「回复排在自己对应的问题前面」。这里补一个稳定次序：时刻相同则用户在前。
 */
const visibleMessages = computed(() => props.messages
  .filter(item => item.role !== 'SYSTEM')
  .slice()
  .sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime()
    const timeB = new Date(b.createdAt).getTime()
    if (timeA !== timeB) return timeA - timeB
    if (a.role === b.role) return 0
    return a.role === 'USER' ? -1 : 1
  }))
const expandedDetails = reactive<Record<string, boolean>>({})

const streamingContent = computed(() => {
  if (!props.isStreaming) {
    return ''
  }
  const message = visibleMessages.value.find(item => item.id === props.streamingMessageId)
  return message?.content ?? ''
})

watch(
  () => props.isStreaming,
  (streaming) => {
    if (streamingTimer) {
      clearTimeout(streamingTimer)
      streamingTimer = null
    }
    streamingHtml.value = ''
    streamingReferenceText.value = ''
    if (streaming && streamingContent.value) {
      streamingReferenceText.value = streamingContent.value
      streamingHtml.value = renderMarkdown(streamingContent.value)
    }
  },
)

// 流式期间节流渲染，避免每个 delta 都触发 mp-html 全量解析
watch(streamingContent, (content) => {
  if (streamingTimer) {
    clearTimeout(streamingTimer)
    streamingTimer = null
  }
  if (!content) {
    streamingHtml.value = ''
    streamingReferenceText.value = ''
    return
  }
  streamingTimer = setTimeout(() => {
    streamingReferenceText.value = content
    streamingHtml.value = renderMarkdown(content)
  }, 150)
})

onUnmounted(() => {
  if (streamingTimer) {
    clearTimeout(streamingTimer)
  }
})

function getHtml(message: LocalMessage, part?: 'summary' | 'details') {
  if (props.isStreaming && message.id === props.streamingMessageId) {
    return streamingHtml.value
  }
  const layers = messageLayers(message)
  const source = part === 'details' ? layers.details : (part === 'summary' ? layers.summary : message.content)
  const cacheKey = `${message.id}:${part || 'full'}:${(source || '').length}`
  if (!htmlCache[cacheKey]) {
    htmlCache[cacheKey] = renderMarkdown(source)
  }
  return htmlCache[cacheKey]
}

function messageLayers(message: LocalMessage) {
  if (props.isStreaming && message.id === props.streamingMessageId) {
    return { summary: message.content, details: '', collapsible: false }
  }
  // 客户不需要折叠：长回答直接整段显示，不再出现「查看详细说明」
  return splitAnswerLayers(message.content || '', { forceExpand: true })
}

function expandDetails(messageId: string) {
  expandedDetails[messageId] = true
}

function hasStructuredContent(message: LocalMessage) {
  return Boolean(message.comparison || message.materialComparison || message.products?.length || message.referencePages?.length)
}

/** 思考中且尚无正文时不渲染空气泡，只保留下方「正在思考」 */
function hasAnswerBubble(message: LocalMessage) {
  if (hasStructuredContent(message)) {
    return true
  }
  if (props.isStreaming && message.id === props.streamingMessageId) {
    return Boolean(streamingHtml.value.trim())
  }
  return Boolean(message.content?.trim())
}

function currentReaction(messageId: string): AiFeedbackReaction | null {
  return props.feedbacks?.[messageId]?.[0]?.reaction ?? null
}

function handleFeedback(messageId: string, reaction: 'LIKE' | 'DISLIKE' | null) {
  emit('feedback', messageId, currentReaction(messageId) === reaction ? null : reaction)
}

function copyMessage(message: LocalMessage) {
  uni.setClipboardData({
    data: markdownToPlainText(message.content),
    // success: () => toastInfo('已复制'),
  })
}

function isUser(message: LocalMessage) {
  return message.role === 'USER'
}

function isShareable(message: LocalMessage) {
  return message.status === 'COMPLETED' && (message.role === 'USER' || message.role === 'ASSISTANT')
}

function isSelected(messageId: string) {
  return props.selectedIds?.includes(messageId) ?? false
}

function handleToggleSelect(message: LocalMessage) {
  if (!isShareable(message)) {
    return
  }
  emit('toggleSelect', message.id)
}

function messageAttachments(message: LocalMessage) {
  return message.attachments?.filter(item => item.attachmentType === 'IMAGE' || item.file?.mimeType?.startsWith('image/')) || []
}

function userText(message: LocalMessage) {
  const content = message.content?.trim() || ''
  if (content === CHAT_IMAGE_ONLY_CONTENT && messageAttachments(message).length) {
    return ''
  }
  return message.content
}

function attachmentPreview(item: MessageAttachment) {
  return item.previewUrl || ''
}

async function previewAttachments(message: LocalMessage, current: MessageAttachment) {
  const images = messageAttachments(message)
  await Promise.all(images.filter(item => item.fileId && !item.previewUrl).map(async (item) => {
    try {
      const response = await fileApi.getDownloadUrl(item.fileId).send() as ApiEnvelope<DownloadUrlResult>
      if (response.data?.url) {
        item.previewUrl = response.data.url
      }
    }
    catch {
      // 单张预览失败不阻断其余图片
    }
  }))
  const urls = images.map(item => item.previewUrl).filter((url): url is string => Boolean(url))
  if (!urls.length) {
    toastInfo('图片暂无法预览')
    return
  }
  uni.previewImage({
    urls,
    current: current.previewUrl || urls[0],
  })
}

function isVisionFailure(message: LocalMessage) {
  if (message.status !== 'FAILED') {
    return false
  }
  const text = message.errorMessage || ''
  return text.includes('图片识别') || text.includes('视觉') || text === VISION_FAILURE_MESSAGE
}

function failureText(message: LocalMessage) {
  if (isVisionFailure(message)) {
    return VISION_FAILURE_MESSAGE
  }
  return message.errorMessage || '生成失败'
}

function messageSources(message: LocalMessage) {
  if (!message.comparison) {
    return message.sources || []
  }
  const extra = message.comparison.sources
    .filter(item => !item.source)
    .map(item => ({ title: item.label, sectionTitle: item.typeLabel }))
  const fromComparison = message.comparison.sources
    .map(item => item.source)
    .filter((item): item is AiSourceRef => Boolean(item))
  return [...(message.sources || []), ...fromComparison, ...extra]
}

function expandSources(message: LocalMessage) {
  const index = visibleMessages.value.findIndex(item => item.id === message.id)
  return isSourceInquiry(previousUserText(visibleMessages.value, index))
}

function openMessageSource(message: LocalMessage, source: AiSourceRef) {
  const page = message.referencePages?.find(item => item.page.pageId === source.pageId && (!source.documentId || item.page.documentId === source.documentId))
  if (page) {
    emit('openReference', page, message.id)
  }
  else {
    emit('openSource', source)
  }
}
</script>

<template>
  <view class="pb-5 pt-4 space-y-5">
    <view
      v-for="message in visibleMessages"
      :key="message.id"
      class="flex gap-2.5"
      :class="isUser(message) ? 'items-center justify-end' : 'items-start'"
    >
      <view
        v-if="selectionMode"
        class="ai-select flex shrink-0 items-center justify-center"
        :class="[
          isSelected(message.id) ? 'ai-select--checked' : '',
          isShareable(message) ? '' : 'ai-select--disabled',
        ]"
        @click="handleToggleSelect(message)"
      >
        <wd-icon v-if="isSelected(message.id)" name="check" size="28rpx" color="var(--app-text-inverse)" />
      </view>

      <view
        class="min-w-0"
        :class="isUser(message) ? 'max-w-[82%]' : 'ai-message__assistant flex-1'"
      >
        <!-- 用户消息：图片缩略图 + 文字 -->
        <view
          v-if="isUser(message)"
          class="ai-message__user inline-block max-w-full rounded-3 px-3.5 py-3 text-3.5 leading-5"
        >
          <view v-if="messageAttachments(message).length" class="ai-message__thumbs">
            <image
              v-for="item in messageAttachments(message)"
              :key="item.fileId || item.id"
              class="ai-message__thumb"
              :src="attachmentPreview(item)"
              mode="aspectFill"
              @click.stop="previewAttachments(message, item)"
            />
          </view>
          <text v-if="userText(message)" class="whitespace-pre-wrap break-words" :class="messageAttachments(message).length ? 'mt-2 block' : ''" :user-select="true">
            {{ userText(message) }}
          </text>
        </view>

        <template v-else>
          <AiAgentStatus
            v-if="message.processingSteps?.length || message.id === streamingMessageId && isStreaming"
            :current-message="message.id === streamingMessageId && isStreaming ? progressMessage : null"
            :steps="message.processingSteps"
            :active="message.id === streamingMessageId && isStreaming && message.processingFinishedAt == null"
            :started-at="message.processingStartedAt"
            :finished-at="message.processingFinishedAt"
            :status="message.status"
            :class="hasAnswerBubble(message) ? 'mb-3' : ''"
          />
          <!-- AI 消息：思考中无正文时保留过程区，不渲染空的回答气泡。 -->
          <view
            v-if="hasAnswerBubble(message)"
            class="ai-message__answer"
          >
            <AiProductCard
              v-if="message.products?.length && !message.comparison"
              :products="message.products"
            />
            <AiComparisonCard
              v-if="message.comparison"
              :comparison="message.comparison"
              :explanation="message.content"
            />
            <!-- 客户选了几套体系就出几张表：每套的基准热阻不同，材料厚度不能共用一列 -->
            <AiMaterialComparisonList
              v-if="message.materialComparison"
              :comparison="message.materialComparison"
            />
            <AiReferenceAnswer
              v-if="message.referencePages?.length"
              :answer="isStreaming && message.id === streamingMessageId ? streamingReferenceText : message.content"
              :lead="recommendationLeadFor(message)"
              :pages="referencePagesFor(message)"
              @open="(page, match) => emit('openReference', page, message.id, match)"
              @open-table="(page, match, enabled) => emit('openTable', page, message.id, match, enabled)"
            />
            <AiKnowledgeCompare v-if="message.referencePages?.length" :pages="referencePagesFor(message)" />
            <template v-else-if="getHtml(message, 'summary')">
              <mp-html
                :content="getHtml(message, 'summary')"
                :tag-style="markdownTagStyle"
                scroll-table
                preview-img
                selectable
                container-style="font-size: 28rpx; line-height: 1.7; overflow-wrap: break-word; word-break: break-word;"
              />
              <view
                v-if="messageLayers(message).collapsible && !expandedDetails[message.id]"
                class="app-primary-text mt-1.5 text-2.5"
                @click="expandDetails(message.id)"
              >
                查看详细说明
              </view>
              <mp-html
                v-else-if="expandedDetails[message.id] && getHtml(message, 'details')"
                class="mt-2"
                :content="getHtml(message, 'details')"
                :tag-style="markdownTagStyle"
                scroll-table
                preview-img
                selectable
                container-style="font-size: 28rpx; line-height: 1.7; overflow-wrap: break-word; word-break: break-word;"
              />
            </template>
            <!-- 停在「选系统」的这一轮：直接给单选卡，客户不用照着菜单打字 -->
            <AiSystemChoice
              v-if="message.systemChoices?.length"
              class="mt-2"
              :disabled="isStreaming"
              :locked="systemChoiceLocked(message)"
              :selected-names="chosenSystemNames"
              :options="message.systemChoices"
              @select="(label) => emit('pickSystem', label)"
            />
          </view>
        </template>

        <!-- AI 回答的辅助信息区 -->
        <template v-if="!isUser(message)">
          <view v-if="message.status === 'STOPPED'" class="app-tertiary mt-1.5 text-2.5">
            已停止生成
          </view>

          <view
            v-if="message.status === 'FAILED'"
            class="app-danger-text mt-1.5 flex items-center gap-1 text-2.5"
            @click="isVisionFailure(message) ? emit('resend', message.id) : emit('regenerate', message.id)"
          >
            <wd-icon name="warning" size="26rpx" />
            <text>
              {{ failureText(message) }}{{ isVisionFailure(message) ? ' 点击重新发送' : '，点击重试' }}
            </text>
          </view>

          <AiSourceCard
            v-if="message.status === 'COMPLETED' && messageSources(message).length"
            :sources="messageSources(message)"
            :default-expanded="expandSources(message)"
            @open="openMessageSource(message, $event)"
          />

          <!-- 操作行：重新生成 / 复制 / 点赞 / 点踩 / 分享 -->
          <view
            v-if="!selectionMode && (message.status === 'COMPLETED' || message.status === 'STOPPED')"
            class="app-muted mt-1 flex items-center"
          >
            <!-- 重新生成暂时关闭：历史消息没有当轮条件快照，回退不可靠，先不对外提供 -->
            <view v-if="REGENERATE_ENABLED" class="ai-action" @click="emit('regenerate', message.id)">
              <wd-icon name="refresh" size="32rpx" />
            </view>
            <view class="ai-action" @click="copyMessage(message)">
              <wd-icon name="copy" size="32rpx" />
            </view>
            <view
              class="ai-action"
              :class="currentReaction(message.id) === 'LIKE' ? 'app-primary-text' : ''"
              @click="handleFeedback(message.id, 'LIKE')"
            >
              <wd-icon
                :name="currentReaction(message.id) === 'LIKE' ? 'thumb-up-fill' : 'thumb-up'"
                size="32rpx"
              />
            </view>
            <view
              class="ai-action"
              :class="currentReaction(message.id) === 'DISLIKE' ? 'app-danger-text' : ''"
              @click="handleFeedback(message.id, 'DISLIKE')"
            >
              <wd-icon
                :name="currentReaction(message.id) === 'DISLIKE' ? 'thumb-down-fill' : 'thumb-down'"
                size="32rpx"
              />
            </view>
            <view class="ai-action" aria-label="分享" @click="emit('share')">
              <text class="i-my-icons-share text-4" />
            </view>
          </view>
        </template>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ai-message__assistant {
  max-width: 100%;
}

.ai-message__user {
  color: var(--app-text-primary);
  background: var(--app-action-primary-soft);
  border-bottom-right-radius: 8rpx;
}

.ai-message__thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.ai-message__thumb {
  width: 144rpx;
  height: 144rpx;
  border-radius: 12rpx;
  background: rgb(255 255 255 / 18%);
}

.ai-message__answer {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: var(--app-space-2);
  border-radius: var(--app-radius-sm);
  color: var(--app-text-secondary);
  background: var(--app-bg-canvas);
}

.ai-action {
  display: flex;
  align-items: center;
  padding: 12rpx 20rpx 4rpx 0;
  color: var(--app-text-tertiary);
  cursor: pointer;
}

.ai-select {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  border: 2rpx solid var(--app-border-default);
  background: var(--app-bg-surface);
  transition: border-color var(--app-transition-fast) ease, background var(--app-transition-fast) ease,
    opacity var(--app-transition-fast) ease, transform var(--app-transition-fast) ease;
}

.ai-select--checked {
  border-color: var(--app-action-primary);
  background: var(--app-action-primary);
}

.ai-select--disabled {
  opacity: 0.4;
}

.ai-streaming-dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: var(--app-ai);
  animation: ai-streaming-pulse 1.1s ease-in-out infinite;
}

@keyframes ai-streaming-pulse {
  0%, 100% {
    opacity: 0.25;
    transform: scale(0.8);
  }
  50% {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
