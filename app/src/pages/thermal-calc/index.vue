<script setup lang="ts">
import type { ApiEnvelope } from '@/api/types'
import type { ClientConstructionOption, ThermalCompute, ThermalSystemOption } from '@/api/modules/thermal'
import { thermalApi } from '@/api/modules/thermal'
import { useAuthGate } from '@/composables/useAuthGate'
import { useBackNavigation } from '@/composables/useBackNavigation'

definePage({
  name: 'thermal-calc',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
  },
})

type Part = 'EXTERNAL_WALL' | 'ROOF'

const { requireLogin } = useAuthGate()
const { goBack } = useBackNavigation()
const { error: showError } = useGlobalToast()

const part = ref<Part>('EXTERNAL_WALL')
const systems = ref<ThermalSystemOption[]>([])
const systemsLoading = ref(false)
const systemPickerVisible = ref(false)

const constructions = ref<ClientConstructionOption[]>([])
const constructionsLoading = ref(false)

const systemId = ref('')
const systemKeyword = ref('')
const systemListScrollTop = ref(0)
/** 等弹层滑到位再挂输入框，避免小程序原生 input 不跟 transform，关闭时停在半空 */
const systemSearchReady = ref(false)
const systemSearchFocus = ref(false)
const schemeId = ref('')
/** 各可变保温层的厚度输入，长度与 variableLayers 对齐 */
const thicknessInputs = ref<string[]>([])
const computing = ref(false)
const result = ref<ThermalCompute | null>(null)
const errorText = ref('')

const PART_LABEL: Record<Part, string> = { EXTERNAL_WALL: '外墙', ROOF: '屋面' }

const currentSystem = computed(() => systems.value.find(item => item.id === systemId.value) ?? null)
const filteredSystems = computed(() => {
  const keyword = systemKeyword.value.trim().toLowerCase()
  if (!keyword)
    return systems.value
  return systems.value.filter(item =>
    item.name.toLowerCase().includes(keyword) || item.code.toLowerCase().includes(keyword),
  )
})
/** 标题和搜索栏大约 230rpx，剩下的高度交给列表，避免和弹层自己抢滚动 */
const systemListHeight = computed(() => {
  try {
    const windowHeight = uni.getSystemInfoSync().windowHeight || 667
    const chrome = uni.upx2px(230)
    return `${Math.max(Math.floor(windowHeight * 0.7 - chrome), 240)}px`
  }
  catch {
    return '60vh'
  }
})
const currentScheme = computed(() => constructions.value.find(item => item.schemeId === schemeId.value) ?? null)
const variableLayers = computed(() => result.value?.variableLayers ?? [])
const isMultiLayer = computed(() => variableLayers.value.length > 1)
const inputsValid = computed(() => {
  if (!thicknessInputs.value.length)
    return true
  return thicknessInputs.value.length === variableLayers.value.length
    && thicknessInputs.value.every(value => Number(value) > 0 && Number(value) <= 300)
})

const quickTiers = computed(() => {
  const scheme = currentScheme.value
  if (!scheme || isMultiLayer.value)
    return []
  // 同一厚度在当量/分层两种口径里各出现一次，去重后只留一个快捷值
  const seen = new Set<number>()
  return scheme.tiers.filter((tier) => {
    if (seen.has(tier.thicknessMm))
      return false
    seen.add(tier.thicknessMm)
    return true
  }).slice(0, 8)
})

const kText = computed(() => result.value?.kValue != null ? result.value.kValue.toFixed(3) : '—')
const r0Text = computed(() => result.value?.r0 != null ? result.value.r0.toFixed(3) : '—')
const sumRText = computed(() => result.value?.sumR != null ? result.value.sumR.toFixed(3) : '—')
const totalThickness = computed(() => (result.value?.layers ?? []).reduce((sum, layer) => sum + layer.thicknessMm, 0))

function formatNumber(value: number | null | undefined, digits = 0) {
  if (value == null)
    return '—'
  return Number(value).toFixed(digits)
}

async function loadSystems() {
  systemsLoading.value = true
  try {
    const response = await thermalApi.listSystems(part.value).send() as ApiEnvelope<{ items: ThermalSystemOption[] }>
    systems.value = response.data?.items ?? []
    if (!systems.value.some(item => item.id === systemId.value))
      chooseSystem(systems.value[0] ?? null)
  }
  catch {
    systems.value = []
    showError('体系列表加载失败，请重试')
  }
  finally {
    systemsLoading.value = false
  }
}

