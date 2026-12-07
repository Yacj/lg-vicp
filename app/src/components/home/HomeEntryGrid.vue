<script setup lang="ts">
export type HomeEntryKey = 'projects' | 'create' | 'thermal' | 'library'

interface HomeEntry {
  key: HomeEntryKey
  label: string
  description: string
  icon: string
  tone: 'primary' | 'energy' | 'ai' | 'warning'
}

const props = defineProps<{
  /** 当前账号明确无创建权限时隐藏「新建项目」入口 */
  hideCreate?: boolean
}>()

const emit = defineEmits<{
  select: [key: HomeEntryKey]
}>()

const baseEntries: HomeEntry[] = [
  { key: 'projects', label: '我的项目', description: '查看与跟进项目', icon: 'i-my-icons-home-projects', tone: 'primary' },
  { key: 'create', label: '新建项目', description: '创建节能项目', icon: 'i-my-icons-home-create', tone: 'energy' },
  { key: 'thermal', label: '传热计算', description: '按厚度算 K 值', icon: 'i-my-icons-home-thermal', tone: 'ai' },
  { key: 'library', label: '公开文库', description: '查阅公开资料', icon: 'i-my-icons-home-library', tone: 'warning' },
]

const entries = computed(() =>
  props.hideCreate ? baseEntries.filter(entry => entry.key !== 'create') : baseEntries,
)
</script>

<template>
  <view class="home-tools grid grid-cols-2">
    <view
      v-for="entry in entries"
      :key="entry.key"
      class="home-tool app-pressable flex items-center"
      :class="`is-${entry.tone}`"
      @click="emit('select', entry.key)"
    >
      <text class="home-tool__glyph shrink-0" :class="[entry.icon, `is-${entry.tone}`]" />
      <view class="min-w-0 flex-1">
        <view class="home-tool__label truncate font-semibold">
          {{ entry.label }}
        </view>
        <view class="home-tool__desc truncate">
          {{ entry.description }}
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.home-tools {
  gap: 16rpx;
}

.home-tool {
  gap: 16rpx;
  min-height: 128rpx;
  padding: 22rpx 20rpx;
  border-radius: var(--app-radius-md);
  background:
    radial-gradient(180rpx 140rpx at 100% 0%, var(--app-bg-soft) 0%, transparent 72%),
    var(--app-bg-surface);
}

.home-tool.is-primary {
  background:
    radial-gradient(180rpx 140rpx at 100% 0%, var(--app-action-primary-soft) 0%, transparent 72%),
    var(--app-bg-surface);
}

.home-tool.is-energy {
  background:
    radial-gradient(180rpx 140rpx at 100% 0%, var(--app-energy-soft) 0%, transparent 72%),
    var(--app-bg-surface);
}

.home-tool.is-ai {
  background:
    radial-gradient(180rpx 140rpx at 100% 0%, var(--app-ai-soft) 0%, transparent 72%),
    var(--app-bg-surface);
}

.home-tool.is-warning {
  background:
    radial-gradient(180rpx 140rpx at 100% 0%, var(--app-warning-soft) 0%, transparent 72%),
    var(--app-bg-surface);
}

.home-tool:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}

.home-tool__glyph {
  font-size: 48rpx;
  color: var(--app-action-primary);
}

.home-tool__glyph.is-energy {
  color: var(--app-energy);
}

.home-tool__glyph.is-ai {
  color: var(--app-ai);
}

.home-tool__glyph.is-warning {
  color: var(--app-warning);
}

.home-tool__label {
  color: var(--app-text-primary);
  font-size: var(--app-font-size-md);
  line-height: 40rpx;
}

.home-tool__desc {
  margin-top: 4rpx;
  color: var(--app-text-tertiary);
  font-size: 24rpx;
  line-height: 32rpx;
}
</style>
