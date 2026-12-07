<script setup lang="ts">
import type { SystemChoiceOption } from '@/api/types'

const props = withDefaults(defineProps<{
  options: SystemChoiceOption[]
  /** 流式生成中不允许点，避免重复发消息 */
  disabled?: boolean
  /** 系统已经选过了（含历史消息）：整组锁死，等客户明确说换系统才会出新卡 */
  locked?: boolean
  /** 任务里已经选定的系统名：从历史记录进来时要把它们勾回去 */
  selectedNames?: string[]
}>(), { disabled: false, locked: false, selectedNames: () => [] })

const emit = defineEmits<{ select: [label: string] }>()

/**
 * 客户点过哪些就锁住，避免连点重复发消息。
 * 这里只记本地状态：服务端确认后会重新出一轮，卡片随之变成历史消息。
 */
const pickedKeys = ref<string[]>([])
const submitted = ref(false)

/**
 * 历史消息里的卡片要回显当初选了什么。
 * 任务里存的是完整系统名（「I型VICP薄抹灰…」），卡片上是族名（「VICP薄抹灰…」），
 * 所以按「族名是系统名的子串」匹配，并取最长的那条，
 * 否则「VICP薄抹灰外保温系统」会把「超低能耗建筑用VICP薄抹灰…」也一起勾上。
 */
/** 上次用过的「已选系统名」：只在它真的变化时重算，避免 options 更新时把客户的手选清掉 */
let lastAppliedNames = "\u0000"

watch(() => [props.options, props.selectedNames] as const, () => {
  const names = props.selectedNames ?? []
  const signature = names.join("|")
  if (signature === lastAppliedNames) return
  lastAppliedNames = signature
  // 切到没有选型任务的会话时，把上一次的勾选清掉，别让新卡片顶着旧选择
  if (!names.length) {
    pickedKeys.value = []
    return
  }
  const keys = new Set<string>()
  for (const name of names) {
    const hit = [...props.options]
      .filter(option => name.includes(option.label))
      .sort((left, right) => right.label.length - left.label.length)[0]
    if (hit) keys.add(hit.key)
  }
  if (keys.size) pickedKeys.value = [...keys]
}, { immediate: true, deep: true })

const lockedAll = computed(() => props.disabled || props.locked || submitted.value)
const pickedLabels = computed(() => props.options.filter(item => pickedKeys.value.includes(item.key)).map(item => item.label))

function isPicked(option: SystemChoiceOption) {
  return pickedKeys.value.includes(option.key)
}

function pick(option: SystemChoiceOption) {
  if (lockedAll.value) return
  if (isPicked(option)) {
    pickedKeys.value = pickedKeys.value.filter(key => key !== option.key)
    return
  }
  pickedKeys.value = [...pickedKeys.value, option.key]
}

/** 多选用顿号连成一句话发出去，后端本来就按「A、B」解析成多套体系 */
function submit() {
  if (lockedAll.value || !pickedLabels.value.length) return
  submitted.value = true
  emit('select', pickedLabels.value.join('、'))
}

/** 客户是专业的，一条列表全给出来就行，不按外墙/屋面分组 */
const items = computed(() => props.options)
</script>

<template>
  <view class="ai-system-choice">
    <view class="ai-system-choice__head">
      <text class="ai-system-choice__title">选择系统</text>
      <text class="ai-system-choice__sub">可多选</text>
    </view>

    <view class="ai-system-choice__list">
      <view
        v-for="option in items"
        :key="option.key"
        class="ai-system-choice__item"
        :class="[
          isPicked(option) ? 'ai-system-choice__item--picked' : '',
          lockedAll ? 'ai-system-choice__item--disabled' : '',
        ]"
        :hover-class="lockedAll ? '' : 'ai-system-choice__item--hover'"
        :hover-stay-time="80"
        @tap="pick(option)"
      >
        <view class="ai-system-choice__text">
          <text class="ai-system-choice__name">{{ option.label }}</text>
        </view>
        <view class="ai-system-choice__radio" :class="{ 'ai-system-choice__radio--on': isPicked(option) }">
          <text v-if="isPicked(option)" class="ai-system-choice__tick">✓</text>
        </view>
      </view>
    </view>
    <view v-if="!lockedAll" class="ai-system-choice__actions">
      <view
        class="ai-system-choice__confirm"
        :class="{ 'ai-system-choice__confirm--disabled': !pickedKeys.length }"
        @tap="submit"
      >
        {{ pickedKeys.length > 1 ? `用这 ${pickedKeys.length} 套一起算` : pickedKeys.length ? '用这 1 套算' : '选一套（或几套）' }}
      </view>
    </view>
    <!-- 锁住但不解释，客户只会觉得“点不动”；给一句能走的路 -->
    <view v-if="lockedAll && !submitted" class="ai-system-choice__locked-note">
      <text>要换一套？说一句「换个系统」就行</text>
    </view>
  </view>