function openSystemPicker() {
  systemKeyword.value = ''
  systemPickerVisible.value = true
}

function closeSystemPicker() {
  systemPickerVisible.value = false
}

watch(systemKeyword, () => {
  systemListScrollTop.value = systemListScrollTop.value === 0 ? 0.01 : 0
})

let systemSearchTimer: ReturnType<typeof setTimeout> | undefined
watch(systemPickerVisible, (visible) => {
  if (systemSearchTimer) {
    clearTimeout(systemSearchTimer)
    systemSearchTimer = undefined
  }
  if (!visible) {
    systemSearchReady.value = false
    systemSearchFocus.value = false
    return
  }
  systemSearchTimer = setTimeout(() => {
    systemSearchTimer = undefined
    if (systemPickerVisible.value)
      systemSearchReady.value = true
  }, 320)
})

function activateSystemSearch() {
  if (systemSearchTimer) {
    clearTimeout(systemSearchTimer)
    systemSearchTimer = undefined
  }
  systemSearchReady.value = true
  systemSearchFocus.value = true
}

function chooseSystem(system: ThermalSystemOption | null) {
  systemId.value = system?.id ?? ''
  closeSystemPicker()
  void loadConstructions(systemId.value)
}

async function loadConstructions(id: string) {
  constructions.value = []
  schemeId.value = ''
  result.value = null
  thicknessInputs.value = []
  if (!id)
    return
  constructionsLoading.value = true
  try {
    const response = await thermalApi.listConstructions(id).send() as ApiEnvelope<{ items: ClientConstructionOption[] }>
    constructions.value = response.data?.items ?? []
    if (constructions.value[0])
      await chooseScheme(constructions.value[0])
  }
  catch {
    constructions.value = []
    showError('构造列表加载失败，请重试')
  }
  finally {
    constructionsLoading.value = false
  }
}

async function chooseScheme(scheme: ClientConstructionOption) {
  schemeId.value = scheme.schemeId
  result.value = null
  errorText.value = ''
  // 先问后端这个构造怎么算：多子层就要逐层填厚度；没有层数据则退回图集档位，但仍可改厚度
  computing.value = true
  try {
    const response = await thermalApi.compute({ schemeId: scheme.schemeId }).send() as ApiEnvelope<ThermalCompute>
    const data = response.data
    result.value = data
    const tierThickness = scheme.tiers[0]?.thicknessMm ?? 25
    const layerCount = data?.variableLayers?.length ?? 0
    if (data?.needsThickness) {
      thicknessInputs.value = Array.from({ length: layerCount }, (_, index) => index === 0 ? String(tierThickness) : '')
      if (layerCount === 1)
        await runCompute()
    }
    else if (data?.source === 'TIER_FIT') {
      // 档位换算也要能调厚度，否则客户只能看一个数
      thicknessInputs.value = [String(tierThickness)]
      await runCompute()
    }
    else {
      thicknessInputs.value = []
    }
  }
  catch (error) {
    errorText.value = error instanceof Error ? error.message : '这个构造暂时算不了'
  }
  finally {
    computing.value = false
  }
}

async function runCompute() {
  const scheme = currentScheme.value
  if (!scheme || !inputsValid.value)
    return
  if (!thicknessInputs.value.length)
    return
  computing.value = true
  errorText.value = ''
  try {
    const numbers = thicknessInputs.value.map(value => Number(value))
    const response = await thermalApi.compute({
      schemeId: scheme.schemeId,
      ...(numbers.length === 1 ? { thicknessMm: numbers[0] } : { thicknesses: numbers }),
    }).send() as ApiEnvelope<ThermalCompute>
    result.value = response.data
  }
  catch (error) {
    errorText.value = error instanceof Error ? error.message : '计算失败，请重试'
  }
  finally {
    computing.value = false
  }
}

function useTier(thicknessMm: number) {
  thicknessInputs.value = [String(thicknessMm)]
  void runCompute()
}

watch(part, () => {
  systemId.value = ''
  void loadSystems()
})

