<script setup lang="ts">
import type { MaterialComparisonPayload } from '@/api/material-comparison-types'
import AiMaterialComparisonCard from '@/components/ai/AiMaterialComparisonCard.vue'
import { materialComparisonCards, materialComparisonSharedNotes } from '@/utils/materialComparison'

const props = defineProps<{
  comparison: MaterialComparisonPayload
}>()

/**
 * 客户选了几套体系就出几张表。
 *
 * 每张表都要带自己的「基准固定热阻」，但「同样做到 K≤0.30…」这句引导、
 * 以及「仅对比保温层厚度…」这两段备注是共用的——以前每张表都重复一遍，
 * 两张表就是两大段一模一样的字，客户看着很吵。现在引导只在第一张表前说一次，
 * 固定热阻压成每张表上方一行小字，其余备注整组表下方统一说一次。
 */
const cards = computed(() => materialComparisonCards(props.comparison))
const sharedNotes = computed(() => (cards.value.length > 1 ? materialComparisonSharedNotes(cards.value) : []))
</script>

<template>
  <view>
    <AiMaterialComparisonCard
      v-if="cards.length === 1 && cards[0]"
      :comparison="cards[0]"
    />

    <template v-else>
      <view class="ai-material-compare__intro app-muted text-2.5 leading-4.5">
        同样做到 K≤{{ cards[0]?.targetK?.toFixed(2) ?? '—' }}，各材料需要的保温层厚度对比
      </view>
      <AiMaterialComparisonCard
        v-for="(card, index) in cards"
        :key="`material-compare-${index}`"
        :class="index > 0 ? 'mt-3' : 'mt-2'"
        :comparison="card"
        :show-intro="false"
        :show-notes="false"
        show-resistance-caption
      />
      <view v-if="sharedNotes.length" class="app-tertiary mt-2 text-2.5 leading-4.5">
        <text v-for="(note, index) in sharedNotes" :key="`shared-note-${index}`" class="ai-material-compare__note">
          {{ note }}
        </text>
      </view>
    </template>
  </view>
</template>

<style scoped>
.ai-material-compare__note {
  display: block;
}
</style>
