<script setup lang="ts">
defineProps<{
  tip?: string
}>()
</script>

<template>
  <wd-empty :tip="tip">
    <template #image>
      <image class="app-empty__art" src="/static/empty.svg" mode="aspectFit" />
    </template>
    <template v-if="$slots.bottom" #bottom>
      <slot name="bottom" />
    </template>
  </wd-empty>
</template>

<style lang="scss" scoped>
.app-empty__art {
  display: block;
  width: 240rpx;
  height: 180rpx;
}
</style>
