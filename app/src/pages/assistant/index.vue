<script setup lang="ts">
import type { AiReferencePage, ReferenceHighlight } from '@/api/reference-page'
import type { SolutionAction, SolutionCandidate } from '@/api/solution-types'
import type { AiSourceRef, ApiEnvelope, CreateShareResult, ProjectRecord } from '@/api/types'
import type { SessionReport } from '@/utils/aiAgentUi'
import { projectApi } from '@/api/modules/projects'
import { reportApi } from '@/api/modules/reports'
import AiComparisonSelection from '@/components/ai/AiComparisonSelection.vue'
import AiComposer from '@/components/ai/AiComposer.vue'
import AiComposerDock from '@/components/ai/AiComposerDock.vue'
import AiFeedbackPanel from '@/components/ai/AiFeedbackPanel.vue'
import AiMessageList from '@/components/ai/AiMessageList.vue'
import AiNeedInputCard from '@/components/ai/AiNeedInputCard.vue'
import AiQuickPromptRail from '@/components/ai/AiQuickPromptRail.vue'
import AiReportTaskCard from '@/components/ai/AiReportTaskCard.vue'
import AiReportTitleDialog from '@/components/ai/AiReportTitleDialog.vue'
import AiSelectionCard from '@/components/ai/AiSelectionCard.vue'
import AiSharePanel from '@/components/ai/AiSharePanel.vue'
import AiShareSelectBar from '@/components/ai/AiShareSelectBar.vue'
import AiSolutionWorkspace from '@/components/ai/AiSolutionWorkspace.vue'
import AiQueryCandidates from '@/components/ai/AiQueryCandidates.vue'
import AiWelcomeHero from '@/components/ai/AiWelcomeHero.vue'
import { useChatImageUpload } from '@/composables/useChatImageUpload'
import { useKeyboardInset } from '@/composables/useKeyboardVisibility'
import { useQuickPrompts } from '@/composables/useQuickPrompts'
import { QUICK_PROMPT_POSITION } from '@/constants/aiQuickPrompt'
import { CHAT_IMAGE_ONLY_CONTENT } from '@/constants/chatImage'
import { useAssistantStore } from '@/store/assistant'
import { useReportTypeStore } from '@/store/reportTypes'
import { useSelectionTaskStore } from '@/store/selectionTask'
import { getPlatformInfo, isWechatMiniProgram } from '@/services/platform'
import { openReportPdf } from '@/services/reports/openReportPdf'
import { isProductSelection, isVisibleSelection } from '@/utils/aiAgentUi'
import { solutionSourceQuery } from '@/utils/aiSolution'
import { knowledgeSourceLocation, resolveAiSourceLocator } from '@/utils/aiSource'
import { fromParsedWaiting } from '@/utils/aiUserSelection'
import { referenceTableLocation } from '@/utils/referenceTable'

definePage({
  name: 'assistant',
  layout: 'tabbar',
  style: {
    'navigationStyle': 'custom',
    'disableScroll': true,
    'app-plus': {
      softinputMode: 'adjustResize',
    },
  },
})

const router = useRouter()
const { requireLogin } = useAuthGate()
const { error: showError } = useGlobalToast()
const globalDialog = useGlobalDialog()
const assistantStore = useAssistantStore()
const selectionTaskStore = useSelectionTaskStore()
const reportTypeStore = useReportTypeStore()
const { items: quickPrompts, loading: quickPromptsLoading, load: loadQuickPrompts } = useQuickPrompts()
const { drafts: pendingImages, uploading: uploadingImages, pick: pickChatImage, remove: removeChatImage, clear: clearChatImages, uploadAll } = useChatImageUpload()

const isComposerActive = ref(false)
const keyboardHeight = useKeyboardInset()
const isMpWeixin = isWechatMiniProgram()
const input = ref('')
let projectNameRevision = 0

const activeProjectId = computed(() => assistantStore.projectId ?? undefined)
const activeProjectName = computed(() => assistantStore.pendingProjectName || undefined)
const messages = computed(() => assistantStore.messages)
const navbarTitle = computed(() => assistantStore.conversation?.title?.trim() || '筑小格 AI')
const streaming = computed(() => assistantStore.isStreaming || assistantStore.reconnecting)
const loadingConversation = computed(() => assistantStore.loadState === 'loading')
const failedConversationId = ref<string>()
const composerDisabled = computed(() => loadingConversation.value || Boolean(failedConversationId.value) || assistantStore.sendLock)
const showQuickPrompts = computed(() => !loadingConversation.value && !messages.value.length)
const followLatest = ref(true)
const messageScrollTarget = ref('')
let lastMessageScrollTop = 0
const pageInstance = getCurrentInstance()
/** 内容超出列表才允许滚动。短对话若可滚动，键盘弹起后系统会把消息往下带。 */
const listScrollable = ref(true)
const messagesViewportHeight = ref(0)
const messagesContentHeight = ref(0)

