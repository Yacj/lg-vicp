<script setup lang="ts">
import { useKeyboardInset } from '@/composables/useKeyboardVisibility'
import { getPlatformInfo, isWechatMiniProgram } from '@/services/platform'

const props = defineProps<{
  viewportHeight: number
  contentHeight: number
}>()

const docked = isWechatMiniProgram()
const keyboardHeight = useKeyboardInset()

function restingBottom() {
  return 50 + getPlatformInfo().safeAreaBottom
}

const spacerStyle = computed(() => {
  if (!docked || keyboardHeight.value <= 0 || props.viewportHeight <= 0 || props.contentHeight <= 0)
    return { height: '0px' }
  const lift = Math.max(0, keyboardHeight.value - restingBottom())
  const gap = Math.max(0, props.viewportHeight - props.contentHeight)
  return { height: `${Math.max(0, lift - gap)}px` }
})
</script>

<template>
  <view class="ai-keyboard-spacer" :style="spacerStyle" />
</template>

<style scoped lang="scss">
.ai-keyboard-spacer {
  width: 100%;
}
</style>