onShow(() => {
  if (!requireLogin({ showToast: false }))
    return
  if (!systems.value.length)
    void loadSystems()
})
</script>

<template>
  <view class="app-page thermal-calc-page">
    <wd-navbar custom-class="app-navbar" safe-area-inset-top left-arrow placeholder fixed title="传热系数计算" @click-left="goBack" />

    <view class="thermal-calc__body app-enter box-border px-3 pb-6 pt-3">
      <view class="thermal-calc__intro app-panel-flat px-3 py-3">
        <view class="text-3.5 font-semibold">
          选构造、填保温层厚度，立刻看 K 值
        </view>
        <view class="app-muted mt-1 text-2.5 leading-5">
          按图集确认的构造层逐层计算：R = δ/(λ·α)，R₀ = 0.11 + ΣR + 0.04，K = 1/R₀。
        </view>
      </view>

      <view class="thermal-calc__field mt-3">
        <text class="thermal-calc__label">应用部位</text>
        <view class="mt-2 flex gap-2">
          <text
            v-for="item in (['EXTERNAL_WALL', 'ROOF'] as Part[])"
            :key="item"
            class="thermal-calc__chip"
            :class="{ 'thermal-calc__chip--on': part === item }"
            @click="part = item"
          >
            {{ PART_LABEL[item] }}
          </text>
        </view>
      </view>

      <view class="thermal-calc__field mt-3">
        <text class="thermal-calc__label">保温系统</text>
        <view class="thermal-calc__select mt-2" @click="openSystemPicker">
          <text :class="currentSystem ? 'thermal-calc__select-value' : 'thermal-calc__select-placeholder'">
            {{ systemsLoading ? '正在加载体系…' : (currentSystem?.name || '请选择保温系统') }}
          </text>
          <wd-icon name="arrow-down" size="26rpx" color="var(--app-text-tertiary)" />
        </view>
      </view>

      <view v-if="constructionsLoading" class="mt-4 flex items-center justify-center gap-2 py-6">
        <wd-loading size="32rpx" color="var(--app-action-primary)" />
        <text class="app-muted text-3">正在读取构造…</text>
      </view>

      <template v-else-if="constructions.length">
        <view class="thermal-calc__field mt-3">
          <text class="thermal-calc__label">构造做法</text>
          <view class="mt-2 flex flex-wrap gap-2">
            <text
              v-for="scheme in constructions"
              :key="scheme.schemeId"
              class="thermal-calc__chip"
              :class="{ 'thermal-calc__chip--on': schemeId === scheme.schemeId }"
              @click="chooseScheme(scheme)"
            >
              {{ scheme.code }}
            </text>
          </view>
          <text v-if="currentScheme" class="app-tertiary mt-2 block text-2.5">
            基层 {{ currentScheme.substrateMaterial || '—' }}
            {{ currentScheme.substrateThickness ? ` ${formatNumber(currentScheme.substrateThickness)}mm` : '' }}
            · 图集档位 {{ currentScheme.tiers.length }} 个
          </text>
        </view>

        <view v-if="thicknessInputs.length" class="thermal-calc__field mt-3">
          <text class="thermal-calc__label">
            {{ isMultiLayer ? '各层厚度 (mm)' : '保温层厚度 (mm)' }}
          </text>
          <view v-for="(value, index) in thicknessInputs" :key="index" class="thermal-calc__thickness mt-2">
            <text class="thermal-calc__layer-name">{{ variableLayers[index]?.name || '保温层' }}</text>
            <input v-model="thicknessInputs[index]" class="thermal-calc__input" type="digit" placeholder="厚度" placeholder-class="thermal-calc__placeholder" @blur="runCompute">
            <text class="app-tertiary text-2.5">mm</text>
          </view>

          <view v-if="quickTiers.length" class="mt-2 flex flex-wrap gap-2">
            <text
              v-for="tier in quickTiers"
              :key="tier.thicknessMm"
              class="thermal-calc__chip thermal-calc__chip--ghost"
              :class="{ 'thermal-calc__chip--on': Number(thicknessInputs[0]) === tier.thicknessMm }"
              @click="useTier(tier.thicknessMm)"
            >
              {{ formatNumber(tier.thicknessMm) }}mm
            </text>
          </view>
          <text v-if="!isMultiLayer" class="app-tertiary mt-2 block text-2.5">
            上面是图集档位，也可以直接填任意厚度
          </text>
        </view>

        <view v-if="errorText" class="thermal-calc__error mt-3">
          {{ errorText }}
        </view>

        <view v-if="result && result.kValue != null" class="thermal-calc__result app-panel-flat mt-4 px-4 py-4">
          <view class="flex items-end justify-between gap-3">
            <view>
              <view class="app-tertiary text-2.5">
                传热系数 K
              </view>
              <view class="thermal-calc__k">
                {{ kText }}
                <text class="thermal-calc__k-unit">W/(m²·K)</text>
              </view>
            </view>
            <view class="text-right">
              <view class="app-tertiary text-2.5">
                总热阻 R₀
              </view>
              <view class="thermal-calc__r">
                {{ r0Text }}
                <text class="thermal-calc__k-unit">(m²·K)/W</text>
              </view>
            </view>
          </view>

          <view class="thermal-calc__divider" />

          <view class="thermal-calc__row">
            <text class="app-tertiary">构造</text>
            <text class="thermal-calc__row-value">
              {{ result.scheme.code }}<template v-if="result.sumR != null"> · 总厚度 {{ formatNumber(totalThickness) }}mm · ΣR={{ sumRText }}</template>
            </text>
          </view>
          <view class="thermal-calc__row">
            <text class="app-tertiary">算法</text>
            <text class="thermal-calc__row-value">{{ result.method }}</text>
          </view>
          <!-- <view v-if="result.page" class="thermal-calc__row">
            <text class="app-tertiary">数据来源</text>
            <text class="thermal-calc__row-value">{{ result.page.documentTitle }}<template v-if="result.page.pageLabel"> 第 {{ result.page.pageLabel }} 页</template></text>
          </view> -->

          <view v-if="result.layers.length" class="thermal-calc__layers mt-2">
            <view class="thermal-calc__layers-head">
              <text class="thermal-calc__col thermal-calc__col--name">层</text>
              <text class="thermal-calc__col">δ(mm)</text>
              <text class="thermal-calc__col">λ</text>
              <text class="thermal-calc__col">α</text>
              <text class="thermal-calc__col thermal-calc__col--r">R</text>
            </view>
            <view v-for="(layer, index) in result.layers" :key="`${layer.name}-${index}`" class="thermal-calc__layers-row" :class="{ 'thermal-calc__layers-row--variable': layer.variable }">
              <text class="thermal-calc__col thermal-calc__col--name">{{ layer.name }}</text>
              <text class="thermal-calc__col">{{ formatNumber(layer.thicknessMm, 1) }}</text>
              <text class="thermal-calc__col">{{ layer.lambda ?? '—' }}</text>
              <text class="thermal-calc__col">{{ layer.alpha ?? '—' }}</text>
              <text class="thermal-calc__col thermal-calc__col--r">{{ layer.resistance.toFixed(3) }}</text>
            </view>
            <view class="thermal-calc__layers-row thermal-calc__layers-row--sum">
              <text class="thermal-calc__col thermal-calc__col--name">内外表面换热阻</text>
              <text class="thermal-calc__col">—</text>
              <text class="thermal-calc__col">—</text>
              <text class="thermal-calc__col">—</text>
              <text class="thermal-calc__col thermal-calc__col--r">0.150</text>
            </view>
          </view>

          <view v-for="warning in result.warnings" :key="warning" class="thermal-calc__warn">
            {{ warning }}
          </view>
        </view>

        <view class="thermal-calc__disclaimer mt-3">
          结果按图集已确认的构造层与修正系数计算，用于快速判断厚度与 K 的关系；
          施工图设计与节能审查请以正式计算书为准。
        </view>
      </template>

      <view v-else-if="!constructionsLoading && systemId" class="thermal-calc__empty mt-6">
        这个体系下还没有可选构造，换一个体系试试。
      </view>

    </view>

    <!-- 必须放在 app-enter 外面：入场动画会留下 transform，fixed 弹层会被它收成局部定位，滑动和关闭都会错位 -->
    <wd-popup
      v-model="systemPickerVisible"
      position="bottom"
      round
      :z-index="1900"
      custom-style="box-sizing: border-box; display: flex; flex-direction: column; height: 70vh; overflow: hidden; background: var(--app-bg-surface);"
      @after-leave="systemKeyword = ''"
    >
      <view class="thermal-calc__picker">
        <view class="thermal-calc__picker-head">
          <text class="thermal-calc__picker-title">选择保温系统</text>
          <view class="thermal-calc__picker-close" @click="closeSystemPicker">
            <wd-icon name="close" size="28rpx" color="var(--app-text-tertiary)" />
          </view>
        </view>
        <view class="thermal-calc__picker-search">
          <view class="thermal-calc__picker-search-field">
            <wd-icon name="search-line" size="28rpx" color="var(--app-text-tertiary)" />
            <text
              v-if="!systemSearchReady"
              class="thermal-calc__picker-search-input"
              :class="{ 'thermal-calc__picker-search-placeholder': !systemKeyword }"
              @click="activateSystemSearch"
            >
              {{ systemKeyword || '搜索保温系统' }}
            </text>
            <input
              v-else
              v-model="systemKeyword"
              class="thermal-calc__picker-search-input"
              type="text"
              confirm-type="search"
              :adjust-position="false"
              :focus="systemSearchFocus"
              placeholder="搜索保温系统"
              @blur="systemSearchFocus = false"
              placeholder-class="thermal-calc__placeholder"
            >
            <view v-if="systemKeyword" class="thermal-calc__picker-search-clear" @click="systemKeyword = ''">
              <wd-icon name="close-circle-fill" size="28rpx" color="var(--app-text-disabled)" />
            </view>
          </view>
        </view>
        <scroll-view scroll-y class="thermal-calc__picker-list" :style="{ height: systemListHeight }" :scroll-top="systemListScrollTop" :show-scrollbar="false">
          <view class="thermal-calc__picker-list-inner">
            <view v-if="systemsLoading" class="thermal-calc__picker-empty">
              <wd-loading size="32rpx" color="var(--app-action-primary)" />
            </view>
            <view v-else-if="!filteredSystems.length" class="thermal-calc__picker-empty">
              {{ systemKeyword.trim() ? '没有匹配的保温系统' : '没有可选体系' }}
            </view>
            <template v-else>
              <view
                v-for="system in filteredSystems"
                :key="system.id"
                class="thermal-calc__picker-item"
                :class="{ 'thermal-calc__picker-item--on': system.id === systemId }"
                @click="chooseSystem(system)"
              >
                <text class="thermal-calc__picker-name">{{ system.name }}</text>
                <wd-icon v-if="system.id === systemId" name="check" size="28rpx" color="var(--app-action-primary)" />
              </view>
            </template>
          </view>
        </scroll-view>
      </view>
    </wd-popup>
  </view>
