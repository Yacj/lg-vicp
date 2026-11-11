<script setup lang="ts">
import type { LibraryDocumentItem, LibraryFacets } from '@/api/modules/library'
import type { ApiEnvelope, ApiPage } from '@/api/types'
import { libraryApi } from '@/api/modules/library'
import FileKindIcon from '@/components/FileKindIcon.vue'
import { useAuthGate } from '@/composables/useAuthGate'
import { useBackNavigation } from '@/composables/useBackNavigation'

/**
 * C 端公开文库列表。
 *
 * 只显示后端返回的已上架资料（下架/草稿由服务端过滤，前端不再叠加判断）。
 * 与知识库无关：这里读的是 public_library_documents，不参与小格 AI 检索。
 */
definePage({
  name: 'library',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    enablePullDownRefresh: true,
  },
})

const PAGE_SIZE = 20

const router = useRouter()
const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()

const items = ref<LibraryDocumentItem[]>([])
const facets = ref<LibraryFacets>({ categories: [], regions: [], years: [] })
const status = ref<'loading' | 'success' | 'error'>('loading')
const errorMessage = ref('')
const keyword = ref('')
const activeCategoryId = ref('')
const activeRegion = ref('')
const activeYear = ref<number | undefined>(undefined)
const page = ref(1)
const total = ref(0)
const loadingMore = ref(false)
const loadMoreFailed = ref(false)
// 地区/年份在弹层里先选草稿，确定才生效；避免每点一个 chip 就重查一次。
const filterSheetVisible = ref(false)
const pendingRegion = ref('')
const pendingYear = ref<number | undefined>(undefined)
let revision = 0
let visible = false

const canLoadMore = computed(() => items.value.length < total.value)
const hasFilter = computed(() => Boolean(keyword.value.trim() || activeCategoryId.value || activeRegion.value || activeYear.value))
const hasSheetFilter = computed(() => Boolean(activeRegion.value || activeYear.value))
const hasSheetFacets = computed(() => Boolean(facets.value.regions.length || facets.value.years.length))
const emptyText = computed(() => hasFilter.value ? '没有符合条件的资料，试试换个关键词或筛选条件' : '暂时还没有公开资料')

onShow(() => {
  visible = true
  if (requireLogin({ showToast: false }))
    void reload()
})

function stopPage() {
  visible = false
  revision++
  loadingMore.value = false
  filterSheetVisible.value = false
}
onHide(stopPage)
onUnload(stopPage)

onPullDownRefresh(async () => {
  if (requireLogin({ showToast: false }))
    await reload()
  uni.stopPullDownRefresh()
})

onReachBottom(() => {
  void loadMore()
})

function queryParams(targetPage: number) {
  return {
    page: targetPage,
    pageSize: PAGE_SIZE,
    ...(keyword.value.trim() ? { keyword: keyword.value.trim() } : {}),
    ...(activeCategoryId.value ? { categoryId: activeCategoryId.value } : {}),
    ...(activeRegion.value ? { region: activeRegion.value } : {}),
    ...(activeYear.value ? { year: activeYear.value } : {}),
    sort: 'sortOrder' as const,
  }
}

async function loadFacets() {
  try {
    const response = await libraryApi.facets().send() as ApiEnvelope<LibraryFacets>
    if (response?.data)
      facets.value = response.data
  }
  catch {
    // 筛选维度失败不阻塞列表：保留空筛选，仅展示全部资料
    facets.value = { categories: [], regions: [], years: [] }
  }
}

async function reload() {
  const sequence = ++revision
  const current = () => visible && revision === sequence
  status.value = 'loading'
  loadingMore.value = false
  loadMoreFailed.value = false
  errorMessage.value = ''
  try {
    await loadFacets()
    const response = await libraryApi.list(queryParams(1)).send() as ApiEnvelope<ApiPage<LibraryDocumentItem>>
    if (!current())
      return
    items.value = response?.data?.items || []
    total.value = response?.data?.total || 0
    page.value = 1
    status.value = 'success'
  }
  catch (error) {
    if (current()) {
      errorMessage.value = errorMessageOf(error)
      status.value = 'error'
    }
  }
}

async function loadMore() {
  if (loadingMore.value || !canLoadMore.value || status.value !== 'success')
    return
  const sequence = revision
  const current = () => visible && revision === sequence
  loadingMore.value = true
  loadMoreFailed.value = false
  try {
    const response = await libraryApi.list(queryParams(page.value + 1)).send() as ApiEnvelope<ApiPage<LibraryDocumentItem>>
    if (!current())
      return
    const next = response?.data?.items || []
    const known = new Set(items.value.map(item => item.id))
    items.value = [...items.value, ...next.filter(item => !known.has(item.id))]
    total.value = response?.data?.total ?? total.value
    page.value += 1
  }
  catch (error) {
    if (current()) {
      errorMessage.value = errorMessageOf(error)
      loadMoreFailed.value = true
    }
  }
  finally {
    if (current())
      loadingMore.value = false
  }
}

