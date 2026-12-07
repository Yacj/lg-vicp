<script setup lang="ts">
import { useKeyboardInset } from '@/composables/useKeyboardVisibility'
import { getPlatformInfo, isWechatMiniProgram } from '@/services/platform'

const props = defineProps<{
  viewportHeight: number
}>()

const docked = isWechatMiniProgram()
const keyboardHeight = useKeyboardInset()
const shift = ref(0)
const instance = getCurrentInstance()

const shiftStyle = computed(() => (
  shift.value > 0 ? { transform: `translateY(-${shift.value}px)` } : {}
))

function restingBottom() {
  return 50 + getPlatformInfo().safeAreaBottom
}

function applyShift() {
  if (!docked || keyboardHeight.value <= 0) {
    shift.value = 0
    return
  }
  const lift = Math.max(0, keyboardHeight.value - restingBottom())
  const heightAtMeasure = keyboardHeight.value
  uni.createSelectorQuery().in(instance?.proxy).select('.ai-message-shift').boundingClientRect((rect) => {
    if (keyboardHeight.value !== heightAtMeasure)
      return
    const contentHeight = rect && !Array.isArray(rect) ? rect.height : 0
    const gap = props.viewportHeight > 0 && contentHeight > 0
      ? Math.max(0, props.viewportHeight - contentHeight)
      : 0
    const overlap = Math.max(0, lift - gap)
    shift.value = overlap > 0 ? overlap + 12 : 0
  }).exec()
}

watch(keyboardHeight, () => {
  nextTick(applyShift)
})
</script>

<template>
  <view class="ai-message-shift" :style="shiftStyle">
    <slot />
  </view>
</template>

<style scoped lang="scss">
.ai-message-shift {
  width: 100%;
}
</style>
