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

const visible = ref(false)
const keyword = ref('')
const items = ref<SelectionRegionOption[]>([])
const loading = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined

const currentLabel = computed(() => props.regionName || props.regionCode || '')

async function search() {
  loading.value = true
  try {
    const response = await selectionApi.searchRegions(keyword.value.trim(), 50).send() as ApiEnvelope<{ items: SelectionRegionOption[] }>
    items.value = response.data?.items ?? []
  }
  catch {
    items.value = []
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
  void search()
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
      safe-area-inset-bottom
      :z-index="1900"
      custom-style="max-height: 74vh; border-radius: 24rpx 24rpx 0 0; overflow: hidden;"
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

        <scroll-view scroll-y class="city-panel__list">
          <view v-if="loading" class="city-panel__hint">
            <wd-loading size="36rpx" color="var(--app-action-primary)" />
          </view>
          <view v-else-if="!items.length" class="city-panel__hint city-panel__hint--text">
            没有匹配的城市，换个关键词试试
          </view>
          <view
            v-for="item in items"
            :key="item.code"
            class="city-panel__item"
            :class="{ 'city-panel__item--active': item.code === props.regionCode }"
            @click="choose(item)"
          >
            <text class="city-panel__name">
              {{ item.name }}
            </text>
            <text class="city-panel__meta">
              {{ item.provinceName || '' }}
            </text>
            <wd-icon v-if="item.code === props.regionCode" name="check" size="28rpx" color="var(--app-action-primary)" />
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
  flex-direction: column;
  max-height: 74vh;
  background: var(--app-bg-surface);
}

.city-panel__head {
  display: flex;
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
  flex: 1;
  height: 46vh;
  min-height: 320rpx;
  padding: 0 12rpx 12rpx;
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
  padding: 24rpx 20rpx;
  border-radius: var(--app-radius-md, 12rpx);
}

.city-panel__item:active {
  background: var(--app-bg-drawer, #f7f8fa);
}

.city-panel__item--active {
  background: var(--app-action-primary-soft, #e8f3ff);
}

.city-panel__name {
  font-size: 30rpx;
  color: var(--app-text-primary);
}

.city-panel__meta {
  flex: 1;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}
</style>