/**
 * 输入条在正常布局流里。小程序上键盘弹起时 webview 不会自己缩，给消息区容器补一个
 * padding-bottom，把整条输入区连同消息列表一起顶到键盘上方，不用固定定位也不用量高度。
 * tabbar 布局在页面底部固定预留了 50px + 安全区，键盘弹起后这段空隙被键盘盖住、等于白留，
 * 所以抬高量要先把它扣掉，否则输入条和键盘之间会多出一条空白。
 */
const keyboardLift = computed(() => {
  if (!isMpWeixin || keyboardHeight.value <= 0)
    return 0
  return Math.max(0, keyboardHeight.value - (50 + getPlatformInfo().safeAreaBottom))
})

const bodyStyle = computed<Record<string, string>>(() => {
  if (keyboardLift.value <= 0)
    return {}
  return { paddingBottom: `${keyboardLift.value}px` }
})

/** 「回到底部」是绝对定位在消息区外层的，键盘弹起时要跟着一起上移 */
const toBottomButtonStyle = computed<Record<string, string>>(() => {
  if (keyboardLift.value <= 0)
    return {}
  return { bottom: `calc(248rpx + ${keyboardLift.value}px)` }
})

function measureMessagesOverflow() {
  if (keyboardHeight.value > 0 || isComposerActive.value)
    return
  const query = uni.createSelectorQuery().in(pageInstance?.proxy)
  query.select('.assistant-page__messages').boundingClientRect()
  query.select('.assistant-page__messages-inner').boundingClientRect()
  query.exec((result) => {
    if (keyboardHeight.value > 0 || isComposerActive.value)
      return
    const rects = Array.isArray(result) ? result : []
    const viewport = rects[0]
    const content = rects[1]
    if (!viewport || !content || Array.isArray(viewport) || Array.isArray(content))
      return
    if (viewport.height <= 0 || content.height <= 0)
      return
    const next = content.height > viewport.height + 2
    if (next !== listScrollable.value)
      listScrollable.value = next
    if (viewport.height !== messagesViewportHeight.value)
      messagesViewportHeight.value = viewport.height
    if (content.height !== messagesContentHeight.value)
      messagesContentHeight.value = content.height
  })
}

onReady(() => {
  nextTick(measureMessagesOverflow)
})

/** 分享选择模式 */
/** 报告名称确认弹窗 */
const reportTitleVisible = ref(false)
const reportTitleSuggestion = ref('')
const reportTitleLoading = ref(false)
const reportTitleSubmitting = ref(false)

const isSelecting = ref(false)
const selectedIds = ref<string[]>([])
const sharePanelVisible = ref(false)
const shareToken = ref('')
const shareTitle = ref('')

/** 点踩反馈弹窗 */
const feedbackPanelVisible = ref(false)
const pendingFeedbackMessageId = ref<string>()

const shareableMessages = computed(() =>
  messages.value.filter(
    message => message.status === 'COMPLETED' && (message.role === 'USER' || message.role === 'ASSISTANT'),
  ),
)
const shareableCount = computed(() => shareableMessages.value.length)
const allSelected = computed(
  () => shareableCount.value > 0 && selectedIds.value.length === shareableCount.value,
)
const shareDefaultTitle = computed(() => assistantStore.conversation?.title?.trim() || '筑小格 AI 对话分享')

const latestMessageFingerprint = computed(() => {
  const latest = messages.value[messages.value.length - 1]
  return latest
    ? `${latest.id}:${latest.content.length}:${latest.status}:${assistantStore.progressMessage}:${assistantStore.pendingUserInput?.runId || ''}:${assistantStore.sessionReport?.id || ''}:${assistantStore.sessionReport?.status || ''}:${assistantStore.selectionSelectedIds.join(',')}`
    : `${assistantStore.pendingUserInput?.runId || ''}:${assistantStore.selectionSelectedIds.join(',')}`
})

function openConversationHistory() {
  if (requireLogin()) {
    router.push({
      name: 'conversation-history',
      params: activeProjectId.value ? { projectId: activeProjectId.value } : {},
    })
  }
}

function openProjectMemory() {
  if (!requireLogin() || !activeProjectId.value) {
    return
  }
  router.push({
    name: 'project-memory',
    params: { projectId: activeProjectId.value },
  })
}

async function handleResume(content: string) {
  if (!requireLogin()) {
    return
  }
  try {
    const accepted = await assistantStore.resumeAgent(content)
    if (accepted) {
      followLatest.value = true
      void scrollToLatest(true)
    }
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '继续任务失败，请重试')
  }
}

function toggleSelectionOption(optionId: string) {
  assistantStore.toggleSelection(optionId)
}

