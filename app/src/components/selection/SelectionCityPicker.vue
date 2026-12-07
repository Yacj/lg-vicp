<script setup lang="ts">
import type { SelectionRegionOption } from '@/api/selection-types'
import type { ApiEnvelope } from '@/api/types'
import { computed, ref } from 'vue'
import { selectionApi } from '@/api/modules/selection'

/**
 * 项目城市选择器：外观是下拉选择框，点击后底部弹出可搜索的城市列表。
 * 以前是「搜索框 + 结果 chip」，看不出这是必填项，也没人知道要先输入才能选。
 */
const props = defineProps<{ regionCode?: string | null, regionName?: string | null }>()
const emit = defineEmits<{ select: [region: SelectionRegionOption] }>()

/** 接口校验 limit 最大 50，超出直接 400 */
const REGION_LIMIT = 50
/** 与主数据里的省份简称一致，用来分批把全部城市拉齐 */
const PROVINCE_NAMES = [
  '北京', '天津', '上海', '重庆',
  '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '山东',
  '河南', '湖北', '湖南', '广东', '广西', '海南',
  '四川', '贵州', '云南', '西藏', '陕西', '甘肃',
  '青海', '宁夏', '新疆',
  '香港', '澳门', '台湾',
]

const visible = ref(false)
const keyword = ref('')
const allItems = ref<SelectionRegionOption[]>([])
const remoteItems = ref<SelectionRegionOption[]>([])
const loading = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined

const currentLabel = computed(() => props.regionName || props.regionCode || '')
/** 标题加搜索栏大约 220rpx，剩下的高度只交给列表 */
const listHeight = computed(() => {
  try {
    const windowHeight = uni.getSystemInfoSync().windowHeight || 667
    const chrome = uni.upx2px(220)
    return `${Math.max(Math.floor(windowHeight * 0.74 - chrome), 240)}px`
  }
  catch {
    return '52vh'
  }
})

function matchesKeyword(item: SelectionRegionOption, keywordText: string) {
  const normalized = keywordText.toLowerCase()
  return item.name.toLowerCase().includes(normalized)
    || (item.shortName ?? '').toLowerCase().includes(normalized)
    || (item.provinceName ?? '').toLowerCase().includes(normalized)
}

function localMatches(keywordText: string) {
  const normalized = keywordText.trim()
  if (!normalized)
    return allItems.value
  return allItems.value.filter(item => matchesKeyword(item, normalized))
}

const shownItems = computed(() => {
  const keywordText = keyword.value.trim()
  if (!keywordText)
    return allItems.value
  const local = localMatches(keywordText)
  return local.length ? local : remoteItems.value
})

const groups = computed(() => {
  const ordered: { province: string, cities: SelectionRegionOption[] }[] = []
  const indexByProvince = new Map<string, number>()
  for (const item of shownItems.value) {
    const province = item.provinceName?.trim() || '其他'
    const index = indexByProvince.get(province)
    if (index == null) {
      indexByProvince.set(province, ordered.length)
      ordered.push({ province, cities: [item] })
    }
    else {
      ordered[index].cities.push(item)
    }
  }
  return ordered.sort((left, right) => {
    const leftRank = PROVINCE_NAMES.indexOf(left.province)
    const rightRank = PROVINCE_NAMES.indexOf(right.province)
    const leftOrder = leftRank === -1 ? PROVINCE_NAMES.length : leftRank
    const rightOrder = rightRank === -1 ? PROVINCE_NAMES.length : rightRank
    return leftOrder - rightOrder || left.province.localeCompare(right.province, 'zh-CN')
  })
})

async function fetchRegions(keywordText: string, limit: number) {
  const response = await selectionApi.searchRegions(keywordText, limit).send() as ApiEnvelope<{ items: SelectionRegionOption[] }>
  return response.data?.items ?? []
}

async function loadAll() {
  if (allItems.value.length || loading.value)
    return
  loading.value = true
  const merged = new Map<string, SelectionRegionOption>()
  const keywords = ['', ...PROVINCE_NAMES]
  let cursor = 0
  async function pullNext() {
    while (cursor < keywords.length) {
      const keywordText = keywords[cursor]
      cursor += 1
      try {
        const result = await fetchRegions(keywordText, REGION_LIMIT)
        for (const item of result)
          merged.set(item.code, item)
      }
      catch {
        // 单个省份失败不影响其余城市
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: 4 }, () => pullNext()))
    allItems.value = [...merged.values()]
  }
  finally {
    loading.value = false
  }
}

async function search() {
  const keywordText = keyword.value.trim()
  if (!keywordText || localMatches(keywordText).length) {
    remoteItems.value = []
    return
  }
  loading.value = true
  try {
    const result = await fetchRegions(keywordText, REGION_LIMIT)
    if (keyword.value.trim() === keywordText)
      remoteItems.value = result
  }
  catch {
    if (keyword.value.trim() === keywordText)
      remoteItems.value = []
  }
  finally {
    loading.value = false
  }
}

