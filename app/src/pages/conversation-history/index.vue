<script setup lang="ts">
import type { ApiEnvelope, ApiPage, ConversationListItem } from '@/api/types'
import { aiApi } from '@/api/modules/ai'
import { useAuthGate } from '@/composables/useAuthGate'
import { useBackNavigation } from '@/composables/useBackNavigation'
import { getPlatformInfo } from '@/services/platform'
import { useAssistantStore } from '@/store/assistant'

definePage({
  name: 'conversation-history',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    enablePullDownRefresh: true,
  },
})

type ConversationAction = 'rename' | 'pin' | 'delete'

interface ConversationGroup {
  key: string
  label: string
  pinned: boolean
  items: ConversationListItem[]
}

const PAGE_SIZE = 20
const SEARCH_DELAY = 300

const route = useRoute()
const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()
const { openAssistant } = useAssistantNavigation()
const { success, error: showError } = useGlobalToast()
const globalDialog = useGlobalDialog()
const assistantStore = useAssistantStore()
const filterProjectId = computed(() => String(route.query.projectId || route.params.projectId || ''))
const pageTitle = computed(() => filterProjectId.value ? '项目对话' : '对话记录')
const keyword = ref('')
const queryKeyword = ref('')
const emptyTip = computed(() => {
  if (queryKeyword.value) {
    return '没有找到相关对话'
  }
  return filterProjectId.value
    ? '该项目还没有对话，可以从项目详情发起'
    : '暂无 AI 对话记录，开始一次新的分析吧'
})
const items = ref<ConversationListItem[]>([])
const status = ref<'idle' | 'loading' | 'success' | 'error'>('loading')
const page = ref(1)
const total = ref(0)
const loadingMore = ref(false)
const loadMoreFailed = ref(false)
const actionSheetVisible = ref(false)
const actionConversationId = ref<string>()
const actionProcessing = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined
let listRequestId = 0

const platformInfo = getPlatformInfo()
const searchTop = ref(`${(platformInfo.statusBarHeight || 0) + 44}px`)
const pageInstance = getCurrentInstance()

const searchStyle = [
  '--wot-search-padding: 0',
  '--wot-search-light-bg: transparent',
  '--wot-search-light-block-bg: var(--app-bg-surface)',
  '--wot-search-light-cover-bg: var(--app-bg-surface)',
  '--wot-search-input-height: 72rpx',
  '--wot-search-field-padding: 0 24rpx',
  '--wot-search-block-margin-right: 0',
  '--wot-search-input-font-size: 26rpx',
  '--wot-search-input-color: var(--app-text-primary)',
  '--wot-search-placeholder-color: var(--app-text-tertiary)',
  '--wot-search-placeholder-font-size: 26rpx',
  '--wot-search-icon-color: var(--app-text-tertiary)',
  '--wot-search-clear-icon-color: var(--app-text-tertiary)',
].join(';')

const searchBarStyle = computed(() => ({
  top: searchTop.value,
  '--history-search-top': searchTop.value,
}))
const searchScrolled = ref(false)

onPageScroll((event) => {
  const next = event.scrollTop > 8
  if (next !== searchScrolled.value) {
    searchScrolled.value = next
  }
})

const canLoadMore = computed(() => items.value.length < total.value)
const groups = computed(() => groupConversations(items.value))
const actionConversation = computed(() => items.value.find(item => item.id === actionConversationId.value))
const actionItems = computed(() => {
  const conversation = actionConversation.value
  return [
    { key: 'rename', name: '重命名' },
    { key: 'pin', name: conversation?.isPinned ? '取消置顶' : '置顶' },
    { key: 'delete', name: '删除', color: 'var(--app-danger)' },
  ]
})

onMounted(() => {
  nextTick(() => syncSearchTop())
  if (requireLogin({ showToast: false })) {
    void reloadConversations()
  }
})

function syncSearchTop() {
  uni.createSelectorQuery()
    .in(pageInstance?.proxy as never)
    .select('.wd-navbar')
    .boundingClientRect((rect) => {
      const node = Array.isArray(rect) ? rect[0] : rect
      if (node?.height) {
        searchTop.value = `${node.height}px`
      }
    })
    .exec()
}

onUnmounted(() => {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }
})

watch(filterProjectId, () => {
  if (requireLogin({ showToast: false })) {
    void reloadConversations()
  }
})

watch(keyword, (value) => {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }
  searchTimer = setTimeout(() => {
    searchTimer = undefined
    const normalized = value.trim()
    if (normalized === queryKeyword.value) {
      return
    }
    queryKeyword.value = normalized
    if (requireLogin({ showToast: false })) {
      void reloadConversations()
    }
  }, SEARCH_DELAY)
})

