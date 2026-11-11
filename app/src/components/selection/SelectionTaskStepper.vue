<script setup lang="ts">
import { selectionStepLabels } from '@/utils/selectionTask'

defineProps<{ currentStep: number }>()
</script>

<template>
  <view class="selection-stepper">
    <view
      v-for="(label, index) in selectionStepLabels"
      :key="label"
      class="selection-stepper__item"
      :class="{ 'selection-stepper__item--on': index + 1 <= currentStep }"
    >
      <text class="selection-stepper__index">{{ index + 1 }}</text>
      <text class="selection-stepper__label">{{ label }}</text>
    </view>
  </view>
</template>

<style scoped>
.selection-stepper { display: flex; gap: 8rpx; overflow-x: auto; }
.selection-stepper__item { display: flex; align-items: center; gap: 6rpx; padding: 8rpx 12rpx; border-radius: 999rpx; background: var(--app-surface-muted, #f4f5f7); color: var(--app-text-tertiary); white-space: nowrap; }
.selection-stepper__item--on { background: var(--app-action-primary-soft, #e8f3ff); color: var(--app-action-primary); }
.selection-stepper__index { font-size: 22rpx; }
.selection-stepper__label { font-size: 22rpx; }
</style>
