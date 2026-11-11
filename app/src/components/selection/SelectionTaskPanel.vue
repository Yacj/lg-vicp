<script setup lang="ts">
import type { SelectionPartCode, SelectionSystemOption, SelectionTaskPatchBody } from '@/api/selection-types'
import type { ApiEnvelope } from '@/api/types'
import { selectionApi } from '@/api/modules/selection'
import { useSelectionTaskStore } from '@/store/selectionTask'
import { currentSelectionAsk, selectionDialoguePartName, selectionKnownLine, selectionQuestion } from '@/utils/selectionDialogue'
import { computed, ref, watch } from 'vue'

const props = defineProps<{ conversationId: string }>()
const store = useSelectionTaskStore()
const toast = useGlobalToast()
const systems = ref<SelectionSystemOption[]>([])
const selectedParts = ref<SelectionPartCode[]>([])
const selectedSystems = ref<string[]>([])
const saving = ref(false)

const task = computed(() => store.task)
const flags = computed(() => ({ comparisonDecided: store.comparisonDecided }))
const ask = computed(() => currentSelectionAsk(task.value, flags.value))
const question = computed(() => store.followUp || selectionQuestion(task.value, flags.value))
const known = computed(() => selectionKnownLine(task.value))
const nearest = computed(() => systems.value.length === 1 ? systems.value[0] : null)

watch(() => props.conversationId, (id) => {
  if (id)
    void store.align(id)
}, { immediate: true })

watch(ask, (value) => {
  if (value.kind === 'system')
    void loadSystems()
}, { immediate: true })

async function loadSystems() {
  const response = await selectionApi.listSystems().send() as ApiEnvelope<{ items: SelectionSystemOption[] }>
  systems.value = response.data?.items ?? []
  if (systems.value.length === 1)
    selectedSystems.value = [systems.value[0].id]
}

function togglePart(part: SelectionPartCode) {
  selectedParts.value = selectedParts.value.includes(part)
    ? selectedParts.value.filter(item => item !== part)
    : [...selectedParts.value, part]
}

function toggleSystem(id: string) {
  selectedSystems.value = selectedSystems.value.includes(id)
    ? selectedSystems.value.filter(item => item !== id)
    : [...selectedSystems.value, id]
}

async function saveSystems() {
  const parts = selectedParts.value.length ? selectedParts.value : ['EXTERNAL_WALL' as const]
  const ids = selectedSystems.value.length ? selectedSystems.value : (nearest.value ? [nearest.value.id] : [])
  if (!ids.length) {
    toast.error('请点选要设计的系统')
    return
  }
  saving.value = true
  try {
    const patch: Omit<SelectionTaskPatchBody, 'expectedRevision'> = {
      parts: parts.map(applicationPart => ({ applicationPart, systemScope: ids })),
    }
    await store.patch(patch)
  }
  catch (error) {
    toast.error(error instanceof Error ? error.message : '体系没有保存')
    await store.align(props.conversationId)
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <view class="selection-dialogue">
    <text v-if="known" class="selection-dialogue__known">已记下 {{ known }}</text>
    <text class="selection-dialogue__ask">{{ question }}</text>
    <template v-if="ask.kind === 'system'">
      <view class="selection-dialogue__choices">
        <text
          class="selection-chip"
          :class="{ 'selection-chip--on': selectedParts.includes('EXTERNAL_WALL') }"
          @click="togglePart('EXTERNAL_WALL')"
        >
          墙体
        </text>
        <text
          class="selection-chip"
          :class="{ 'selection-chip--on': selectedParts.includes('ROOF') }"
          @click="togglePart('ROOF')"
        >
          屋面
        </text>
        <text
          v-for="item in systems"
          :key="item.id"
          class="selection-chip"
          :class="{ 'selection-chip--on': selectedSystems.includes(item.id) }"
          @click="toggleSystem(item.id)"
        >
          {{ item.name }}
        </text>
      </view>
      <text v-if="nearest" class="selection-dialogue__hint">
        已发布体系只有「{{ nearest.name }}」。没有指定的话就用它，点一下确认。
      </text>
      <text v-else-if="!systems.length" class="selection-dialogue__hint">这个部位还没有已发布体系。</text>
      <wd-button size="small" :loading="saving" @click="saveSystems">
        {{ nearest && selectedSystems.length === 1 ? `确认用${nearest.name}` : '就用这些系统' }}
      </wd-button>
    </template>
    <text v-else-if="ask.kind === 'recommend'" class="selection-dialogue__hint">
      {{ selectionDialoguePartName('EXTERNAL_WALL') }}和屋面的型号在下面的推荐里点选。优先推荐数字越大越优先。
    </text>
  </view>
</template>

<style scoped>
.selection-dialogue {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-bottom: 16rpx;
}
.selection-dialogue__known {
  font-size: 22rpx;
  color: var(--app-text-tertiary);
}
.selection-dialogue__ask {
  font-size: 28rpx;
  line-height: 44rpx;
  color: var(--app-text-primary);
}
.selection-dialogue__choices {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}
.selection-chip {
  padding: 10rpx 18rpx;
  border-radius: 999rpx;
  background: var(--app-surface-muted, #f4f5f7);
  font-size: 24rpx;
}
.selection-chip--on {
  background: var(--app-action-primary-soft, #e8f3ff);
  color: var(--app-action-primary);
}
.selection-dialogue__hint {
  font-size: 22rpx;
  color: var(--app-text-tertiary);
}
</style>
