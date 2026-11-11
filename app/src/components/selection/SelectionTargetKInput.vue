<script setup lang="ts">
import type { SelectionComparator } from '@/api/selection-types'

const value = defineModel<string>('value', { default: '' })
const comparator = defineModel<SelectionComparator>('comparator', { default: 'LTE' })
</script>

<template>
  <view class="flex items-center gap-2">
    <text class="selection-chip" :class="{ 'selection-chip--on': comparator === 'LTE' }" @click="comparator = 'LTE'">不超过</text>
    <text class="selection-chip" :class="{ 'selection-chip--on': comparator === 'LT' }" @click="comparator = 'LT'">严格小于</text>
    <wd-input v-model="value" type="digit" placeholder="目标 K" />
  </view>
</template>

<style scoped>
.selection-chip { padding: 10rpx 16rpx; border-radius: 999rpx; background: var(--app-surface-muted, #f4f5f7); font-size: 24rpx; white-space: nowrap; }
.selection-chip--on { background: var(--app-action-primary-soft, #e8f3ff); color: var(--app-action-primary); }
</style>