async function confirmSelection() {
  if (!requireLogin()) {
    return
  }
  try {
    const accepted = await assistantStore.confirmSelection()
    if (accepted) {
      followLatest.value = true
      void scrollToLatest(true)
    }
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '确认失败，请重试')
  }
}

const visibleSelection = computed(() => isVisibleSelection(assistantStore.pendingUserInput) ? assistantStore.pendingUserInput : null)
const productSelection = computed(() => isProductSelection(visibleSelection.value) ? visibleSelection.value : null)
const genericSelection = computed(() => visibleSelection.value && !isProductSelection(visibleSelection.value) ? visibleSelection.value : null)
const conflictInput = computed(() => assistantStore.pendingUserInput?.mode === 'conflict' ? assistantStore.pendingUserInput : null)
const selectionRequest = computed(() => visibleSelection.value ? fromParsedWaiting(visibleSelection.value) : null)
const composerPlaceholder = computed(() => {
  switch (assistantStore.solutionState?.stage) {
    case 'CANDIDATE_SELECTION': return '也可以直接说“第一个和第三个留下”'
    case 'REFINING': return '可以继续说“再薄一点”或“K再低一点”'
    case 'READY_TO_CONFIRM': return '可以继续调整，或确认最终方案'
    default: return assistantStore.waitingForUser ? '也可以直接输入，例如「就用第一个和第三个」' : '输入你的问题...'
  }
})

async function handleSolutionAction(action: SolutionAction, ids: string[]) {
  if (requireLogin())
    await assistantStore.performSolutionAction(action, ids)
}

/**
 * 生成报告前先把名称摆出来：默认值由后端按规则算（项目/城市 + 部位 + 体系），
 * 客户想改就在弹窗里改，确认后再真正建报告。
 */
async function generateSolutionReport() {
  if (!requireLogin()) {
    return
  }
  const conversationId = assistantStore.conversation?.id
  if (!conversationId) {
    return
  }
  reportTitleSuggestion.value = ''
  reportTitleVisible.value = true
  reportTitleLoading.value = true
  try {
    const response = await reportApi.suggestSolutionTitle(conversationId).send() as ApiEnvelope<{ title: string }>
    reportTitleSuggestion.value = response.data?.title || ''
  }
  catch {
    // 算不出来就让客户自己填，不影响生成
  }
  finally {
    reportTitleLoading.value = false
  }
}

async function confirmReportTitle(title: string) {
  if (!requireLogin()) {
    return
  }
  reportTitleSubmitting.value = true
  try {
    const created = await assistantStore.createConfirmedReport(title)
    if (created) {
      reportTitleVisible.value = false
    }
  }
  finally {
    reportTitleSubmitting.value = false
  }
}

async function refreshSolution() {
  if (!requireLogin())
    return
  try {
    await assistantStore.refreshSolutionState()
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '方案刷新失败，请重试')
  }
}

function openSolutionSource(candidate: SolutionCandidate) {
  if (requireLogin() && candidate.sourcePageId)
    router.push(knowledgeSourceLocation(solutionSourceQuery(candidate)))
}

/** 打开中的报告 ID：连点两下不要重复签发地址 */
const openingReportId = ref<string | null>(null)

/**
 * 点「查看报告」直接打开 PDF，不再跳报告详情页。
 * 详情页在小程序上也只是一个「打开 PDF」按钮，多跳一次没有信息增量。
 */
async function openGeneratedReport(report: SessionReport) {
  if (!requireLogin() || !report.id || openingReportId.value) {
    return
  }
  openingReportId.value = report.id
  try {
    await openReportPdf(report.id)
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '打开报告失败，请重试')
  }
  finally {
    openingReportId.value = null
  }
}

async function retryGeneratedReport() {
  if (!requireLogin()) {
    return
  }
  const accepted = await assistantStore.retrySessionReport()
  if (!accepted && assistantStore.error) {
    showError(assistantStore.error)
  }
}

async function scrollToLatest(force = false) {
  if (!force && (isComposerActive.value || keyboardHeight.value > 0))
    return
  if (!force && !followLatest.value)
    return
  followLatest.value = true
  await nextTick()
  messageScrollTarget.value = ''
  await nextTick()
  messageScrollTarget.value = 'assistant-message-end'
}

function handleMessageScroll(event: { detail: { scrollTop: number } }) {
  const nextScrollTop = event.detail.scrollTop
  if (isComposerActive.value || keyboardHeight.value > 0) {
    lastMessageScrollTop = nextScrollTop
    return
  }
  if (nextScrollTop + 12 < lastMessageScrollTop) {
    followLatest.value = false
  }
  lastMessageScrollTop = nextScrollTop
}

function handleMessageScrollToLower() {
  followLatest.value = true
}

function useSuggestion(content: string) {
  if (!assistantStore.canSend) {
    return
  }
  input.value = content
  isComposerActive.value = true
  void sendMessage()
}

