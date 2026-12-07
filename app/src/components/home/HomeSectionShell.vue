<script setup lang="ts">
import type { SectionStatus } from '@/composables/useAsyncSection'

type SkeletonBlock = number | Record<string, string | number> | Array<Record<string, string | number>>

withDefaults(defineProps<{
  title: string
  status: SectionStatus
  empty?: boolean
  emptyTip?: string
  moreLabel?: string
  skeletonRowCol?: SkeletonBlock[]
}>(), {
  empty: false,
  emptyTip: '暂无内容',
  moreLabel: '全部',
  skeletonRowCol: () => [{ width: '40%' }, 1, { width: '60%' }],
})

const emit = defineEmits<{
  more: []
  retry: []
}>()
</script>

<template>
  <view class="home-section">
    <view class="home-section__header flex items-center justify-between">
      <view class="app-section-title">
        {{ title }}
      </view>
      <view v-if="moreLabel" class="app-section-more flex items-center gap-0.5" @click="emit('more')">
        <text>{{ moreLabel }}</text>
        <wd-icon name="right" size="22rpx" />
      </view>
    </view>
    <AppEmpty v-if="status === 'error'" tip="暂无内容" />
    <view v-else-if="empty" class="home-section__state">
      <slot name="empty">
        <AppEmpty :tip="emptyTip" />
      </slot>
    </view>

    <slot v-else />
  </view>
</template>

<style lang="scss" scoped>
.home-section {
  overflow: hidden;

  border-radius: var(--app-radius-sm);
  background: var(--app-bg-surface);
}

.home-section__header {
  min-height: 82rpx;
  padding: 20rpx 28rpx 12rpx;
}

.home-section__state {
  background: var(--app-bg-surface);
}
</style>
