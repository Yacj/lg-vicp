<script setup lang="ts">
import type { SolutionCandidate } from '@/api/solution-types'
import { computed } from 'vue'
import { customerCandidateName } from '@/utils/customerDisplay'

const props = defineProps<{
  candidates: SolutionCandidate[]
  selectedIds: string[]
  disabled: boolean
  /** 可勾选的候选；未提供的视为全部可选 */
  selectableIds?: Set<string>
}>()
const emit = defineEmits<{ select: [candidateId: string] }>()

/** 左列编号固定，其余列横向滚动 */
const gridWidth = computed(() => `${210 + 4 * 118}rpx`)

function code(candidate: SolutionCandidate) {
  // 图集里客户认的是构造编号；没有就退回方案名
  return candidate.constructionCode || candidate.schemeName || customerCandidateName(candidate)
}

function name(candidate: SolutionCandidate) {
  return candidate.productName || candidate.systemName || ''
}

function num(value: number | null | undefined, digits: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'
}

function isSelected(candidate: SolutionCandidate) {
  return props.selectedIds.includes(candidate.candidateId)
}

function selectable(candidate: SolutionCandidate) {
  return !props.selectableIds || props.selectableIds.has(candidate.candidateId)
}

function pick(candidate: SolutionCandidate) {
  if (props.disabled || isSelected(candidate) || !selectable(candidate))
    return
  emit('select', candidate.candidateId)
}
</script>

<template>
  <view class="cand-table">
    <scroll-view scroll-x class="cand-table__scroll" :show-scrollbar="false">
      <view class="cand-table__grid" :style="{ width: gridWidth }">
        <!-- 表头照图集原表：编号 / 厚度 / 热阻 / 外墙主断面(传热阻 R · 传热系数 K) -->
        <view class="cand-table__row cand-table__row--head cand-table__row--group">
          <text class="cand-table__cell cand-table__cell--first cand-table__cell--head" />
          <text class="cand-table__cell cand-table__cell--head" />
          <text class="cand-table__cell cand-table__cell--head">热阻</text>
          <text class="cand-table__cell cand-table__cell--head cand-table__cell--span">外墙主断面</text>
        </view>
        <view class="cand-table__row cand-table__row--head">
          <text class="cand-table__cell cand-table__cell--first cand-table__cell--head">选择 / 编号</text>
          <text class="cand-table__cell cand-table__cell--head">厚度</text>
          <text class="cand-table__cell cand-table__cell--head">（m²·K)/W</text>
          <text class="cand-table__cell cand-table__cell--head">传热阻 R</text>
          <text class="cand-table__cell cand-table__cell--head cand-table__cell--hl">传热系数 K</text>
        </view>

        <view
          v-for="(candidate, index) in candidates"
          :key="candidate.candidateId"
          class="cand-table__row"
          :class="{
            'cand-table__row--selected': isSelected(candidate),
            'cand-table__row--zebra': index % 2 === 1,
          }"
          @click="pick(candidate)"
        >
          <view class="cand-table__cell cand-table__cell--first cand-table__cell--pick">
            <wd-checkbox
              :model-value="isSelected(candidate)"
              :disabled="disabled"
              shape="circle"
              @change="pick(candidate)"
            />
            <view class="cand-table__ident">
              <text class="cand-table__code">{{ code(candidate) }}</text>
              <!-- 体系名和编号相同时不重复显示（图集里编号常直接写在体系名上） -->
              <text v-if="name(candidate) && name(candidate) !== code(candidate)" class="cand-table__sub">{{ name(candidate) }}</text>
            </view>
          </view>
          <text class="cand-table__cell">{{ num(candidate.thicknessMm, 0) }}</text>
          <text class="cand-table__cell">{{ num(candidate.productThermalResistance, 3) }}</text>
          <text class="cand-table__cell">{{ num(candidate.totalThermalResistance, 3) }}</text>
          <text class="cand-table__cell cand-table__cell--hl">{{ num(candidate.kValue, 3) }}</text>
        </view>
      </view>
    </scroll-view>

    <view class="cand-table__foot">
      <text class="app-muted text-2.5">
        厚度为芯材（真空绝热板/保温芯板）厚度；当量口径的保温板总厚（含包覆浆料等）见上方结论。热阻、传热阻 R 为 (m²·K)/W；传热系数 K 为 W/(m²·K)。点行即可选择。
      </text>
    </view>
  </view>
</template>

<style scoped lang="scss">
.cand-table {
  margin-top: var(--app-space-2);
  border: 1px solid var(--app-border-default);
  border-radius: var(--app-radius-sm);
  overflow: hidden;
  background: var(--app-bg-surface);
}
.cand-table__scroll { width: 100%; }
.cand-table__grid { display: flex; flex-direction: column; }
.cand-table__row {
  display: flex;
  align-items: stretch;
  border-top: 1px solid var(--app-border-default);
}
.cand-table__row--head {
  position: sticky;
  top: 88rpx;
  z-index: 3;
  border-top: none;
  background: var(--app-bg-soft);
}
.cand-table__row--group + .cand-table__row--head { top: 126rpx; }
.cand-table__cell--pick {
  display: flex;
  align-items: center;
  gap: 8rpx;
}
.cand-table__ident { min-width: 0; flex: 1; }
.cand-table__row--zebra { background: rgba(0, 0, 0, 0.012); }
.cand-table__row--selected { background: rgba(31, 122, 84, 0.08); }
.cand-table__cell {
  width: 118rpx;
  flex: none;
  padding: 14rpx 8rpx;
  font-size: 22rpx;
  line-height: 1.5;
  text-align: center;
  color: var(--app-text-primary);
}
.cand-table__cell--head {
  font-size: 21rpx;
  color: var(--app-text-secondary);
  font-weight: 500;
}
.cand-table__cell--span {
  width: 236rpx;
  font-weight: 600;
  color: var(--app-text-primary);
}
.cand-table__cell--first {
  position: sticky;
  left: 0;
  z-index: 2;
  width: 210rpx;
  text-align: left;
  background: var(--app-bg-surface);
  border-right: 1px solid var(--app-border-default);
}
.cand-table__row--head .cand-table__cell--first { background: var(--app-bg-soft); }
.cand-table__row--selected .cand-table__cell--first { background: #eef7f2; }
/* 原表里传热系数 K 是重点列，浅绿底 + 深绿字强调 */
.cand-table__cell--hl {
  color: #146b46;
  font-weight: 600;
  background: rgba(31, 122, 84, 0.06);
}
.cand-table__code {
  display: block;
  font-weight: 600;
  font-size: 23rpx;
}
.cand-table__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 19rpx;
  line-height: 1.35;
  color: var(--app-text-secondary);
  /* 编号列只有 210rpx：体系名一整行放不下，以前 ellipsis 把「超低能耗用Y型…」截成看不见，
     客户会以为表格里没有系统名。这里允许折行，最多两行，超出才省略。 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.cand-table__foot {
  padding: 10rpx 16rpx 14rpx;
  border-top: 1px solid var(--app-border-default);
}
</style>