function openKnowledgeSource(source: AiSourceRef) {
  if (!requireLogin()) {
    return
  }
  const locator = resolveAiSourceLocator(source)
  if (!locator && !source.originalFileId) {
    showError('当前来源暂不支持查看原文')
    return
  }
  router.push(knowledgeSourceLocation({
    documentId: locator?.documentId,
    sectionId: locator?.sectionId,
    pageId: locator?.pageId,
    blockId: locator?.blockId,
    chunkId: locator?.chunkId,
    originalFileId: source.originalFileId,
    physicalPageNumber: source.physicalPageNumber,
    title: source.title,
    pageLabel: source.pageLabel,
  }))
}

function openReferencePage(page: AiReferencePage, messageId: string, match?: ReferenceHighlight) {
  if (!requireLogin()) {
    return
  }
  router.push(knowledgeSourceLocation({
    documentId: page.page.documentId,
    pageId: page.page.pageId,
    title: page.page.documentTitle,
    pageLabel: page.page.pageLabel,
    referenceMessageId: messageId,
    view: 'image',
    constructionId: match?.constructionId,
    optionId: match?.optionId,
  }))
}

function openReferenceTable(page: AiReferencePage, messageId: string | undefined, match?: ReferenceHighlight, highlightEnabled = true) {
  if (!requireLogin())
    return
  const origin = messageId
    ? { referenceMessageId: messageId }
    : { referenceSnapshotId: assistantStore.solutionSnapshot?.id }
  router.push(referenceTableLocation(page, origin, match, highlightEnabled)).catch(() => showError('打开表格失败，请重试'))
}

watch(latestMessageFingerprint, () => {
  void scrollToLatest()
  nextTick(measureMessagesOverflow)
})

watch(isComposerActive, (active) => {
  if (!active)
    nextTick(measureMessagesOverflow)
})

function dismissKeyboard() {
  if (!isComposerActive.value && keyboardHeight.value <= 0)
    return
  uni.hideKeyboard()
}

watch(keyboardHeight, (height) => {
  if (height <= 0 || !followLatest.value || messagesViewportHeight.value <= 0 || messagesContentHeight.value <= 0)
    return
  const lift = Math.max(0, height - (50 + getPlatformInfo().safeAreaBottom))
  const gap = Math.max(0, messagesViewportHeight.value - messagesContentHeight.value)
  if (lift - gap <= 0)
    return
  messageScrollTarget.value = ''
  nextTick(() => {
    messageScrollTarget.value = 'assistant-message-end'
  })
})

/**
 * 键盘弹起后消息区被输入条挤掉一截，滚一次最新，避免最后一条被压在输入框下面。
 * 占位已经由 composerPlaceholderStyle 承担，不要再叠加 AiKeyboardSpacer。
 */
watch(keyboardHeight, (height) => {
  if (height <= 0)
    return
  setTimeout(() => {
    if (keyboardHeight.value > 0)
      void scrollToLatest(true)
  }, 200)
})

async function loadProjectName(projectId: string) {
  const currentRevision = ++projectNameRevision
  try {
    const response = await projectApi.getDetail(projectId).send() as ApiEnvelope<{ project: ProjectRecord }>
    if (currentRevision === projectNameRevision && activeProjectId.value === projectId) {
      assistantStore.pendingProjectName = response.data.project.name
    }
  }
  catch {
    // 项目名只是关联提示的增强信息，不阻断对话加载与发送。
  }
}

async function loadConversationSafely(id: string) {
  failedConversationId.value = undefined
  try {
    await assistantStore.loadConversation(id)
    // 会话切过来之后立刻对齐选型任务：历史卡片要靠它回显勾选、判断能不能点
    void useSelectionTaskStore().align(id)
    // 会话切过来之后立刻对齐选型任务：历史卡片要靠它回显勾选、判断能不能点
    void useSelectionTaskStore().align(id)
    const linkedProjectId = assistantStore.projectId
    if (linkedProjectId && !assistantStore.pendingProjectName) {
      void loadProjectName(linkedProjectId)
    }
    else if (!linkedProjectId) {
      assistantStore.pendingProjectName = null
    }
  }
  catch {
    failedConversationId.value = id
  }
}

async function continueProjectSafely(projectId: string, projectName?: string) {
  failedConversationId.value = undefined
  try {
    await assistantStore.continueProjectConversation(projectId, projectName)
    if (!assistantStore.pendingProjectName) {
      void loadProjectName(projectId)
    }
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '项目对话加载失败')
  }
}

