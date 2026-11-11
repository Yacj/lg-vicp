<script setup lang="ts">
import type { SelectionPartCode } from '@/api/selection-types'
import { selectionPartLabel } from '@/utils/selectionTask'

defineProps<{ value: SelectionPartCode, enabled: SelectionPartCode[] }>()
const emit = defineEmits<{ select: [value: SelectionPartCode] }>()
const parts: SelectionPartCode[] = ['EXTERNAL_WALL', 'ROOF']
</script>

<template>
  <view class="flex gap-2">
    <text
      v-for="part in parts"
      :key="part"
      class="selection-chip"
      :class="{ 'selection-chip--on': value === part, 'selection-chip--muted': !enabled.includes(part) }"
      @click="emit('select', part)"
    >
      {{ selectionPartLabel(part) }}
    </text>
  </view>
</template>

<style scoped>
.selection-chip { padding: 10rpx 20rpx; border-radius: 999rpx; background: var(--app-surface-muted, #f4f5f7); font-size: 24rpx; }
.selection-chip--on { background: var(--app-action-primary-soft, #e8f3ff); color: var(--app-action-primary); }
.selection-chip--muted { opacity: 0.72; }
</style>