onPullDownRefresh(async () => {
  if (requireLogin({ showToast: false })) {
    await reloadConversations()
  }
  uni.stopPullDownRefresh()
})

onReachBottom(() => {
  void loadMoreConversations()
})

function sortConversations(conversations: ConversationRecord[]) {
  return [...conversations].sort((left, right) => {
    if (left.isPinned !== right.isPinned) {
      return Number(right.isPinned) - Number(left.isPinned)
    }
    return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
  })
}

async function requestConversations(targetPage: number) {
  return await aiApi.listConversations({
    clientApp: 'c_app',
    page: targetPage,
    pageSize: PAGE_SIZE,
    projectId: filterProjectId.value || undefined,
    keyword: queryKeyword.value || undefined,
  }).send() as ApiEnvelope<ApiPage<ConversationListItem>>
}

async function reloadConversations() {
  const requestId = ++listRequestId
  status.value = 'loading'
  loadingMore.value = false
  loadMoreFailed.value = false
  try {
    const response = await requestConversations(1)
    if (requestId !== listRequestId) {
      return
    }
    const data = response.data
    items.value = sortConversations(data?.items || [])
    total.value = data?.total || 0
    page.value = 1
    status.value = 'success'
  }
  catch {
    if (requestId !== listRequestId) {
      return
    }
    status.value = 'error'
  }
}

async function loadMoreConversations() {
  if (status.value !== 'success' || loadingMore.value || !canLoadMore.value) {
    return
  }

  const requestId = listRequestId
  loadingMore.value = true
  loadMoreFailed.value = false
  const nextPage = page.value + 1
  try {
    const response = await requestConversations(nextPage)
    if (requestId !== listRequestId) {
      return
    }
    const nextItems = response.data?.items || []
    const indexed = new Map(items.value.map(item => [item.id, item]))
    nextItems.forEach(item => indexed.set(item.id, item))
    items.value = sortConversations([...indexed.values()])
    total.value = response.data?.total || total.value
    page.value = nextPage
  }
  catch {
    if (requestId !== listRequestId) {
      return
    }
    loadMoreFailed.value = true
  }
  finally {
    if (requestId === listRequestId) {
      loadingMore.value = false
    }
  }
}

function clearSearch() {
  keyword.value = ''
}

function enterConversation(id: string) {
  openAssistant({ conversationId: id })
}

function openConversation(id: string) {
  if (assistantStore.isStreaming && id !== assistantStore.conversationId) {
    globalDialog.confirm({
      title: '切换对话',
      msg: '当前回答仍在生成，切换会话将停止本次生成。',
      confirmButtonText: '停止并切换',
      cancelButtonText: '留在当前对话',
      success: () => enterConversation(id),
    })
    return
  }
  enterConversation(id)
}

function openActions(id: string) {
  if (actionProcessing.value) {
    return
  }
  actionConversationId.value = id
  actionSheetVisible.value = true
}

function handleActionSelect(event: { item: { key?: ConversationAction } }) {
  actionSheetVisible.value = false
  const action = event.item.key
  const id = actionConversationId.value
  if (!action || !id) {
    return
  }

  if (action === 'rename') {
    renameConversation(id)
  }
  else if (action === 'pin') {
    void togglePinConversation(id)
  }
  else {
    confirmDeleteConversation(id)
  }
}

function renameConversation(id: string) {
  const conversation = items.value.find(item => item.id === id)
  if (!conversation) {
    return
  }

  globalDialog.prompt({
    title: '重命名会话',
    inputValue: conversation.title || '未命名对话',
    inputProps: {
      maxlength: 60,
      clearable: true,
      placeholder: '请输入会话名称',
    },
    inputValidate(value) {
      return Boolean(String(value).trim()) || '名称不能为空'
    },
    confirmButtonText: '保存',
    cancelButtonText: '取消',
    success(result) {
      const title = String(result.value || '').trim()
      if (title) {
        void updateConversationTitle(id, title)
      }
    },
  })
}

async function updateConversationTitle(id: string, title: string) {
  actionProcessing.value = true
  try {
    await aiApi.updateConversation(id, { title }).send()
    const conversation = items.value.find(item => item.id === id)
    if (conversation) {
      conversation.title = title
    }
    success('已重命名')
  }
  catch {
    showError('重命名失败，请重试')
  }
  finally {
    actionProcessing.value = false
  }
}

async function togglePinConversation(id: string) {
  const conversation = items.value.find(item => item.id === id)
  if (!conversation) {
    return
  }

  actionProcessing.value = true
  const nextPinned = !conversation.isPinned
  try {
    await aiApi.pinConversation(id, nextPinned).send()
    conversation.isPinned = nextPinned
    items.value = sortConversations(items.value)
    success(nextPinned ? '已置顶' : '已取消置顶')
  }
  catch {
    showError('置顶操作失败，请重试')
  }
  finally {
    actionProcessing.value = false
  }
}