// 跨 Tab 一次性导航上下文：会话 / 项目 / 预设问题消费。无上下文时恢复当前 conversationId。
onShow(() => {
  assistantStore.setReportPageVisible(true)
  if (assistantStore.conversationId)
    void useSelectionTaskStore().align(assistantStore.conversationId)
  void reportTypeStore.ensureLoaded()
  if (!assistantStore.isStreaming && !assistantStore.reconnecting) {
    assistantStore.sendLock = false
  }
  const context = assistantStore.consumeNavContext()

  if (context.conversationId) {
    projectNameRevision += 1
    if (context.projectName) {
      assistantStore.pendingProjectName = context.projectName
    }
    if (context.conversationId !== assistantStore.conversationId) {
      void loadConversationSafely(context.conversationId)
    }
    else if (!assistantStore.hasLiveStream) {
      void assistantStore.recoverActiveRun()
    }
  }
  else if (context.projectId && context.startNew) {
    failedConversationId.value = undefined
    assistantStore.newConversation({
      projectId: context.projectId,
      projectName: context.projectName,
    })
    if (!context.projectName) {
      void loadProjectName(context.projectId)
    }
  }
  else if (context.projectId) {
    /**
     * 从项目进入一律开新对话：
     * 以前会续用该项目下最近一条会话，客户退出再进来又看到旧内容，
     * 还会带着「项目记忆」的上下文。现在每次都从干净的对话开始。
     */
    failedConversationId.value = undefined
    assistantStore.newConversation({
      projectId: context.projectId,
      projectName: context.projectName
    })
    if (!context.projectName) {
      void loadProjectName(context.projectId)
    }
  }
  else if (assistantStore.conversationId && !assistantStore.hasLiveStream) {
    void assistantStore.recoverActiveRun()
    if (assistantStore.projectId && !assistantStore.pendingProjectName) {
      void loadProjectName(assistantStore.projectId)
    }
  }

  if (context.presetQuestion) {
    input.value = context.presetQuestion
    isComposerActive.value = true
  }

  refreshQuickPrompts()
  nextTick(measureMessagesOverflow)
})

onHide(() => {
  assistantStore.setReportPageVisible(false)
})

onUnload(() => {
  assistantStore.setReportPageVisible(false)
})

watch(() => assistantStore.error, (message) => {
  if (message) {
    showError(message)
  }
})

function refreshQuickPrompts() {
  void loadQuickPrompts(activeProjectId.value ? QUICK_PROMPT_POSITION.project : QUICK_PROMPT_POSITION.home)
}

function resetConversation(unbindProject = false) {
  const projectId = unbindProject ? undefined : activeProjectId.value
  const projectName = unbindProject ? undefined : (assistantStore.pendingProjectName || undefined)
  projectNameRevision += 1
  assistantStore.newConversation(projectId
    ? { projectId, projectName }
    : {})
  failedConversationId.value = undefined
  input.value = ''
  clearChatImages()
  isComposerActive.value = false
  followLatest.value = true
  refreshQuickPrompts()
}

/**
 * 退出当前项目绑定，回到一段不带项目的干净对话。
 * 点一下就走，不弹确认；已产生的对话仍在历史记录里，不会丢。
 * 只有回答正在生成时才拦一下，避免把生成中的内容掐断。
 */
function exitProjectConversation() {
  if (streaming.value) {
    globalDialog.confirm({
      title: '退出项目对话',
      msg: '当前回答仍在生成。退出后会停止本次生成并开始一段新对话，已生成的内容仍会保留在历史记录中。',
      confirmButtonText: '退出并新建',
      cancelButtonText: '继续当前对话',
      success: () => resetConversation(true),
    })
    return
  }

  resetConversation(true)
}

function startNewConversation() {
  if (streaming.value) {
    globalDialog.confirm({
      title: '新建对话',
      msg: '当前回答仍在生成。新建对话会停止本次生成，已生成的内容仍会保留在历史记录中。',
      confirmButtonText: '停止并新建',
      cancelButtonText: '继续当前对话',
      success: () => resetConversation(),
    })
    return
  }

  if (!messages.value.length && !assistantStore.conversationId && !activeProjectId.value && !input.value && !pendingImages.value.length) {
    return
  }
  resetConversation()
}

/**
 * 系统选项卡点击：把总系统名当一句话发出去。
 * 后端按「总系统 → 默认型号（I 型优先）」收敛成一套，客户全程不用选型号。
 */
async function pickSystem(label: string) {
  if (!label || assistantStore.isStreaming)
    return
  input.value = label
  await sendMessage()
}

async function sendMessage() {
  const content = input.value.trim()
  if (!content && !pendingImages.value.length) {
    return  }
  if (!requireLogin()) {
    return
  }
  try {
    const attachmentFileIds = pendingImages.value.length ? await uploadAll() : []
    const accepted = await assistantStore.sendMessage(content || (attachmentFileIds.length ? CHAT_IMAGE_ONLY_CONTENT : ''), {
      projectId: activeProjectId.value,
      attachmentFileIds,
      localAttachments: pendingImages.value.map((item, index) => ({
        id: item.key,
        fileId: item.fileId || attachmentFileIds[index] || item.key,
        attachmentType: 'IMAGE' as const,
        sortOrder: index,
        previewUrl: item.path,
      })),
    })
    if (accepted) {
      const conversationId = assistantStore.conversation?.id
      if (conversationId && content)
        await useSelectionTaskStore().consumeReply(conversationId, content)
      input.value = ''
      clearChatImages()
      followLatest.value = true
      void scrollToLatest(true)
    }
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '发送失败，请重试')
  }
}

