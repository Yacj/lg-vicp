<script setup lang="ts">
import type { ProductCardItem } from '@/utils/aiComparison'

defineProps<{
  products: ProductCardItem[]
}>()

/**
 * 卡片上必须写出「能区分」的信息：目录里同名的产品不少（例如两条 VICP复合保温板），
 * 只显示名称时两张卡片长得一模一样，客户既没法判断，也没法接着问参数。
 */
function metaLine(product: ProductCardItem) {
  const parts: string[] = []
  if (product.specClass) {
    parts.push(`${product.specClass}型`)
  }
  if (product.thermalConductivity != null) {
    parts.push(`λ=${product.thermalConductivity}`)
  }
  if (product.correctionFactor != null) {
    parts.push(`α=${product.correctionFactor}`)
  }
  if (product.thicknessOptionsMm.length) {
    parts.push(`${product.thicknessOptionsMm.join('/')}mm`)
  }
  return parts.join(' · ')
}
</script>

<template>
  <view v-if="products.length" class="ai-product-cards mt-2 space-y-2">
    <view
      v-for="product in products"
      :key="product.id"
      class="ai-product-card app-panel-flat rounded-3 px-3.5 py-3"
    >
      <view class="flex items-start justify-between gap-2">
        <text class="min-w-0 flex-1 text-3.5 font-semibold leading-5.5">
          {{ product.name }}
        </text>
        <text v-if="product.productType" class="ai-product-card__tag">
          {{ product.productType }}
        </text>
      </view>
      <view v-if="metaLine(product)" class="ai-product-card__meta mt-1 text-2.5 leading-4.5">
        {{ metaLine(product) }}
      </view>
      <view v-if="product.summary" class="app-muted mt-1 text-2.5 leading-4.5">
        {{ product.summary }}
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ai-product-card {
  background: var(--app-bg-elevated);
  border: 1px solid var(--app-border-default);
}

.ai-product-card__tag {
  flex-shrink: 0;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 10px;
  line-height: 16px;
  color: var(--app-text-secondary);
  background: var(--app-bg-drawer);
}

.ai-product-card__meta {
  color: var(--app-text-secondary);
  font-variant-numeric: tabular-nums;
}
</style>
