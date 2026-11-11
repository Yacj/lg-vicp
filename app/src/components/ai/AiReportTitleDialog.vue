<script setup lang="ts">
import { computed, ref, watch } from 'vue'

/**
 * 生成报告前的「报告名称」确认框。
 * 名称先按规则给一个默认值（后端算的），客户想改就直接改，确认后才真正建报告。
 * 以前所有报告都叫「保温系统方案报告」，列表里分不清是哪一份。
 */
const props = defineProps<{
  modelValue: boolean
  suggestion: string
  titleLoading?: boolean
  submitting?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'confirm': [title: string]
}>()

const TITLE_MAX = 60

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value),
})

const title = ref('')
const touched = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      title.value = props.suggestion
      touched.value = false
    }
  },
  { immediate: true },
)

watch(
  () => props.suggestion,
  (value) => {
    // 客户还没动过输入框时，跟着后端算出来的默认值走
    if (!touched.value) {
      title.value = value
    }
  },
  { immediate: true },
)

const trimmed = computed(() => title.value.trim())
const canSubmit = computed(() => Boolean(trimmed.value) && trimmed.value.length <= TITLE_MAX && !props.submitting && !props.titleLoading)

function close() {
  visible.value = false
}

function confirm() {
  if (!canSubmit.value) {
    return
  }
  emit('confirm', trimmed.value)
}
</script>

<template>
  <wd-popup
    v-model="visible"
    position="bottom"
    :z-index="2000"
    :close-on-click-modal="false"
    custom-class="ai-report-title"
    @close="close"
  >
    <view class="ai-report-title__body">
      <view class="ai-report-title__header">
        <text class="ai-report-title__title">
          报告名称
        </text>
        <view class="ai-report-title__close" @click="close">
          <wd-icon name="close" size="32rpx" color="var(--app-text-tertiary)" />
        </view>
      </view>

      <view class="ai-report-title__field">
        <text class="ai-report-title__label">
          名称
        </text>
        <input
          v-model="title"
          class="ai-report-title__input"
          :maxlength="TITLE_MAX"
          placeholder="给这份报告起个名字"
          placeholder-class="ai-report-title__placeholder"
          @input="touched = true"
        >
      </view>

      <view class="ai-report-title__meta">
        <text class="ai-report-title__hint">
          默认按「项目/城市 + 部位 + 体系」生成，可自行修改
        </text>
        <text class="ai-report-title__count" :class="{ 'ai-report-title__count--warn': trimmed.length > TITLE_MAX }">
          {{ trimmed.length }}/{{ TITLE_MAX }}
        </text>
      </view>

      <view v-if="titleLoading" class="ai-report-title__loading">
        正在按当前条件生成名称…
      </view>

      <view class="ai-report-title__actions">
        <button class="ai-report-title__ghost" :disabled="submitting" @click="close">
          取消
        </button>
        <button class="ai-report-title__primary" :disabled="!canSubmit" @click="confirm">
          {{ submitting ? '生成中...' : '生成报告' }}
        </button>
      </view>
    </view>
  </wd-popup>
</template>

<style lang="scss" scoped>
:deep(.ai-report-title) {
  border-radius: 32rpx 32rpx 0 0;
  overflow: hidden;
  background: var(--app-bg-surface);
}

.ai-report-title__body {
  padding: 32rpx;
  padding-bottom: calc(32rpx + env(safe-area-inset-bottom));
}

.ai-report-title__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 28rpx;
}

.ai-report-title__title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--app-text-primary);
}

.ai-report-title__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
}

.ai-report-title__field {
  padding: 24rpx;
  border-radius: 20rpx;
  background: var(--app-bg-drawer);
  border: 1px solid var(--app-border-default);
}

.ai-report-title__label {
  display: block;
  margin-bottom: 16rpx;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.ai-report-title__input {
  width: 100%;
  font-size: 28rpx;
  color: var(--app-text-primary);
}

.ai-report-title__placeholder {
  color: var(--app-text-disabled);
}

.ai-report-title__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 16rpx;
}

.ai-report-title__hint {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  line-height: 1.6;
  color: var(--app-text-tertiary);
}

.ai-report-title__count {
  flex-shrink: 0;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.ai-report-title__count--warn {
  color: var(--app-danger);
}

.ai-report-title__loading {
  margin-top: 16rpx;
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.ai-report-title__actions {
  display: flex;
  gap: 20rpx;
  margin-top: 32rpx;
}

.ai-report-title__ghost,
.ai-report-title__primary {
  flex: 1;
  padding: 0;
  font-size: 30rpx;
  font-weight: 500;
  line-height: 88rpx;
  text-align: center;
  border: none;
  border-radius: 999rpx;
}

.ai-report-title__ghost {
  color: var(--app-text-secondary);
  background: var(--app-bg-drawer);
}

.ai-report-title__primary {
  color: var(--app-text-inverse);
  background: var(--app-action-primary);
}

.ai-report-title__ghost::after,
.ai-report-title__primary::after {
  border: none;
}

.ai-report-title__primary[disabled] {
  opacity: 0.6;
}
</style>