async function handleResend(messageId: string) {
  if (!requireLogin()) {
    return
  }
  try {
    await assistantStore.resendFromAssistant(messageId)
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '重新发送失败，请重试')
  }
}

async function handleRegenerate(messageId: string) {
  if (!requireLogin()) {
    return
  }
  try {
    await assistantStore.regenerate(messageId)
  }
  catch (error) {
    showError(error instanceof Error ? error.message : '重新生成失败，请重试')
  }
}

function handleFeedback(messageId: string, reaction: 'LIKE' | 'DISLIKE' | null) {
  if (reaction === 'DISLIKE') {
    pendingFeedbackMessageId.value = messageId
    feedbackPanelVisible.value = true
    return
  }
  void assistantStore.feedback(messageId, reaction).catch(() => {
    showError('反馈提交失败，请重试')
  })
}

function handleFeedbackConfirm(payload: { tags: string[], content: string }) {
  const messageId = pendingFeedbackMessageId.value
  if (!messageId) {
    return
  }
  void assistantStore.feedback(messageId, 'DISLIKE', payload).catch(() => {
    showError('反馈提交失败，请重试')
  })
}

function enterSelectMode() {
  if (streaming.value) {
    showError('回答生成中，暂不能分享')
    return
  }
  if (!shareableCount.value) {
    showError('暂无可分享的消息')
    return
  }
  isSelecting.value = true
  // 默认全选：客户点分享通常是「整段对话都发过去」，让他自己取消比逐条勾省事
  selectedIds.value = shareableMessages.value.map(message => message.id)
}

function toggleSelect(messageId: string) {
  const index = selectedIds.value.indexOf(messageId)
  if (index >= 0) {
    selectedIds.value.splice(index, 1)
    return
  }
  selectedIds.value.push(messageId)
}

function toggleAll() {
  selectedIds.value = allSelected.value
    ? []
    : shareableMessages.value.map(message => message.id)
}

function cancelSelect() {
  isSelecting.value = false
  selectedIds.value = []
}

function confirmShare() {
  if (selectedIds.value.length) {
    sharePanelVisible.value = true
  }
}

function handleShareSuccess(share: CreateShareResult) {
  shareToken.value = share.share.token
  shareTitle.value = share.share.title
}

onShareAppMessage(() => {
  return {
    title: shareTitle.value || 'AI 对话分享',
    path: `/pages/share/index?token=${shareToken.value}`,
  }
})
</script>

