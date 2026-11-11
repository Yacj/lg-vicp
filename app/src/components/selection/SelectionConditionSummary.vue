<script setup lang="ts">
import type { SelectionTaskView } from '@/api/selection-types'
import { selectionPartLabel } from '@/utils/selectionTask'
import { computed } from 'vue'

const props = defineProps<{ task: SelectionTaskView | null, followUp?: string }>()
const lines = computed(() => {
  const task = props.task
  if (!task)
    return []
  const city = task.regionResolution === 'RESOLVED' ? (task.regionName || task.regionCode || '已选城市') : '城市未定'
  const type = task.buildingType === 'RESIDENTIAL' ? '居住建筑' : task.buildingType === 'PUBLIC' ? '公共建筑' : '建筑类型未定'
  const parts = task.parts.map(part => {
    const k = part.targetK == null ? 'K 未填' : `${part.targetKComparator === 'LT' ? '<' : '≤'} ${part.targetK}`
    return `${selectionPartLabel(part.applicationPart)} ${k}`
  })
  return [city, type, parts.join('、') || '还没有部位', task.comparisonRequested ? '需要和传统材料对比' : '暂不对比']
})
</script>

<template>
  <view class="selection-summary">
    <text v-for="line in lines" :key="line" class="selection-summary__line">{{ line }}</text>
    <text v-if="followUp" class="selection-summary__ask">{{ followUp }}</text>
    <text v-else-if="task?.progress.nextMissingFields[0]" class="selection-summary__ask">
      {{ task.progress.nextMissingFields[0].reason }}
    </text>
  </view>
</template>

<style scoped>
.selection-summary { display: flex; flex-direction: column; gap: 6rpx; }
.selection-summary__line { font-size: 24rpx; color: var(--app-text-secondary); }
.selection-summary__ask { font-size: 24rpx; color: var(--app-action-primary); }
</style>
