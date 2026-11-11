<script setup lang="ts">
import type { SelectionBuildingType } from '@/api/selection-types'

defineProps<{ value?: SelectionBuildingType | null }>()
const emit = defineEmits<{ select: [value: SelectionBuildingType] }>()
</script>

<template>
  <view class="flex gap-2">
    <text class="selection-chip" :class="{ 'selection-chip--on': value === 'RESIDENTIAL' }" @click="emit('select', 'RESIDENTIAL')">居住建筑</text>
    <text class="selection-chip" :class="{ 'selection-chip--on': value === 'PUBLIC' }" @click="emit('select', 'PUBLIC')">公共建筑</text>
  </view>
</template>

<style scoped>
.selection-chip { padding: 10rpx 20rpx; border-radius: 999rpx; background: var(--app-surface-muted, #f4f5f7); font-size: 24rpx; }
.selection-chip--on { background: var(--app-action-primary-soft, #e8f3ff); color: var(--app-action-primary); }
</style>