</template>

<style lang="scss" scoped>
.thermal-calc-page {
  width: 100%;
  min-height: 100vh;
  background: var(--app-bg-page, var(--app-bg-surface));
}

.thermal-calc__body {
  width: 100%;
  margin: 0 auto;
}

.thermal-calc__field {
  padding: 20rpx 24rpx;
  border-radius: var(--app-radius-md, 16rpx);
  background: var(--app-bg-surface);
  border: 1px solid var(--app-border-default);
}

.thermal-calc__label {
  font-size: 24rpx;
  color: var(--app-text-tertiary);
}

.thermal-calc__chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  font-size: 26rpx;
  color: var(--app-text-secondary);
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__chip--on {
  color: var(--app-action-primary);
  background: var(--app-action-primary-soft, #e8f3ff);
  font-weight: 500;
}

.thermal-calc__chip--ghost {
  font-size: 24rpx;
}

.thermal-calc__select {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  height: 80rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__select-value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 28rpx;
  color: var(--app-text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thermal-calc__select-placeholder {
  flex: 1;
  font-size: 28rpx;
  color: var(--app-text-tertiary);
}

.thermal-calc__thickness {
  display: flex;
  align-items: center;
  gap: 12rpx;
  height: 84rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__layer-name {
  flex-shrink: 0;
  overflow: hidden;
  font-size: 26rpx;
  color: var(--app-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thermal-calc__input {
  flex: 1;
  min-width: 0;
  font-size: 32rpx;
  font-weight: 500;
  color: var(--app-text-primary);
}

.thermal-calc__placeholder {
  color: var(--app-text-disabled);
  font-weight: 400;
}

.thermal-calc__error {
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  font-size: 24rpx;
  color: var(--app-danger, #d9534f);
  background: var(--app-danger-soft, #fdecec);
}

.thermal-calc__k {
  margin-top: 4rpx;
  font-size: 64rpx;
  font-weight: 600;
  line-height: 1.1;
  color: var(--app-text-primary);
}

.thermal-calc__r {
  margin-top: 4rpx;
  font-size: 34rpx;
  font-weight: 500;
  color: var(--app-text-primary);
}

.thermal-calc__k-unit {
  margin-left: 6rpx;
  font-size: 22rpx;
  font-weight: 400;
  color: var(--app-text-tertiary);
}

.thermal-calc__divider {
  height: 1px;
  margin: 24rpx 0 12rpx;
  background: var(--app-border-default);
}

.thermal-calc__row {
  display: flex;
  gap: 16rpx;
  padding: 8rpx 0;
  font-size: 25rpx;
}

.thermal-calc__row-value {
  flex: 1;
  color: var(--app-text-secondary);
  line-height: 1.6;
}

.thermal-calc__layers {
  margin-top: 8rpx;
  border-radius: 12rpx;
  overflow: hidden;
  border: 1px solid var(--app-border-default);
}

.thermal-calc__layers-head,
.thermal-calc__layers-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 12rpx 16rpx;
  font-size: 23rpx;
}

.thermal-calc__layers-head {
  color: var(--app-text-tertiary);
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__layers-row {
  color: var(--app-text-secondary);
  border-top: 1px solid var(--app-border-default);
}

.thermal-calc__layers-row--variable {
  color: var(--app-action-primary);
  font-weight: 500;
}

.thermal-calc__layers-row--sum {
  color: var(--app-text-tertiary);
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__col {
  flex-shrink: 0;
  width: 78rpx;
  text-align: right;
}

.thermal-calc__col--name {
  flex: 1;
  min-width: 0;
  width: auto;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thermal-calc__col--r {
  width: 92rpx;
}

.thermal-calc__warn {
  margin-top: 12rpx;
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
  font-size: 23rpx;
  color: var(--app-warning, #b26a00);
  background: var(--app-warning-soft, #fff5e6);
}

.thermal-calc__disclaimer {
  font-size: 22rpx;
  line-height: 1.7;
  color: var(--app-text-tertiary);
}

.thermal-calc__empty {
  padding: 48rpx 0;
  text-align: center;
  font-size: 26rpx;
  color: var(--app-text-tertiary);
}

.thermal-calc__picker {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: var(--app-bg-surface);
}

.thermal-calc__picker-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx 12rpx;
}

.thermal-calc__picker-title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--app-text-primary);
}

.thermal-calc__picker-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
}

.thermal-calc__picker-search {
  flex-shrink: 0;
  padding: 8rpx 24rpx 16rpx;
}

.thermal-calc__picker-search-field {
  display: flex;
  align-items: center;
  gap: 12rpx;
  height: 88rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: var(--app-bg-drawer, #f7f8fa);
}

.thermal-calc__picker-search-input {
  flex: 1;
  min-width: 0;
  height: 72rpx;
  overflow: hidden;
  font-size: 28rpx;
  line-height: 72rpx;
  color: var(--app-text-primary);
  white-space: nowrap;
  text-overflow: ellipsis;
  background: transparent;
}

.thermal-calc__picker-search-placeholder {
  color: var(--app-text-disabled);
}

.thermal-calc__picker-search-clear {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 48rpx;
  height: 48rpx;
}

.thermal-calc__picker-list {
  flex: 1 1 0px;
  min-height: 0;
}

.thermal-calc__picker-list-inner {
  padding: 0 16rpx calc(24rpx + env(safe-area-inset-bottom));
}

.thermal-calc__picker-empty {
  padding: 64rpx 0;
  text-align: center;
  font-size: 26rpx;
  color: var(--app-text-tertiary);
}

.thermal-calc__picker-item {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 24rpx 20rpx;
  border-radius: 12rpx;
}

.thermal-calc__picker-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 28rpx;
  line-height: 1.5;
  color: var(--app-text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thermal-calc__picker-item--on {
  background: var(--app-action-primary-soft, #e8f3ff);
}
</style>
