<script setup lang="ts">
import type { PdfPageImage } from '@/composables/usePdfPages'
import { reactive, watch } from 'vue'
import { usePdfPages } from '@/composables/usePdfPages'

const props = defineProps<{
  active: boolean
  resourceId: string
  userId: string | null
  fetchPage: (id: string, page: number) => Promise<PdfPageImage>
  /** 父级已经限定高度时铺满剩余空间；默认仍是独立的 76vh 阅读区。 */
  fill?: boolean
}>()
const { pages, pageCount, loading, error, zoom, retry } = usePdfPages(
  () => ({ visible: props.active, resourceId: props.resourceId, userId: props.userId }),
  props.fetchPage,
)
const brokenPages = reactive(new Set<number>())
watch(() => [props.resourceId, props.userId, props.active], () => brokenPages.clear())

function zoomBy(step: number) {
  zoom.value = Math.min(250, Math.max(100, zoom.value + step))
}
</script>

<template>
  <view class="pdf-pages" :class="{ 'is-fill': fill }">
    <view v-if="!pages.length && loading" class="pdf-pages__state">
      <wd-loading size="40rpx" color="var(--app-action-primary)" />
      <text class="app-muted text-2.5">
        正在打开文件…
      </text>
    </view>

    <view v-else-if="!pages.length && error" class="pdf-pages__state">
      <text class="app-danger-text text-3">
        {{ error }}
      </text>
      <wd-button size="small" variant="plain" @click="retry">
        重试
      </wd-button>
    </view>

    <template v-else>
      <view v-if="error" class="pdf-pages__banner">
        <text class="min-w-0 flex-1 text-2.5">
          {{ error }}
        </text>
        <text class="app-primary-text app-pressable shrink-0 text-2.5" @click="retry">
          重试
        </text>
      </view>

      <scroll-view class="pdf-pages__scroll" scroll-y :scroll-x="zoom > 100">
        <view class="pdf-pages__stack" :style="{ width: `${zoom}%` }">
          <template v-for="item in pages" :key="item.pageNumber">
            <view v-if="brokenPages.has(item.pageNumber)" class="pdf-pages__broken">
              <text class="app-muted text-2.5">
                第 {{ item.pageNumber }} 页图片加载失败
              </text>
              <text class="app-primary-text app-pressable text-2.5" @click="brokenPages.delete(item.pageNumber)">
                重试
              </text>
            </view>
            <image
              v-else
              class="pdf-pages__page"
              :src="item.imageDataUrl"
              mode="widthFix"
              @error="brokenPages.add(item.pageNumber)"
            />
          </template>
          <view v-if="loading" class="pdf-pages__progress">
            <wd-loading size="28rpx" color="var(--app-text-tertiary)" />
            <text class="app-tertiary text-2.5">
              {{ pageCount ? `正在加载 ${pages.length + 1} / ${pageCount} 页` : '正在打开文件…' }}
            </text>
          </view>
        </view>
      </scroll-view>

      <view class="pdf-pages__zoom">
        <view
          class="pdf-pages__zoom-btn"
          :class="{ 'pdf-pages__zoom-btn--disabled': zoom <= 100 }"
          aria-label="缩小"
          @click="zoomBy(-25)"
        >
          <text>−</text>
        </view>
        <text class="pdf-pages__zoom-value">
          {{ zoom }}%
        </text>
        <view
          class="pdf-pages__zoom-btn"
          :class="{ 'pdf-pages__zoom-btn--disabled': zoom >= 250 }"
          aria-label="放大"
          @click="zoomBy(25)"
        >
          <text>＋</text>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.pdf-pages {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 76vh;
  min-height: 720rpx;
  overflow: hidden;
  border-radius: 20rpx;
  border: 1px solid var(--app-border-default);
  background: var(--app-bg-drawer);
}

.pdf-pages.is-fill {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
}

.pdf-pages__state {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20rpx;
  padding: 32rpx;
}

.pdf-pages__banner {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 12rpx 20rpx;
  border-bottom: 1px solid var(--app-border-default);
  background: var(--app-danger-soft, var(--app-bg-surface));
  color: var(--app-danger);
}

.pdf-pages__scroll {
  flex: 1;
  min-height: 0;
}

.pdf-pages__stack {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  min-width: 100%;
  padding: 16rpx 0 96rpx;
}

.pdf-pages__page {
  display: block;
  width: 100%;
  border-radius: 4rpx;
  box-shadow: 0 2rpx 12rpx rgb(0 0 0 / 8%);
}

.pdf-pages__broken {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 48rpx 24rpx;
  border-radius: 8rpx;
  background: var(--app-bg-surface);
}

.pdf-pages__progress {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  padding: 24rpx;
}

.pdf-pages__zoom {
  position: absolute;
  right: 20rpx;
  bottom: 20rpx;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 4rpx;
  padding: 6rpx 10rpx;
  border-radius: 999rpx;
  border: 1px solid var(--app-border-default);
  background: var(--app-bg-surface);
  box-shadow: 0 4rpx 16rpx rgb(0 0 0 / 8%);
  opacity: 0.94;
}

.pdf-pages__zoom-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  font-size: 32rpx;
  line-height: 1;
  color: var(--app-text-secondary);
  cursor: pointer;

  &:active {
    background: var(--app-bg-drawer);
  }
}

.pdf-pages__zoom-btn--disabled {
  opacity: 0.4;
}

.pdf-pages__zoom-value {
  min-width: 80rpx;
  text-align: center;
  font-size: 22rpx;
  color: var(--app-text-tertiary);
}
</style>
