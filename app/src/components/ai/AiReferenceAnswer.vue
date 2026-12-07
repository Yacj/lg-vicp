<script setup lang="ts">
import type { AiReferencePage, ReferenceHighlight } from '@/api/reference-page'
import { computed, getCurrentInstance, ref } from 'vue'
import MpHtml from '@/uni_modules/mp-html/components/mp-html/mp-html.vue'
import { referenceAnswerPageContent } from '@/utils/aiReferenceAnswer'
import { markdownTagStyle, renderMarkdown } from '@/utils/markdown'
import AiAnswerReferencePage from './AiAnswerReferencePage.vue'

const props = defineProps<{ answer: string, pages: AiReferencePage[], lead?: string }>()
const emit = defineEmits<{ open: [page: AiReferencePage, match?: ReferenceHighlight], openTable: [page: AiReferencePage, match: ReferenceHighlight | undefined, highlightEnabled: boolean] }>()
const expanded = ref(false)
const viewerPrefix = `answer-${getCurrentInstance()?.uid ?? 0}`
const content = computed(() => referenceAnswerPageContent(props.answer, props.pages))
const pageCount = computed(() => content.value.leadingPages.length + content.value.blocks.reduce((count, block) => count + block.pages.length, 0))
/**
 * 选型推荐场景要把每套体系的表格都摆出来。
 *
 * 默认这里只展开前 2 张参考页（其余靠「展开」），单套体系够用；
 * 但客户一次选 3 个族、系统给出 6 套时，正文只提最薄那套，
 * 页面上就只剩 2 张表，客户会以为另外 4 套没算。
 */
const isRecommendation = computed(() => props.pages.length > 1
  && props.pages.every(page => (page.matches?.length ?? 0) > 0))

const display = computed(() => {
  let used = 0
  const project = (pages: AiReferencePage[]) => pages.flatMap((page) => {
    const index = used++
    return expanded.value || isRecommendation.value || index < 2 ? [{ page, anchorPrefix: `${viewerPrefix}-page-${index}` }] : []
  })
  // 回答正文里没有引用标记时（选型推荐场景），仍要把表格展示出来，
  // 否则整块参考页会渲染成空容器。
  const hasBody = content.value.leadingPages.length > 0 || content.value.blocks.length > 0
  const leadingPages = hasBody ? content.value.leadingPages : props.pages
  return { leading: project(leadingPages), blocks: content.value.blocks.map(block => ({ html: renderMarkdown(block.content), content: block.content, pages: project(block.pages) })) }
})
</script>

<template>
  <view>
    <view v-if="lead" class="mb-2 text-3.5 leading-relaxed">
      {{ lead }}
    </view>
    <view v-if="display.leading.length" class="mb-3">
      <view v-if="!lead" class="app-muted text-2.5">
        原表参数
      </view>
      <AiAnswerReferencePage v-for="item in display.leading" :key="`${item.page.page.documentId}:${item.page.page.pageId}`" :page="item.page" :anchor-prefix="item.anchorPrefix" @open="emit('open', item.page, $event)" @open-table="(match, enabled) => emit('openTable', item.page, match, enabled)" />
    </view>
    <view v-for="(block, index) in display.blocks" :key="index">
      <mp-html
        v-if="block.content.trim()"
        selectable :content="block.html" :tag-style="markdownTagStyle" scroll-table preview-img container-style="font-size: 28rpx; line-height: 1.7; overflow-wrap: break-word; word-break: break-word;" />
      <AiAnswerReferencePage v-for="item in block.pages" :key="`${item.page.page.documentId}:${item.page.page.pageId}`" :page="item.page" :anchor-prefix="item.anchorPrefix" @open="emit('open', item.page, $event)" @open-table="(match, enabled) => emit('openTable', item.page, match, enabled)" />
    </view>
    <wd-button v-if="pageCount > 2" size="small" variant="text" @click="expanded = !expanded">
      {{ expanded ? '收起其他参考表格' : `查看其他参考表格（${pageCount - 2} 页）` }}
    </wd-button>

  </view>
</template>