function errorMessageOf(error: unknown) {
  const message = (error as { message?: string })?.message
  if (message && /下架|不存在/.test(message))
    return '该资料已下架或不存在'
  return message || '请检查网络后重试'
}

function search() {
  void reload()
}

function clearKeyword() {
  keyword.value = ''
  void reload()
}

function selectCategory(categoryId: string) {
  activeCategoryId.value = activeCategoryId.value === categoryId ? '' : categoryId
  void reload()
}

// 「全部」同时清空关键词与全部筛选（原独立「重置」chip 与其重复，已合并）。
function resetFilters() {
  keyword.value = ''
  activeCategoryId.value = ''
  activeRegion.value = ''
  activeYear.value = undefined
  void reload()
}

function openFilterSheet() {
  pendingRegion.value = activeRegion.value
  pendingYear.value = activeYear.value
  filterSheetVisible.value = true
}

function togglePendingRegion(region: string) {
  pendingRegion.value = pendingRegion.value === region ? '' : region
}

function togglePendingYear(year: number) {
  pendingYear.value = pendingYear.value === year ? undefined : year
}

function clearPendingFilters() {
  pendingRegion.value = ''
  pendingYear.value = undefined
}

function applyFilters() {
  activeRegion.value = pendingRegion.value
  activeYear.value = pendingYear.value
  filterSheetVisible.value = false
  void reload()
}

function openDetail(item: LibraryDocumentItem) {
  // unibest 路由封装按 name + params 转换（params 最终落到 URL query），
  // 详情页同时兼容 query 与 params 读取
  router.push({ name: 'library-detail', params: { id: item.id } })
}

function fileKind(mimeType: string) {
  return mimeType === 'application/pdf' ? 'PDF' : 'Word'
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
  <view class="app-page library-page box-border min-h-screen">
    <wd-navbar title="公开文库" left-arrow safe-area-inset-top placeholder @click-left="goBack" />

    <view class="">
      <view class="">
        <wd-search
          v-model="keyword"
          placeholder="搜索资料标题"
          hide-cancel
          @search="search"
          @clear="clearKeyword"
        />

        <!-- <view class="library-page__tabs">
          <scroll-view class="library-page__tabs-scroll" scroll-x>
            <view class="library-page__filter-row">
              <view
                class="library-page__chip"
                :class="{ 'is-active': !hasFilter }"
                @click="resetFilters"
              >
                全部
              </view>
              <view
                v-for="category in facets.categories"
                :key="category.id"
                class="library-page__chip"
                :class="{ 'is-active': activeCategoryId === category.id }"
                @click="selectCategory(category.id)"
              >
                {{ category.name }}
              </view>
            </view>
          </scroll-view>
          <view class="library-page__tab-side">
            <view v-if="hasSheetFacets" class="library-page__filter-btn" :class="{ 'is-active': hasSheetFilter }" @click="openFilterSheet">
              <wd-icon name="filter" size="26rpx" />
              <text>筛选</text>
              <view v-if="hasSheetFilter" class="library-page__filter-dot" />
            </view>
            <text v-if="status === 'success'" class="library-page__count">
              {{ total }} 份
            </text>
          </view>
        </view> -->
      </view>
    </view>

    <view class="library-page__body !mt-3">
      <view v-if="status === 'loading'" class="library-page__state">
        <wd-loading size="44rpx" color="var(--app-action-primary)" />
        <text class="app-muted mt-3 text-3">
          正在加载公开资料
        </text>
      </view>

      <view v-else-if="status === 'error'" class="library-page__state">
        <wd-icon name="warning" size="52rpx" color="var(--app-danger)" />
        <text class="mt-3 text-3.5 font-medium">
          公开文库加载失败
        </text>
        <text class="app-muted mt-1 text-2.5">
          {{ errorMessage }}
        </text>
        <wd-button size="small" custom-class="mt-4!" @click="reload">
          重新加载
        </wd-button>
      </view>

      <view v-else-if="!items.length" class="library-page__state">
        <wd-empty icon="content" :tip="emptyText" />
      </view>

      <template v-else>
        <view class="library-list">
          <view
            v-for="item in items"
            :key="item.id"
            class="library-row app-pressable"
            @click="openDetail(item)"
          >
            <FileKindIcon :mime-type="item.mimeType" size="30px"/>
            <view class="library-row__main">
              <text class="library-row__title">
                {{ item.title }}
              </text>
              <view class="library-row__meta">
                <text v-if="formatDate(item.publishedAt)">
                  {{ formatDate(item.publishedAt) }}
                </text>
                <text>
                  {{ fileKind(item.mimeType) }}
                </text>
              </view>
            </view>
          </view>
        </view>

        <view class="library-page__more">
          <template v-if="loadingMore">
            <wd-loading size="26rpx" color="var(--app-action-primary)" />
            <text class="library-page__more-text">
              正在加载更多
            </text>
          </template>
          <text v-else-if="loadMoreFailed" class="library-page__more-text is-danger" @click="loadMore">
            加载失败，点击重试
          </text>
          <text v-else-if="canLoadMore" class="library-page__more-text">
            上拉查看更多
          </text>
          <text v-else class="library-page__more-text">
            已显示全部 {{ total }} 份资料
          </text>
        </view>
      </template>
    </view>

    <wd-popup
      v-model="filterSheetVisible"
      position="bottom"
      :z-index="2000"
      custom-class="library-page__sheet"
    >
      <view class="library-sheet">
        <view class="library-sheet__title">
          筛选
        </view>
        <template v-if="facets.regions.length">
          <view class="library-sheet__label">
            地区
          </view>
          <view class="library-sheet__chips">
            <view
              v-for="region in facets.regions"
              :key="`region-${region}`"
              class="library-page__chip"
              :class="{ 'is-active': pendingRegion === region }"
              @click="togglePendingRegion(region)"
            >
              {{ region }}
            </view>
          </view>
        </template>
        <template v-if="facets.years.length">
          <view class="library-sheet__label">
            年份
          </view>
          <view class="library-sheet__chips">
            <view
              v-for="year in facets.years"
              :key="`year-${year}`"
              class="library-page__chip"
              :class="{ 'is-active': pendingYear === year }"
              @click="togglePendingYear(year)"
            >
              {{ year }}
            </view>
          </view>
        </template>
        <view class="library-sheet__actions">
          <wd-button variant="plain" custom-class="library-sheet__btn" @click="clearPendingFilters">
            重置
          </wd-button>
          <wd-button custom-class="library-sheet__btn" @click="applyFilters">
            确定
          </wd-button>
        </view>
      </view>
    </wd-popup>
  </view>
</template>

<style lang="scss" scoped>
.library-page {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  background: var(--app-bg-canvas);
}

.library-page__toolbar {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--app-bg-canvas);
}