function confirmDeleteConversation(id: string) {
  const conversation = items.value.find(item => item.id === id)
  if (!conversation) {
    return
  }

  globalDialog.confirm({
    title: '删除会话',
    msg: `删除“${conversation.title || '未命名对话'}”后无法恢复，确定继续吗？`,
    confirmButtonText: '删除',
    cancelButtonText: '取消',
    confirmButtonProps: {
      type: 'danger',
    },
    success: () => {
      void deleteConversation(id)
    },
  })
}

async function deleteConversation(id: string) {
  actionProcessing.value = true
  try {
    await aiApi.removeConversation(id).send()
    items.value = items.value.filter(item => item.id !== id)
    total.value = Math.max(0, total.value - 1)
    if (assistantStore.conversationId === id) {
      assistantStore.newConversation()
    }
    success('会话已删除')
  }
  catch {
    showError('删除失败，请重试')
  }
  finally {
    actionProcessing.value = false
  }
}

function groupConversations(conversations: ConversationListItem[]) {
  const pinned = conversations.filter(item => item.isPinned)
  const rest = conversations.filter(item => !item.isPinned)
  const sections: ConversationGroup[] = []
  if (pinned.length) {
    sections.push({ key: 'pinned', label: '置顶', pinned: true, items: pinned })
  }
  for (const item of rest) {
    const label = dateGroupLabel(item.updatedAt)
    const last = sections[sections.length - 1]
    if (last && !last.pinned && last.label === label) {
      last.items.push(item)
    }
    else {
      sections.push({ key: `${label}-${item.id}`, label, pinned: false, items: [item] })
    }
  }
  return sections
}

function conversationSummary(item: ConversationListItem) {
  const preview = item.lastMessage?.preview?.replace(/\s+/g, ' ').trim()
  const projectName = item.project?.name
  if (projectName && preview) {
    return `${projectName} · ${preview}`
  }
  return preview || projectName || ''
}

function rowTime(item: ConversationListItem, pinned: boolean) {
  return pinned ? formatPinnedTime(item.updatedAt) : formatClock(item.updatedAt)
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return date.toTimeString().slice(0, 5)
}

function formatPinnedTime(value: string) {
  const clock = formatClock(value)
  if (!clock) {
    return '最近更新'
  }
  return `${dateGroupLabel(value)} ${clock}`
}

