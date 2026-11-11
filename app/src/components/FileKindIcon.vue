<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ mimeType?: string | null, size?: string }>(), {
  mimeType: '',
  size: '72rpx',
})

const kind = computed(() => {
  const mime = (props.mimeType || '').toLowerCase()
  if (mime.includes('pdf'))
    return 'pdf'
  if (mime.includes('wordprocessingml') || mime.includes('msword'))
    return 'word'
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel'))
    return 'excel'
  if (mime.includes('presentationml') || mime.includes('ms-powerpoint'))
    return 'ppt'
  return 'default'
})
</script>

<template>
  <image
    class="file-kind-icon"
    :src="`/static/icons/file-${kind}.svg`"
    :style="{ width: size, height: `calc(${size} * 1.25)` }"
    mode="aspectFit"
  />
</template>

<style lang="scss" scoped>
.file-kind-icon {
  flex: none;
}
</style>
