<script setup lang="ts">
import { getLegalDocument } from '@/data/legal'
import { useBackNavigation } from '@/composables/useBackNavigation'

definePage({
  name: 'legal',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    navigationBarTitleText: '协议与政策',
  },
})

const { goBack } = useBackNavigation()
const docType = ref('')
onLoad((options) => {
  docType.value = typeof options?.type === 'string' ? options.type : ''
})
const document = computed(() => getLegalDocument(docType.value))
</script>

<template>
  <view class="app-page min-h-screen">
    <wd-navbar
      custom-class="app-navbar"
      safe-area-inset-top
      left-arrow
      :title="document?.title || '协议与政策'"
      @click-left="goBack"
    />

    <view class="mx-auto box-border max-w-750px w-full px-4 py-4 pb-[calc(48rpx+env(safe-area-inset-bottom))]">
      <template v-if="document">
        <view class="app-tertiary text-24rpx leading-36rpx">
          更新日期 {{ document.updatedAt }}
        </view>
        <view class="app-muted mt-3 text-28rpx leading-46rpx">
          {{ document.intro }}
        </view>
        <view v-for="section in document.sections" :key="section.title" class="mt-6">
          <view class="text-30rpx font-semibold leading-44rpx">
            {{ section.title }}
          </view>
          <view
            v-for="(paragraph, index) in section.paragraphs"
            :key="index"
            class="app-muted mt-2 text-28rpx leading-46rpx"
          >
            {{ paragraph }}
          </view>
        </view>
      </template>
      <view v-else class="app-tertiary py-16 text-center text-28rpx leading-44rpx">
        未找到对应的协议内容
      </view>
    </view>
  </view>
</template>