function dateGroupLabel(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return '更早'
  }
  const today = new Date()
  const dayDiff = Math.round((startOfLocalDay(today) - startOfLocalDay(date)) / 86400000)
  if (dayDiff === 0) {
    return '今天'
  }
  if (dayDiff === 1) {
    return '昨天'
  }
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`
  if (date.getFullYear() === today.getFullYear()) {
    return monthDay
  }
  return `${date.getFullYear()}年${monthDay}`
}

function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}
</script>

<template>
  <view class="app-page conversation-page min-h-screen">
    <wd-navbar

      safe-area-inset-top left-arrow placeholder fixed
      :title="pageTitle"
      @click-left="goBack"
    />

    <view class="history-search" :class="{ 'history-search--scrolled': searchScrolled }" :style="searchBarStyle">
      <view class="history-search__inner box-border px-4">
        <wd-search
          v-model="keyword"
          hide-cancel
          placeholder-left
          variant="light"
          placeholder="搜索对话标题或项目名"
          :custom-style="searchStyle"
          @clear="clearSearch"
        />
      </view>
    </view>

    <view class="app-enter conversation-history box-border px-4 pb-8">
      <view class="history-search-spacer" />

      <view v-if="status === 'loading'" class="flex flex-col items-center justify-center py-16">
        <wd-loading size="48rpx" color="var(--app-action-primary)" />
        <view class="app-muted mt-3 text-3">
          {{ queryKeyword ? '正在搜索对话' : '正在加载对话记录' }}
        </view>
      </view>
      <view v-else-if="status === 'error'" class="py-10">
        <AppEmpty tip="对话记录加载失败，点击重试" @click="reloadConversations" />
      </view>

      <view v-else-if="status === 'success' && !items.length" class="conversation-history__empty app-panel-flat py-12">
        <AppEmpty :tip="emptyTip" />
      </view>

      <template v-else>
        <view class="conversation-history__list">
          <view v-for="group in groups" :key="group.key" class="history-group">
            <text class="history-group__label">
              {{ group.label }}
            </text>
            <view
              v-for="item in group.items"
              :key="item.id"
              class="history-row app-pressable"
              :class="{ 'history-row--active': item.id === assistantStore.conversationId }"
              @click="openConversation(item.id)"
            >
                <view v-if="item.id === assistantStore.conversationId" class="history-row__current">
                  <text>当前</text>
                </view>
                <view class="min-w-0 flex-1">
                  <view class="min-w-0 flex items-center gap-2">
                    <text class="history-row__title min-w-0 flex-1 truncate">
                      {{ item.title || '未命名对话' }}
                    </text>
                    <text v-if="rowTime(item, group.pinned)" class="history-row__time shrink-0">
                      {{ rowTime(item, group.pinned) }}
                    </text>
                  </view>
                  <text v-if="conversationSummary(item)" class="history-row__summary mt-1 block truncate">
                    {{ conversationSummary(item) }}
                  </text>
                </view>
                <view class="history-row__menu flex shrink-0 items-center justify-center" aria-label="会话操作" @click.stop="openActions(item.id)">
                  <wd-icon name="more" size="34rpx" color="var(--app-text-tertiary)" />
                </view>
              </view>
            </view>
          </view>

        <view class="app-muted flex items-center justify-center py-5 text-2.5">
          <template v-if="loadingMore">
            <wd-loading size="30rpx" color="var(--app-action-primary)" />
            <text class="ml-2">
              加载更多会话
            </text>
          </template>
          <text v-else-if="loadMoreFailed" class="app-danger-text" @click="loadMoreConversations">
            加载失败，点击重试
          </text>
          <text v-else-if="canLoadMore">
            继续上拉加载
          </text>
          <text v-else>
            已显示全部 {{ total }} 条会话
          </text>
        </view>
      </template>
    </view>

    <wd-action-sheet
      v-model="actionSheetVisible"
      root-portal
      title="会话操作"
      cancel-text="取消"
      :actions="actionItems"
      :close-on-click-action="true"
      @select="handleActionSelect"
    />
  </view>
</template>

<style lang="scss" scoped>
.conversation-page {
  --history-search-height: 112rpx;
}

.conversation-history {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
}

.history-search {
  position: fixed;
  z-index: 9;
  right: 0;
  left: 0;
  display: flex;
  align-items: center;
  overflow: hidden;
  height: var(--history-search-height);
  background: transparent;
  transition: box-shadow var(--app-transition-base) ease;
}

.history-search--scrolled {
  box-shadow: 0 8rpx 20rpx rgba(20, 43, 69, 0.06);
}

:global(.page-wraper.dark) .history-search--scrolled {
  box-shadow: 0 8rpx 20rpx rgba(0, 0, 0, 0.28);
}

.history-search::before {
  content: '';
  position: absolute;
  z-index: -1;
  top: calc(-1 * var(--history-search-top, 44px));
  left: 0;
  width: 100%;
  height: 100vh;
  background:
    radial-gradient(circle at 90% 0%, var(--app-bg-soft) 0, transparent 34%),
    var(--app-bg-canvas);
  pointer-events: none;
}

.history-search :deep(.wd-search) {
  background: transparent;
}

.history-search__inner {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
}

.history-search-spacer {
  height: var(--history-search-height);
}

.conversation-history__empty {
  border-radius: var(--app-radius-lg);
  background: var(--app-bg-surface);
}

.history-group + .history-group {
  margin-top: 36rpx;
}

.history-group__label {
  display: block;
  padding: 4rpx 8rpx 16rpx;
  color: var(--app-text-tertiary);
  font-size: 24rpx;
  font-weight: 650;
  line-height: 34rpx;
}

.history-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 28rpx 12rpx 28rpx 28rpx;
  border-radius: var(--app-radius-md);
  background: var(--app-bg-surface);
}

.history-row + .history-row {
  margin-top: 20rpx;
}

.history-row--active {
  padding-top: 40rpx;
  border: 1px solid var(--app-action-primary);
}

.history-row--active .history-row__menu {
  margin-top: 20rpx;
}

.history-row:active {
  background: var(--app-bg-drawer);
}

.history-row__title {
  color: var(--app-text-primary);
  font-size: 30rpx;
  font-weight: 650;
  line-height: 42rpx;
}

.history-row__time {
  color: var(--app-text-tertiary);
  font-size: 22rpx;
  line-height: 32rpx;
}

.history-row__summary {
  color: var(--app-text-tertiary);
  font-size: 24rpx;
  line-height: 34rpx;
}

.history-row__current {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 1;
  padding: 4rpx 16rpx 6rpx;
  border-radius: 0 var(--app-radius-md) 0 12rpx;
  color: var(--app-action-primary);
  background: var(--app-action-primary-soft);
  font-size: 20rpx;
  line-height: 28rpx;
}

.history-row__menu {
  width: 64rpx;
  height: 64rpx;
  color: var(--app-text-tertiary);
}

.history-row__menu:active {
  color: var(--app-action-primary);
}
</style>
