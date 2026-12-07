<script setup lang="ts">
import type { MaterialComparisonPayload } from '@/api/material-comparison-types'

const props = withDefaults(defineProps<{
  comparison: MaterialComparisonPayload
  /** 多套体系并排时，引导语只在第一张表前说一次 */
  showIntro?: boolean
  /** 备注同理：要么整组表下方统一说一次，要么由外层组件渲染 */
  showNotes?: boolean
  /** 多表模式下用一行小字标出这张表自己的基准固定热阻，替代重复的整段备注 */
  showResistanceCaption?: boolean
}>(), {
  showIntro: true,
  showNotes: true,
  showResistanceCaption: false
})

/** 首列参数名 160rpx + 每个材料列 200rpx，横向滚动 */
const gridWidth = computed(() => `${160 + (props.comparison.materials.length + 1) * 200}rpx`)

function formatNumber(value: number | null, digits = 3) {
  if (value == null || !Number.isFinite(value))
    return '—'
  return value.toFixed(digits)
}

function formatK(value: number) {
  return value.toFixed(2)
}

/**
 * VICP 列在某个目标 K 下的厚度。
 *
 * 推荐档位的厚度是实测值，不是反算出来的：只有当该档位的 K 已经满足这个目标时，
 * 才能说「这一档就够」；比它更严的目标不做推算，避免把实测数当成本算结果。
 */
function vicpThickness(targetK: number) {
  const vicp = props.comparison.vicp
  if (!vicp)
    return '—'
  // 先看这套系统在该档需要的厚度，再和客户指定的档位比较：
  // 指 45mm 就用 45mm 当基准，更严的档位如实说「需 XXmm」，而不是一律显示「—」
  const need = vicp.thicknessAtTargets?.find(item => Math.abs(item.targetK - targetK) < 1e-9)
  const spec = vicp.thicknessMm
  if (need?.thicknessMm != null) {
    if (spec >= need.thicknessMm)
      return `${spec}mm（达标）`
    return `需 ${need.thicknessMm}mm`
  }
  if (targetK + 1e-9 < vicp.kValue)
    return '—'
  return `${vicp.thicknessMm}mm（实测）`
}

/** 热固复合这类倍数本身是区间的材料，显示成「132~159mm」 */
function materialThickness(thickness: { thicknessMm: number | null, thicknessMaxMm?: number | null, reason: string }) {
  if (thickness.thicknessMm != null) {
    const max = thickness.thicknessMaxMm ?? null
    return max != null && max > thickness.thicknessMm ? `${thickness.thicknessMm}~${max}mm` : `${thickness.thicknessMm}mm`
  }
  return thickness.reason === 'NO_LAMBDA' ? '缺导热系数' : '达不到'
}

/** 材料厚度代号：优先用后端给的，缺了就按对比表固定映射兜底 */
const MATERIAL_CODES: Record<string, string> = {
  岩棉板: 'H2',
  '热固复合聚苯板（G型）': 'H3',
  '石墨模塑聚苯板（GEPS）': 'H4',
  '挤塑聚苯板（XPS）': 'H5',
  硬泡聚氨酯保温板: 'H6'
}
function materialThicknessCode(material: { name: string, thicknessCode?: string | null }) {
  if (material.thicknessCode) return material.thicknessCode
  const hit = Object.entries(MATERIAL_CODES).find(([name]) => material.name.includes(name.slice(0, 4)))
  return hit?.[1] ?? '—'
}


/** VICP 的厚度代号：对比表按 λ≤0.005（H05）与 ≤0.008（H08）两档给倍数 */
const vicpThicknessCode = computed(() => {
  const lambda = props.comparison?.vicp?.lambda ?? null
  if (lambda == null) return 'H05'
  return lambda >= 0.0075 ? 'H08' : 'H05'
})
</script>

