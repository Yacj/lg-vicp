<script setup lang="ts">
import type { AiReferencePage, ReferenceHighlight } from '@/api/reference-page'
import { computed, ref, watch } from 'vue'
import { formatReferenceNumber, hasPageRenderModel, referencePageCitation, referenceSolutions } from '@/utils/referencePage'
import { thermalColumnHeader } from '@/utils/thermalSourceLabels'
import { useSelectionTaskStore } from '@/store/selectionTask'
import ReferencePageViewer from './ReferencePageViewer.vue'

const props = defineProps<{ page: AiReferencePage, anchorPrefix: string }>()
const emit = defineEmits<{ open: [match?: ReferenceHighlight], openTable: [match: ReferenceHighlight | undefined, highlightEnabled: boolean] }>()
const hasTable = computed(() => hasPageRenderModel(props.page.renderModel) && props.page.renderModel.constructions.length > 0)
const solutions = computed(() => referenceSolutions(props.page))
const selected = ref<ReferenceHighlight>()
const sourceColumn = (solution: typeof solutions.value[number], field: 'totalThermalResistance' | 'kValue') => thermalColumnHeader(solution.construction ? [solution.construction] : [], field)
const imageFailed = ref(false)
const selectionTask = useSelectionTaskStore()

/**
 * 推荐档 = 满足目标 K 的最薄一档。
 *
 * 客户只给 K，所以「推荐」只能从 K 反推：这里列出的档位里，
 * K 达标且厚度最小的那条就是他该看的那条，其余收起来，别让 6 行一起挤在屏幕上。
 */
const targetK = computed(() => {
  const values = (selectionTask.task?.parts ?? [])
    .map(part => part.targetK)
    .filter((value): value is number => value != null)
  return values.length ? Math.min(...values) : null
})

/**
 * 每个体系各标一条推荐（满足 K 的最薄档）。
 *
 * 客户口径是「默认推荐 I 型和 II 型」，所以两套体系各自都要有自己那条推荐；
 * 但同一体系挂多个构造时只能出一条，否则会像之前那样「推荐 A1-4，A1-3 也被标」。
 */
const recommendedKeys = computed(() => {
  const limit = targetK.value
  if (limit == null) return [] as string[]
  const bySystem = new Map<string, typeof solutions.value[number]>()
  for (const item of solutions.value) {
    if (item.option.kValue == null || item.option.thicknessMm == null) continue
    if (Number(item.option.kValue) > limit) continue
    const group = item.system || item.title
    const previous = bySystem.get(group)
    if (!previous || Number(item.option.thicknessMm) < Number(previous.option.thicknessMm)) bySystem.set(group, item)
  }
  return [...bySystem.values()].map(item => item.key)
})

const recommendedSolutions = computed(() => solutions.value.filter(item => recommendedKeys.value.includes(item.key)))
const otherSolutions = computed(() => solutions.value.filter(item => !recommendedKeys.value.includes(item.key)))
/** 表格里只给这几条加蓝色：同一体系的其它构造不能跟着点亮 */
const recommendedOptionIds = computed(() => recommendedSolutions.value
  .map(item => item.match?.optionId)
  .filter((id): id is string => Boolean(id)))
/** 没有推荐（历史会话缺 K）时保持原样全部展开，别把内容藏起来 */
const collapsible = computed(() => recommendedSolutions.value.length > 0 && otherSolutions.value.length > 0)
const expanded = ref(false)
const visibleSolutions = computed(() => {
  if (!collapsible.value) return solutions.value
  return expanded.value ? [...recommendedSolutions.value, ...otherSolutions.value] : recommendedSolutions.value
})
const summaryPlateMm = (solution: typeof solutions.value[number]) => {
  const plate = Number(solution.match?.summary?.thicknessMm)
  const core = Number(solution.option.thicknessMm)
  return Number.isFinite(plate) && Number.isFinite(core) && Math.abs(plate - core) > 0.1 ? plate : null
}
watch(() => props.page.page.imageUrl, () => {
  imageFailed.value = false
})
</script>