function queueSearch() {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }
  searchTimer = setTimeout(() => {
    searchTimer = undefined
    void search()
  }, 260)
}

function open() {
  visible.value = true
  keyword.value = ''
  remoteItems.value = []
  void loadAll()
}

function choose(item: SelectionRegionOption) {
  emit('select', item)
  visible.value = false
}
</script>

<template>
  <view>
    <view class="city-select" :class="{ 'city-select--empty': !currentLabel }" @click="open">
      <text class="city-select__value">
        {{ currentLabel || '请选择项目城市' }}
      </text>
      <wd-icon name="arrow-down" size="26rpx" color="var(--app-text-tertiary)" />
    </view>

    <wd-popup
      v-model="visible"
      position="bottom"
      :z-index="1900"
      custom-style="box-sizing: border-box; display: flex; flex-direction: column; height: 74vh; overflow: hidden; border-radius: 24rpx 24rpx 0 0; background: var(--app-bg-surface);"
    >
      <view class="city-panel">
        <view class="city-panel__head">
          <text class="city-panel__title">
            选择项目城市
          </text>
          <view class="city-panel__close" @click="visible = false">
            <wd-icon name="close" size="28rpx" color="var(--app-text-tertiary)" />
          </view>
        </view>

        <view class="city-panel__search">
          <view class="city-panel__search-field">
            <wd-icon name="search-line" size="28rpx" color="var(--app-text-tertiary)" />
            <wd-input
              v-model="keyword"
              placeholder="搜索城市，例如：杭州"
              clearable
              custom-class="city-search-input"
              @input="queueSearch"
              @confirm="search"
            />
          </view>
        </view>

        <scroll-view scroll-y class="city-panel__list" :style="{ height: listHeight }" :show-scrollbar="false">
          <view class="city-panel__list-inner">
            <view v-if="loading" class="city-panel__hint">
              <wd-loading size="36rpx" color="var(--app-action-primary)" />
            </view>
            <view v-else-if="!groups.length" class="city-panel__hint city-panel__hint--text">
              没有匹配的城市，换个关键词试试
            </view>
            <template v-else>
              <view v-for="group in groups" :key="group.province" class="city-panel__group">
                <text class="city-panel__province">
                  {{ group.province }}
                </text>
                <view
                  v-for="item in group.cities"
                  :key="item.code"
                  class="city-panel__item"
                  :class="{ 'city-panel__item--active': item.code === props.regionCode }"
                  @click="choose(item)"
                >
                  <text class="city-panel__name">
                    {{ item.name }}
                  </text>
                  <wd-icon v-if="item.code === props.regionCode" name="check" size="28rpx" color="var(--app-action-primary)" />
                </view>
              </view>
            </template>
          </view>
        </scroll-view>
      </view>
    </wd-popup>
  </view>
</template>

<style scoped>
.city-select {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  height: 80rpx;
  padding: 0 24rpx;
  border-radius: var(--app-radius-md, 12rpx);
  background: var(--app-bg-drawer, #f7f8fa);
  transition: opacity var(--app-transition-fast, 0.15s) ease;
}

.city-select:active {
  opacity: 0.75;
}

.city-select__value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 28rpx;
  color: var(--app-text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.city-select--empty .city-select__value {
  color: var(--app-text-tertiary);
}

.city-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: var(--app-bg-surface);
}

.city-panel__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx 12rpx;
}

.city-panel__title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--app-text-primary);
}

.city-panel__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
}

.city-panel__search {
  flex-shrink: 0;
  padding: 8rpx 24rpx 16rpx;
}

.city-panel__search-field {
  display: flex;
  align-items: center;
  gap: 12rpx;
  height: 78rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: var(--app-bg-drawer, #f7f8fa);
}

.city-panel__search-field :deep(.city-search-input) {
  flex: 1;
  min-width: 0;
  padding: 0;
  background: transparent;
}

.city-panel__list {
  flex: 1 1 0px;
  min-height: 0;
}

.city-panel__list-inner {
  padding: 0 12rpx calc(24rpx + env(safe-area-inset-bottom));
}

.city-panel__group + .city-panel__group {
  margin-top: 8rpx;
}

.city-panel__province {
  display: block;
  padding: 16rpx 20rpx 4rpx;
  font-size: 24rpx;
  font-weight: 600;
  line-height: 36rpx;
  color: var(--app-text-tertiary);
}

.city-panel__hint {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 64rpx 0;
}

.city-panel__hint--text {
  font-size: 26rpx;
  color: var(--app-text-tertiary);
}

.city-panel__item {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-left: 12rpx;
  padding: 22rpx 20rpx 22rpx 28rpx;
  border-radius: var(--app-radius-md, 12rpx);
}

.city-panel__item:active {
  background: var(--app-bg-drawer, #f7f8fa);
}

.city-panel__item--active {
  background: var(--app-action-primary-soft, #e8f3ff);
}

.city-panel__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 30rpx;
  color: var(--app-text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