<template>
  <view class="ai-material-compare">
    <view v-if="showIntro" class="ai-material-compare__intro app-muted text-2.5 leading-4.5">
      同样做到 K≤{{ formatK(comparison.targetK) }}，各材料需要的保温层厚度对比
    </view>
    <view
      v-else-if="showResistanceCaption && comparison.fixedResistance != null"
      class="ai-material-compare__caption app-tertiary text-2.5 leading-4.5"
    >
      基准固定热阻 {{ formatNumber(comparison.fixedResistance) }} (m²·K)/W
    </view>

    <scroll-view scroll-x class="ai-material-compare__scroll mt-2" :show-scrollbar="false">
      <view class="ai-material-compare__grid" :style="{ width: gridWidth }">
        <view class="ai-material-compare__row ai-material-compare__row--head">
          <text class="ai-material-compare__label">
            对比项
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            {{ comparison.vicp?.name || 'VICP' }}
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`head-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ material.name }}
          </text>
        </view>

        <view class="ai-material-compare__row">
          <text class="ai-material-compare__label">
            导热系数 λ
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            {{ formatNumber(comparison.vicp?.lambda ?? null) }}
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`lambda-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ formatNumber(material.thermalConductivity) }}
          </text>
        </view>

        <view class="ai-material-compare__row">
          <text class="ai-material-compare__label">
            同标准厚度比
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            —
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`level-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ material.thicknessRatioVsVicp || material.level || '—' }}
          </text>
        </view>

        <view class="ai-material-compare__row">
          <text class="ai-material-compare__label">
            防火等级
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            {{ comparison.vicp?.combustionGrade || '—' }}
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`fire-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ material.combustionGrade || '—' }}
          </text>
        </view>

        <view class="ai-material-compare__row">
          <text class="ai-material-compare__label">
            厚度代号
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            {{ vicpThicknessCode }}
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`options-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ materialThicknessCode(material) }}
          </text>
        </view>

        <view
          v-for="targetK in comparison.targets"
          :key="`k-${targetK}`"
          class="ai-material-compare__row"
        >
          <text class="ai-material-compare__label">
            K≤{{ formatK(targetK) }} 需厚度
          </text>
          <text class="ai-material-compare__cell ai-material-compare__cell--vicp">
            {{ vicpThickness(targetK) }}
          </text>
          <text
            v-for="material in comparison.materials"
            :key="`k-${targetK}-${material.materialId}`"
            class="ai-material-compare__cell"
          >
            {{ materialThickness(material.thicknessAtTargets.find(item => item.targetK === targetK) || { thicknessMm: null, reason: 'NO_LAMBDA' }) }}
          </text>
        </view>
      </view>
    </scroll-view>

    <view v-if="showNotes && comparison.notes.length" class="app-tertiary mt-2 text-2.5 leading-4.5">
      <text v-for="(note, index) in comparison.notes" :key="`note-${index}`" class="ai-material-compare__note">
        {{ note }}
      </text>
    </view>
  </view>
</template>

<style scoped>
.ai-material-compare__scroll {
  width: 100%;
}
.ai-material-compare__grid {
  border-radius: 16rpx;
  border: 1rpx solid var(--app-split, rgba(0, 0, 0, 0.08));
  overflow: hidden;
}
.ai-material-compare__row {
  display: flex;
  align-items: stretch;
  border-top: 1rpx solid var(--app-split, rgba(0, 0, 0, 0.06));
}
.ai-material-compare__row--head {
  border-top: none;
  background: var(--app-fill-weak, rgba(0, 0, 0, 0.03));
}
.ai-material-compare__label {
  width: 160rpx;
  flex: none;
  padding: 12rpx 10rpx;
  font-size: 22rpx;
  color: var(--app-secondary, #666);
  background: var(--app-fill-weak, rgba(0, 0, 0, 0.02));
}
.ai-material-compare__cell {
  width: 200rpx;
  flex: none;
  padding: 12rpx 10rpx;
  font-size: 22rpx;
  text-align: center;
  color: var(--app-primary, #222);
}
.ai-material-compare__cell--vicp {
  background: rgba(31, 122, 84, 0.08);
  color: #146b46;
  font-weight: 500;
  border-inline: 2rpx solid rgba(31, 122, 84, 0.35);
}
.ai-material-compare__caption {
  margin-top: 8rpx;
}
.ai-material-compare__note {
  display: block;
}
</style>