.library-page__toolbar-inner {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-2);
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding: var(--app-space-2) var(--app-page-padding);
}

.library-page__tabs {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
}

.library-page__tabs-scroll {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
}

.library-page__filter-row {
  display: inline-flex;
  gap: var(--app-space-1);
}

.library-page__chip {
  flex: none;
  padding: 10rpx 24rpx;
  border: 1px solid var(--app-border-default);
  border-radius: 999rpx;
  background: var(--app-bg-surface);
  color: var(--app-text-secondary);
  font-size: 24rpx;
}

.library-page__chip.is-active {
  border-color: var(--app-action-primary);
  color: var(--app-action-primary);
  background: var(--app-action-primary-soft);
}

.library-page__tab-side {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--app-space-2);
}

.library-page__filter-btn {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 10rpx 20rpx;
  border: 1px solid var(--app-border-default);
  border-radius: 999rpx;
  background: var(--app-bg-surface);
  color: var(--app-text-secondary);
  font-size: 24rpx;
}

.library-page__filter-btn.is-active {
  border-color: var(--app-action-primary);
  color: var(--app-action-primary);
}

.library-page__filter-dot {
  position: absolute;
  top: 8rpx;
  right: 12rpx;
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: var(--app-action-primary);
}

.library-page__count {
  color: var(--app-text-tertiary);
  font-size: 24rpx;
}

.library-page__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding: var(--app-space-1) var(--app-page-padding) var(--app-space-8);
}

.library-page__state {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 120rpx 0;
  text-align: center;
}

.library-list {
  overflow: hidden;
  border-radius: 16rpx;
  background: var(--app-bg-surface);
}

.library-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 24rpx;
}

.library-row + .library-row {
  border-top: 1px solid var(--app-border-default);
}

.library-row__main {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  flex-direction: column;
  gap: 8rpx;
}

.library-row__title {
  overflow: hidden;
  color: var(--app-text-primary);
  font-size: 29rpx;
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-row__meta {
  display: flex;
  align-items: center;
  gap: 12rpx;
  color: var(--app-text-tertiary);
  font-size: 23rpx;
}

.library-page__more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--app-space-1);
  padding: var(--app-space-5) 0 var(--app-space-2);
}

.library-page__more-text {
  color: var(--app-text-tertiary);
  font-size: 24rpx;
}

.library-page__more-text.is-danger {
  color: var(--app-danger);
}

.library-sheet {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-2);
  padding: 32rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
}

.library-sheet__title {
  color: var(--app-text-primary);
  font-size: 32rpx;
  font-weight: 600;
}

.library-sheet__label {
  margin-top: var(--app-space-1);
  color: var(--app-text-tertiary);
  font-size: 24rpx;
}

.library-sheet__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--app-space-1);
}

.library-sheet__actions {
  display: flex;
  gap: var(--app-space-2);
  margin-top: var(--app-space-3);
}

.library-sheet__btn {
  flex: 1 1 0;
}
</style>
