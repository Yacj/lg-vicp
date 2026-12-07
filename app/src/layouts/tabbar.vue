<script lang="ts" setup>
import { useKeyboardVisibility } from '@/composables/useKeyboardVisibility'
import { isWechatMiniProgram } from '@/services/platform'

const router = useRouter()

const route = useRoute()

const { activeTabbar, getTabbarItemValue, setTabbarItemActive, tabbarList } = useTabbar()
const { isKeyboardVisible, viewportHeight } = useKeyboardVisibility()
const tabbarOffset = 'calc(var(--wot-tabbar-height, 50px) + env(safe-area-inset-bottom))'
const keepTabbarOffset = isWechatMiniProgram()

const showTabbar = computed(() => keepTabbarOffset || !isKeyboardVisible.value)

const layoutStyle = computed(() => ({
  '--app-viewport-height': viewportHeight.value ? `${viewportHeight.value}px` : '100vh',
  '--app-current-tabbar-offset': showTabbar.value ? tabbarOffset : '0px',
}))

function handleTabbarChange({ value }: { value: string }) {
  setTabbarItemActive(value)
  router.pushTab({ name: value })
}

function syncActiveTab() {
  if (route.name && route.name !== activeTabbar.value.name) {
    setTabbarItemActive(route.name)
  }
}

onMounted(() => {
  // #ifdef APP
  uni.hideTabBar()
  // #endif
  nextTick(syncActiveTab)
})

onShow(() => {
  syncActiveTab()
})

watch(() => route.name, () => {
  syncActiveTab()
})
</script>

<script lang="ts">
export default {
  options: {
    addGlobalClass: true,
    virtualHost: true,
    styleIsolation: 'shared',
  },
}
</script>

<template>
  <view class="tabbar-layout" :class="{ 'tabbar-layout--surface': route.name === 'assistant' }" :style="layoutStyle">
    <slot />
    <wd-gap v-if="showTabbar" safe-area-bottom height="var(--wot-tabbar-height, 50px)" />
    <wd-tabbar
      v-show="showTabbar"
      :model-value="activeTabbar.name"
      active-color="var(--app-action-primary)"
      inactive-color="var(--app-text-tertiary)"
      bordered
      safe-area-inset-bottom
      fixed
      @change="handleTabbarChange"
    >
      <wd-tabbar-item
        v-for="item in tabbarList"
        :key="item.name"
        :name="item.name"
        :value="getTabbarItemValue(item.name)"
        :title="item.title"
      >
        <template #icon="{ active }">
          <image
            class="tabbar-item__icon"
            :class="{ 'tabbar-item__icon--active': active }"
            :src="active ? item.iconActive : item.icon"
            mode="aspectFit"
          />
        </template>
      </wd-tabbar-item>
    </wd-tabbar>
  </view>
</template>

<style scoped lang="scss">
.tabbar-layout {
  --app-viewport-height: 100vh;
  --app-current-tabbar-offset: calc(var(--wot-tabbar-height, 50px) + env(safe-area-inset-bottom));
  min-height: var(--app-viewport-height);
  background: var(--app-bg-canvas);
}

.tabbar-layout--surface {
  background: var(--app-bg-surface);
}

.tabbar-item__icon {
  width: 52rpx;
  height: 52rpx;
  opacity: 0.55;
  transition: opacity 180ms ease, transform 180ms ease;
}

.tabbar-item__icon--active {
  opacity: 1;
  transform: translateY(-2rpx);
}
</style>