<template>
  <view class="app-page app-page--immersive assistant-page box-border flex flex-col">
    <wd-navbar custom-class="!bg-transparent ai-navbar" safe-area-inset-top placeholder fixed :title="navbarTitle">
      <template #left>
        <view class="assistant-navbar-actions flex items-center">
          <view class="assistant-navbar-action flex items-center justify-center" aria-label="查看历史会话" @click="openConversationHistory">
            <text class="i-my-icons-history text-4" />
          </view>
          <view class="assistant-navbar-action flex items-center justify-center" aria-label="新建对话" @click="startNewConversation">
            <text class="i-my-icons-new-chat text-4" />
          </view>
        </view>
      </template>
    </wd-navbar>

    <view class="assistant-page__body relative min-h-0 flex flex-1 flex-col px-3" :style="bodyStyle">
      <view v-if="activeProjectId" class="assistant-project-bar app-panel-flat mb-3 flex items-center gap-2 rounded-3 px-3 py-2">
        <wd-icon name="home" size="30rpx" color="var(--app-action-primary)" />
        <text class="assistant-project-bar__label app-muted min-w-0 flex-1 truncate text-2.5">
          {{ activeProjectName ? `当前会话关联项目：${activeProjectName}` : '当前会话已关联项目' }}
        </text>
        <view class="assistant-project-bar__exit shrink-0" @click="exitProjectConversation">
          <text class="assistant-project-bar__exit-text text-2.5">退出对话</text>
        </view>
      </view>

      <view class="assistant-page__messages-wrap">
        <scroll-view
          :scroll-y="listScrollable"
          enhanced
          :bounces="false"
          :show-scrollbar="false"
          :scroll-with-animation="listScrollable"
          :scroll-into-view="messageScrollTarget"
          :lower-threshold="40"
          class="assistant-page__messages"
          @tap="dismissKeyboard"
          @scroll="handleMessageScroll"
          @scrolltolower="handleMessageScrollToLower"
        >
        <view class="assistant-page__messages-inner">
        <view v-if="loadingConversation" class="assistant-page__loading flex flex-col items-center justify-center">
          <wd-loading size="44rpx" color="var(--app-action-primary)" />
          <text class="app-muted mt-3 text-3">
            正在加载会话
          </text>
        </view>
        <view v-else-if="failedConversationId" class="assistant-page__loading flex flex-col items-center justify-center px-6 text-center">
          <wd-icon name="warning" size="64rpx" color="var(--app-danger)" />
          <text class="mt-3 text-3.5 font-medium">
            会话加载失败
          </text>
          <text class="app-muted mt-1 text-2.5">
            请检查网络后重试，当前不会创建新的空会话。
          </text>
          <wd-button size="small" custom-class="mt-4!" @click="loadConversationSafely(failedConversationId)">
            重新加载
          </wd-button>
        </view>
        <AiWelcomeHero
          v-else-if="!messages.length"
          :visible="true"
        />
        <AiMessageList
          v-else
          :messages="messages"
          :is-streaming="streaming"
          :streaming-message-id="assistantStore.streamingMessageId"
          :progress-message="assistantStore.progressMessage"
          :feedbacks="assistantStore.feedbacks"
          :selection-mode="isSelecting"
          :selected-ids="selectedIds"
          @regenerate="handleRegenerate"
          @resend="handleResend"
          @feedback="handleFeedback"
          @share="enterSelectMode"
          @toggle-select="toggleSelect"
          @open-source="openKnowledgeSource"
          @open-reference="openReferencePage"
          @open-table="openReferenceTable"
          @pick-system="pickSystem"
        />
        <!--
          候选参考表：回答里写着「具体数值见上方表格」，表格必须挂出来，否则客户点进来只看到
          一句「见上方表格」却什么都没有（2026-12-01 客户两个分层对话都卡在这）。
          之前按「让客户直接说构造编号」下线过，但文案没同步改，反而更糟——先恢复展示。
        -->
        <AiQueryCandidates
          v-if="assistantStore.referenceCandidates && !assistantStore.sessionReport && !loadingConversation && !failedConversationId"
          :result="assistantStore.referenceCandidates"
          :selected-ids="[]"
          :disabled="!assistantStore.canSend"
          :notice="''"
          class="mx-1 mb-3"
        />
        <AiSolutionWorkspace
          v-if="assistantStore.solutionState && !loadingConversation && !failedConversationId"
          :state="assistantStore.solutionState"
          :comparison="assistantStore.solutionComparison"
          :snapshot="assistantStore.solutionSnapshot"
          :loading="assistantStore.solutionActionLoading"
          :action-candidate-ids="assistantStore.solutionActionCandidateIds"
          :pending-action="assistantStore.solutionPendingAction"
          :snapshot-loading="assistantStore.solutionSnapshotLoading"
          :notice="assistantStore.solutionNotice"
          :report-creating="assistantStore.solutionReportCreating"
          :report-blocked="!assistantStore.canSend || Boolean(assistantStore.pendingUserInput)"
          :report-error="assistantStore.solutionReportError"
          @action="handleSolutionAction"
          @generate-report="generateSolutionReport"
          @source="openSolutionSource"
          @snapshot="assistantStore.loadSolutionSnapshot()"
          @refresh="refreshSolution"
          @open-table="(page, match, enabled) => openReferenceTable(page, undefined, match, enabled)"
        />
        <AiComparisonSelection
          v-if="productSelection && !loadingConversation && !failedConversationId"
          :title="productSelection.title || '请选择需要纳入报告的产品/方案'"
          :prompt="productSelection.prompt"
          :options="productSelection.options"
          :selected-ids="assistantStore.selectionSelectedIds"
          :min-selections="productSelection.minSelections"
          :max-selections="productSelection.maxSelections"
          :confirm-label="productSelection.confirmAction?.label"
          :disabled="!assistantStore.canSend"
          :show-footer="true"
          @toggle="toggleSelectionOption"
          @confirm="confirmSelection"
        />
        <AiSelectionCard
          v-else-if="genericSelection && selectionRequest && !loadingConversation && !failedConversationId"
          :title="selectionRequest.title"
          :description="selectionRequest.description"
          :options="selectionRequest.options"
          :selected-ids="assistantStore.selectionSelectedIds"
          :multiple="selectionRequest.multiple"
          :min-selections="selectionRequest.minSelections"
          :max-selections="selectionRequest.maxSelections"
          :confirm-label="selectionRequest.confirmAction.label"
          :selection-kind="selectionRequest.selectionKind"
          :disabled="!assistantStore.canSend"
          @toggle="toggleSelectionOption"
          @confirm="confirmSelection"
        />
        <AiNeedInputCard
          v-else-if="conflictInput && !loadingConversation && !failedConversationId"
          :input="conflictInput"
          :disabled="!assistantStore.canSend"
          @resume="handleResume"
        />
        <AiReportTaskCard
          v-if="assistantStore.sessionReport && !loadingConversation && !failedConversationId"
          :report="assistantStore.sessionReport"
          :retrying="assistantStore.retryingReport"
          @open="openGeneratedReport"
          @retry="retryGeneratedReport"
        />
        <view id="assistant-message-end" class="h-1" />
        </view>
        </scroll-view>
      </view>

      <view
        v-if="messages.length && !followLatest"
        class="assistant-page__to-bottom app-panel-flat flex items-center gap-1.5 rounded-full px-3 py-2 text-2.5"
        :style="toBottomButtonStyle"
        @click="scrollToLatest(true)"
      >
        <wd-icon name="arrow-down" size="26rpx" />
        <text>回到底部</text>
      </view>

      <AiComposerDock>
        <AiShareSelectBar
          v-if="isSelecting"
          :selected-count="selectedIds.length"
          :all-selected="allSelected"
          @toggle-all="toggleAll"
          @cancel="cancelSelect"
          @confirm="confirmShare"
        />
        <template v-else>
          <AiQuickPromptRail
            v-if="showQuickPrompts"
            :prompts="quickPrompts"
            :loading="quickPromptsLoading"
            :disabled="!assistantStore.canSend"
            @suggest="useSuggestion"
          />
          <AiComposer
            v-model="input"
            v-model:active="isComposerActive"
            :streaming="streaming"
            :disabled="composerDisabled"
            :attachments="pendingImages"
            :uploading="uploadingImages"
            :placeholder="composerPlaceholder"
            :status-text="assistantStore.reconnecting ? '正在恢复生成…' : ''"
            @pick="pickChatImage"
            @remove-attachment="removeChatImage"
            @send="sendMessage"
            @stop="assistantStore.stopStreaming()"
          />
        </template>
      </AiComposerDock>
    </view>

    <AiSharePanel
      v-model="sharePanelVisible"
      :message-ids="selectedIds"
      :default-title="shareDefaultTitle"
      @success="handleShareSuccess"
    />

    <AiFeedbackPanel
      v-model="feedbackPanelVisible"
      @confirm="handleFeedbackConfirm"
    />

    <AiReportTitleDialog
      v-model="reportTitleVisible"
      :suggestion="reportTitleSuggestion"
      :title-loading="reportTitleLoading"
      :submitting="reportTitleSubmitting"
      @confirm="confirmReportTitle"
    />
  </view>