</template>

<style scoped>
.ai-system-choice {
  padding: 22rpx 20rpx 12rpx;
  border: 1rpx solid rgba(31, 31, 31, 0.05);
  border-radius: 20rpx;
  /* 浅底托白卡：外层再白就会和每一项糊成一片，看着发灰 */
  background: #f6f8fc;
}
.ai-system-choice__head {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  padding-bottom: 10rpx;
}
.ai-system-choice__title {
  font-size: 28rpx;
  font-weight: 600;
  color: var(--app-text-primary, #1f1f1f);
}
.ai-system-choice__list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-top: 14rpx;
}
.ai-system-choice__item {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 22rpx;
  border: 1rpx solid rgba(31, 31, 31, 0.07);
  border-radius: 16rpx;
  background: #fff;
  box-shadow: 0 2rpx 8rpx rgba(20, 43, 69, 0.05);
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}
.ai-system-choice__item--hover {
  border-color: rgba(47, 107, 255, 0.42);
  background: #f7f9ff;
  box-shadow: 0 4rpx 14rpx rgba(47, 107, 255, 0.12);
}
.ai-system-choice__item--picked {
  border-color: var(--app-action-primary, #2f6bff);
  background: var(--app-action-primary-soft, #eef3ff);
}
/* 选完就锁住：不再有 hover 反馈，颜色压下去，客户不会以为还能再点一次 */
.ai-system-choice__item--disabled {
  opacity: 0.55;
  box-shadow: none;
}
.ai-system-choice__text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4rpx;
}
.ai-system-choice__name {
  font-size: 28rpx;
  font-weight: 500;
  line-height: 1.35;
  color: var(--app-text-primary, #1f1f1f);
  word-break: break-word;
}
.ai-system-choice__radio {
  display: flex;
  width: 34rpx;
  height: 34rpx;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1rpx solid rgba(31, 31, 31, 0.18);
  border-radius: 50%;
  background: #fff;
}
.ai-system-choice__radio--on {
  border-color: var(--app-action-primary, #2f6bff);
  background: var(--app-action-primary, #2f6bff);
}
.ai-system-choice__tick {
  font-size: 22rpx;
  line-height: 1;
  color: #fff;
}
.ai-system-choice__actions { padding: 14rpx 2rpx 6rpx; }
.ai-system-choice__confirm { display: flex; align-items: center; justify-content: center; height: 74rpx; border-radius: 16rpx; background: var(--app-action-primary, #2f6bff); color: #fff; font-size: 27rpx; font-weight: 500; }
.ai-system-choice__confirm--disabled { background: rgba(47, 107, 255, 0.35); }
.ai-system-choice__sub { font-size: 21rpx; color: #98a0ac; }
.ai-system-choice__locked-note {
  padding: 12rpx 4rpx 4rpx;
  font-size: 21rpx;
  color: #a2a8b3;
}
.ai-system-choice__actions { padding: 14rpx 2rpx 6rpx; }
.ai-system-choice__confirm { display: flex; align-items: center; justify-content: center; height: 74rpx; border-radius: 16rpx; background: var(--app-action-primary, #2f6bff); color: #fff; font-size: 27rpx; font-weight: 500; }
.ai-system-choice__confirm--disabled { background: rgba(47, 107, 255, 0.35); }
.ai-system-choice__sub { font-size: 21rpx; color: #98a0ac; }
.ai-system-choice__locked-note {
  padding: 12rpx 4rpx 4rpx;
  font-size: 21rpx;
  color: #a2a8b3;
}
</style>