<template>
  <view class="answer-reference">
    <ReferencePageViewer v-if="hasTable" :page="page" :preferred="selected" :recommended-option-ids="recommendedOptionIds" inline :anchor-prefix="anchorPrefix" @open-source="emit('open', $event)" @open-table="(match, enabled) => emit('openTable', match, enabled)">
      <template #summary>
        <view class="my-3">
          <view
            v-for="solution in visibleSolutions"
            :key="solution.key"
            class="answer-reference__match text-3 leading-6"
            :class="{ 'answer-reference__match--recommended': collapsible && recommendedKeys.includes(solution.key) }"
          >
            <text v-if="collapsible && recommendedKeys.includes(solution.key)" class="answer-reference__badge">推荐</text>
            <text class="font-semibold">
              {{ solution.title }}
            </text><template v-if="summaryPlateMm(solution) != null">：保温板 <text class="font-semibold">
              {{ formatReferenceNumber(summaryPlateMm(solution)) }}mm
            </text>（{{ solution.match?.summary?.productName || '芯材' }} {{ formatReferenceNumber(solution.option.thicknessMm) }}mm）</template><template v-else>：保温厚度 <text class="font-semibold">
              {{ formatReferenceNumber(solution.option.thicknessMm) }}mm
            </text></template>，{{ sourceColumn(solution, 'kValue').label }} <text class="app-primary-text font-semibold">
              {{ formatReferenceNumber(solution.option.kValue, 3) }}
            </text> {{ sourceColumn(solution, 'kValue').unit }}。
          </view>
          <view v-if="collapsible" class="answer-reference__toggle" @click="expanded = !expanded">
            {{ expanded ? '收起其他档位' : `展开其他 ${otherSolutions.length} 个档位` }}
          </view>
        </view>
      </template>
    </ReferencePageViewer>
    <template v-else>
      <image v-if="page.page.imageUrl && !imageFailed" class="answer-reference__image" :src="page.page.imageUrl" mode="aspectFit" @click="emit('open')" @error="imageFailed = true" />
      <view class="app-muted mt-2 text-3">
        {{ imageFailed ? '原页暂未加载成功，请打开参考页重试。' : page.page.imageUrl ? '点击查看完整原页。' : '打开参考页查看完整原文。' }}
      </view>
    </template>
    <view class="answer-reference__citation">
      <view class="app-muted text-2.5 leading-5">
        来源：{{ page.page.documentTitle || '参考资料' }}
      </view>
      <view v-if="page.page.docNumber" class="app-muted text-2.5 leading-5">
        图集号：{{ page.page.docNumber }}
      </view>
      <wd-button v-if="!hasTable" size="small" variant="text" @click="emit('open')">
        查看参考页
      </wd-button>
    </view>
  </view>
</template>

<style scoped lang="scss">
.answer-reference { min-width: 0; margin: var(--app-space-3) 0; }
.answer-reference__match { padding: 8px 0; border-bottom: 1px solid var(--app-border-default); overflow-wrap: anywhere; }
.answer-reference__match--recommended { padding: 10px 12px; border-left: 3px solid var(--app-action-primary); border-radius: var(--app-radius-sm); background: rgba(47, 107, 255, 0.06); }
.answer-reference__badge { display: inline-block; margin-right: 8rpx; padding: 0 8rpx; border-radius: 6rpx; background: var(--app-action-primary); color: #fff; font-size: 11px; line-height: 1.7; }
.answer-reference__toggle { padding: 10px 0 2px; color: var(--app-action-primary); font-size: var(--app-font-size-sm); }
.answer-reference__image { width: 100%; height: 600rpx; background: var(--app-bg-canvas); }
.answer-reference__citation { margin-top: var(--app-space-2); padding: var(--app-space-2) var(--app-space-3); border-left: 2px solid var(--app-border-strong); background: var(--app-bg-canvas); }
</style>