</template>

<style lang="scss" scoped>
:deep(.ai-navbar) {
}
.assistant-page {
  height: calc(var(--app-viewport-height, 100vh) - var(--app-current-tabbar-offset, 0px));
  min-height: 0;
  overflow: hidden;
  background: var(--app-bg-surface);
}

.assistant-navbar-actions {
  min-width: 176rpx;
}

.assistant-navbar-action {
  width: 68rpx;
  height: 68rpx;
  color: var(--app-text-primary);
  background: transparent;
  transition: color var(--app-transition-fast) ease, opacity var(--app-transition-fast) ease, transform var(--app-transition-fast) ease;
}

.assistant-navbar-action:active {
  color: var(--app-action-primary);
  opacity: 0.72;
  transform: scale(0.92);
}

.assistant-page__body {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  overflow: hidden;
}

.assistant-page__messages-wrap {
  display: flex;
  flex: 1;
  flex-direction: column;
  height: 0;
  min-height: 0;
  overflow: hidden;
}

.assistant-page__messages {
  flex: 1;
  height: 0;
  min-height: 0;
  overscroll-behavior: contain;
}

.assistant-page__messages-inner {
  box-sizing: border-box;
}

.assistant-project-bar {
  border-color: var(--app-border-default);
  background: var(--app-bg-drawer, var(--app-bg-surface));
}

.assistant-project-bar__exit {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6rpx 18rpx;
  border: 1rpx solid var(--app-border-strong, var(--app-border-default));
  border-radius: 999rpx;
  background: var(--app-bg-surface);
  transition: color var(--app-transition-fast) ease, border-color var(--app-transition-fast) ease, opacity var(--app-transition-fast) ease;
}

.assistant-project-bar__exit:active {
  opacity: 0.7;
}

.assistant-project-bar__exit-text {
  color: var(--app-text-secondary);
  white-space: nowrap;
}

.assistant-page__loading {
  min-height: 480rpx;
}

.assistant-page__to-bottom {
  position: absolute;
  right: 32rpx;
  bottom: 248rpx;
  z-index: 3;
  color: var(--app-text-secondary);
  background: var(--app-bg-elevated);
  box-shadow: var(--app-shadow-card);
}

</style>
