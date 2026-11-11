<script setup lang="ts">
import type { SelectionPartCode, SelectionSystemOption } from '@/api/selection-types'
import type { ApiEnvelope } from '@/api/types'
import { selectionApi } from '@/api/modules/selection'
import { onMounted, ref, watch } from 'vue'

const props = defineProps<{ applicationPart: SelectionPartCode, selectedIds: string[] }>()
const emit = defineEmits<{ change: [ids: string[]] }>()
const items = ref<SelectionSystemOption[]>([])

async function load() {
  const response = await selectionApi.listSystems(props.applicationPart).send() as ApiEnvelope<{ items: SelectionSystemOption[] }>
  items.value = response.data?.items ?? []
}

function toggle(id: string) {
  const next = props.selectedIds.includes(id)
    ? props.selectedIds.filter(item => item !== id)
    : [...props.selectedIds, id]
  emit('change', next)
}

watch(() => props.applicationPart, () => void load())
onMounted(() => void load())
</script>

<template>
  <scroll-view scroll-x class="selection-systems">
    <text
      v-for="item in items"
      :key="item.id"
      class="selection-chip"
      :class="{ 'selection-chip--on': selectedIds.includes(item.id) }"
      @click="toggle(item.id)"
    >
      {{ item.name }}
    </text>
    <text v-if="!items.length" class="selection-empty">这个部位还没有已发布体系</text>
  </scroll-view>
</template>

<style scoped>
.selection-systems { white-space: nowrap; }
.selection-chip { display: inline-block; margin-right: 12rpx; padding: 10rpx 20rpx; border-radius: 999rpx; background: var(--app-surface-muted, #f4f5f7); font-size: 24rpx; }
.selection-chip--on { background: var(--app-action-primary-soft, #e8f3ff); color: var(--app-action-primary); }
.selection-empty { font-size: 24rpx; color: var(--app-text-tertiary); }
</style>
