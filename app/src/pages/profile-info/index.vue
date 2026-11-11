<script setup lang="ts">
import { useAuthGate } from '@/composables/useAuthGate'
import { useAuthLogout } from '@/composables/useAuthLogout'
import { useBackNavigation } from '@/composables/useBackNavigation'

definePage({
  name: 'profile-info',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    navigationBarTitleText: '个人信息',
  },
})

interface ProfileInfoItem {
  key: 'name' | 'phone' | 'email' | 'role'
  label: string
  value: string
  icon: string
  tone: string
  placeholder: boolean
}

const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()
const { requestLogout } = useAuthLogout()
const authStore = useAuthStore()
const user = computed(() => authStore.user)
const isAuthenticated = computed(() => authStore.isAuthenticated)
const profileName = computed(() => user.value?.displayName || '暂无登录')
const avatarText = computed(() => profileName.value.slice(0, 1))
const phoneText = computed(() => maskPhone(user.value?.phone))
const emailText = computed(() => user.value?.email || '')
const roleText = computed(() => {
  const roleLabels: Record<string, string> = {
    SUPER_ADMIN: '超级管理员',
    CHANNEL_USER: '渠道用户',
    NORMAL_USER: '普通用户',
  }
  const channelLabels: Record<string, string> = {
    DEALER: '经销商',
    SALESPERSON: '业务员',
  }
  const role = roleLabels[user.value?.role || ''] || '普通用户'
  const channel = user.value?.channelType ? channelLabels[user.value.channelType] : ''
  return channel ? `${role} · ${channel}` : role
})
const infoItems = computed<ProfileInfoItem[]>(() => [
  {
    key: 'name',
    label: '姓名',
    value: profileName.value,
    icon: 'i-my-icons-profile',
    tone: 'is-primary',
    placeholder: false,
  },
  {
    key: 'phone',
    label: '手机号',
    value: phoneText.value || '未绑定手机号',
    icon: 'i-my-icons-phone',
    tone: 'is-energy',
    placeholder: !phoneText.value,
  },
  {
    key: 'email',
    label: '邮箱',
    value: emailText.value || '未设置邮箱',
    icon: 'i-my-icons-email',
    tone: 'is-ai',
    placeholder: !emailText.value,
  },
  {
    key: 'role',
    label: '身份',
    value: roleText.value,
    icon: 'i-my-icons-identity',
    tone: 'is-warning',
    placeholder: false,
  },
])

onMounted(() => {
  if (!isAuthenticated.value) {
    requireLogin({ showToast: false })
  }
})

function maskPhone(phone?: string | null) {
  if (!phone) {
    return ''
  }
  if (phone.length < 7) {
    return phone
  }
  return `${phone.slice(0, 3)} **** ${phone.slice(-4)}`
}
</script>

<template>
  <view class="app-page profile-info-page min-h-screen">
    <wd-navbar
      custom-class="profile-info-navbar"
      safe-area-inset-top
      left-arrow
      title="个人信息"
      @click-left="goBack"
    />

    <view v-if="isAuthenticated" class="mx-auto box-border max-w-750px w-full pb-10">
      <view class="mt-2">
        <wd-cell-group insert custom-class="pi-group">
          <wd-cell
            center
            :border="false"
            value-align="left"
            custom-style="padding: 36rpx 28rpx;"
          >
            <view class="pi-header">
              <view class="pi-avatar">
                <wd-avatar
                  :text="avatarText"
                  size="112rpx"
                  shape="round"
                  bg-color="var(--app-action-primary)"
                  color="var(--app-text-inverse)"
                />
              </view>
              <view class="min-w-0 flex-1">
                <view class="pi-header__name truncate">
                  {{ profileName }}
                </view>
                <view class="mt-2">
                  <text class="pi-header__role">
                    {{ roleText }}
                  </text>
                </view>
              </view>
            </view>
          </wd-cell>
        </wd-cell-group>
      </view>

      <view class="mt-4">
        <wd-cell-group insert title="账号信息" custom-class="pi-group">
          <wd-cell
            v-for="(item, index) in infoItems"
            :key="item.key"
            :title="item.label"
            :border="index > 0"
            center
          >
            <template #prefix>
              <view class="pi-icon app-tone" :class="item.tone">
                <view class="pi-icon__glyph" :class="item.icon" />
              </view>
            </template>
            <view class="truncate" :class="item.placeholder ? 'app-tertiary' : ''">
              {{ item.value }}
            </view>
          </wd-cell>
        </wd-cell-group>
      </view>

      <view class="mt-8 px-4 text-center">
        <text class="pi-logout app-pressable" @click="requestLogout">
          退出登录
        </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.profile-info-page {
  min-height: 100vh;
  background: var(--app-profile-page-gradient);

  // 将 wot cell 体系接到项目 design token
  --wot-cell-group-bg: var(--app-bg-surface);
  --wot-cell-group-insert-radius: var(--app-radius-md);
  --wot-cell-group-title-color: var(--app-text-primary);
  --wot-cell-group-title-font-size: 28rpx;
  --wot-cell-group-padding: 24rpx 28rpx 8rpx;
  --wot-cell-padding: 24rpx 28rpx;
  --wot-cell-title-color: var(--app-text-primary);
  --wot-cell-title-font-size: 28rpx;
  --wot-cell-value-color: var(--app-text-secondary);
  --wot-cell-value-font-size: 28rpx;
  --wot-cell-label-color: var(--app-text-tertiary);
  --wot-cell-border-color: var(--app-border-default);
  --wot-cell-bg-active: var(--app-bg-soft);
}

:deep(.profile-info-navbar),
:deep(.profile-info-navbar.wd-navbar) {
  background: transparent !important;
}

:deep(.profile-info-navbar .wd-navbar__title),
:deep(.profile-info-navbar .wd-navbar__arrow) {
  color: var(--app-text-primary);
}

.pi-header {
  display: flex;
  align-items: center;
}

.pi-avatar {
  flex-shrink: 0;
  margin-right: 24rpx;
  padding: 8rpx;
  border-radius: var(--app-radius-pill);
  background: var(--app-action-primary-soft);
}

.pi-header__name {
  color: var(--app-text-primary);
  font-size: 36rpx;
  font-weight: 700;
  line-height: 48rpx;
}

.pi-header__role {
  padding: 6rpx 20rpx;
  border-radius: var(--app-radius-pill);
  color: var(--app-action-primary);
  background: var(--app-action-primary-soft);
  font-size: 22rpx;
  font-weight: 600;
  line-height: 32rpx;
}

.pi-icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
  margin-right: 16rpx;
  border-radius: 16rpx;
}

.pi-icon__glyph {
  width: 28rpx;
  height: 28rpx;
}

.pi-logout {
  color: var(--app-text-tertiary);
  font-size: 26rpx;
  line-height: 36rpx;
}
</style>
