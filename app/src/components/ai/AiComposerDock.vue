<script setup lang="ts">
</script>

<template>
  <view class="ai-dock">
    <slot />
  </view>
</template>

<style scoped lang="scss">
.ai-dock {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  padding-top: 16rpx;
  padding-bottom: 24rpx;
  background: var(--app-bg-surface);
}
</style>
