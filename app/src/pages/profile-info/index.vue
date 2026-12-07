<script setup lang="ts">
import type { ApiEnvelope, ClientInfo } from '@/api/types'
import { authApi } from '@/api/modules/auth'
import { profileApi } from '@/api/modules/profile'
import { useAuthGate } from '@/composables/useAuthGate'
import { useAuthLogout } from '@/composables/useAuthLogout'
import { useBackNavigation } from '@/composables/useBackNavigation'
import { buildIdentityBindLocation } from '@/composables/useBusinessIdentityGate'
import { avatarErrorMessage, chooseAvatarImage, saveAvatar } from '@/services/profile/avatar'

definePage({
  name: 'profile-info',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    navigationBarTitleText: '个人信息',
  },
})

interface ProfileInfoItem {
  key: 'name' | 'phone' | 'email'
  label: string
  value: string
  icon: string
  tone: string
  placeholder: boolean
  editable: boolean
}

const MAX_NAME_LENGTH = 30

const router = useRouter()
const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()
const { requestLogout } = useAuthLogout()
const globalLoading = useGlobalLoading()
const { info, success } = useGlobalToast()
const authStore = useAuthStore()
const user = computed(() => authStore.user)
const isAuthenticated = computed(() => authStore.isAuthenticated)
const profileName = computed(() => user.value?.displayName || '暂无登录')
const avatarText = computed(() => profileName.value.slice(0, 1))
/** 本地即时预览（新选图片 / 刚保存的地址），回退到后端签名地址。 */
const avatarPreview = ref('')
const avatarSrc = computed(() => avatarPreview.value || user.value?.avatarUrl || '')
const avatarUploading = ref(false)
const avatarSheetVisible = ref(false)
const phoneText = computed(() => maskPhone(user.value?.phone))
const emailText = computed(() => user.value?.email || '')
const identityBound = computed(() => Boolean(user.value?.businessIdentity))
/** 业务身份：绑定后不可修改，未绑定给出绑定入口。 */
const businessIdentityText = computed(() => {
  if (!identityBound.value) {
    return '未绑定'
  }
  const labels: Record<string, string> = { GENERAL: '普通用户', DESIGNER: '设计师' }
  const label = labels[user.value?.businessIdentity || ''] || '普通用户'
  return user.value?.companyName ? `${label} · ${user.value.companyName}` : label
})
const infoItems = computed<ProfileInfoItem[]>(() => [
  {
    key: 'name',
    label: '用户名',
    value: profileName.value,
    icon: 'i-my-icons-profile',
    tone: 'is-primary',
    placeholder: false,
    editable: true,
  },
  {
    key: 'phone',
    label: '手机号',
    value: phoneText.value || '未绑定手机号',
    icon: 'i-my-icons-phone',
    tone: 'is-energy',
    placeholder: !phoneText.value,
    editable: false,
  },
  {
    key: 'email',
    label: '邮箱',
    value: emailText.value || '未设置邮箱',
    icon: 'i-my-icons-email',
    tone: 'is-ai',
    placeholder: !emailText.value,
    editable: false,
  },
])

const avatarActions = [
  { name: '拍照', key: 'camera' },
  { name: '从相册选择', key: 'album' },
]

onShow(() => {
  if (!isAuthenticated.value) {
    requireLogin({ showToast: false })
    return
  }
  void refreshClientInfo()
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

/** 头像展示地址由后端按需签名，有效期有限，进入页面时刷新一次。 */
async function refreshClientInfo() {
  try {
    const response = await authApi.getClientInfo().send() as ApiEnvelope<ClientInfo>
    if (response.data?.user && response.data?.capabilities) {
      authStore.setClientInfo(response.data)
    }
  }
  catch {
    // 请求层统一处理会话失效，页面继续使用本地缓存资料。
  }
}

function openAvatarSheet() {
  if (avatarUploading.value) {
    return
  }
  avatarSheetVisible.value = true
}

async function handleAvatarSelect(event: { item?: { key?: string } }) {
  const source = event.item?.key === 'camera' ? 'camera' : 'album'
  avatarSheetVisible.value = false
  if (avatarUploading.value) {
    return
  }
  try {
    const image = await chooseAvatarImage(source)
    if (!image) {
      return
    }
    await commitAvatar({ name: image.name, path: image.path, mime: image.mime, size: image.size })
  }
  catch (error) {
    reportAvatarError(error)
  }
}

/**
 * 小程序头像：`open-type="chooseAvatar"` 是微信当前唯一的头像获取入口，
 * 用户可选择「用微信头像」或从相册选取，拿到的是临时文件，仍需上传到对象存储。
 */
async function handleWechatChooseAvatar(event: unknown) {
  const detail = (event as { detail?: { avatarUrl?: string } } | null | undefined)?.detail
  const path = detail?.avatarUrl || ''
  if (!path || avatarUploading.value) {
    return
  }
  try {
    await commitAvatar({ name: path.split('/').pop() || 'avatar.jpg', path })
  }
  catch (error) {
    reportAvatarError(error)
  }
}

async function commitAvatar(image: { name: string, path: string, mime?: string, size?: number }) {
  avatarUploading.value = true
  globalLoading.loading('正在上传头像...')
  avatarPreview.value = image.path
  try {
    const saved = await saveAvatar(image)
    authStore.patchUser({ avatarFileId: saved.avatarFileId, avatarUrl: saved.avatarUrl })
    avatarPreview.value = saved.avatarUrl || image.path
    success('头像已更新')
  }
  catch (error) {
    avatarPreview.value = ''
    throw error
  }
  finally {
    avatarUploading.value = false
    globalLoading.close()
  }
}

function reportAvatarError(error: unknown) {
  const message = avatarErrorMessage(error)
  if (message) {
    info(message)
  }
}

/** 小程序 `input type="nickname"` 会唤起微信昵称推荐，其他端保持普通文本输入。 */
const nameEditorType = computed<'nickname' | 'text'>(() => {
  // #ifdef MP-WEIXIN
  return 'nickname'
  // #endif
  // #ifndef MP-WEIXIN
  return 'text'
  // #endif
})

const nameEditorVisible = ref(false)
const nameDraft = ref('')
const nameSaving = ref(false)
const nameInputFocus = ref(false)
const trimmedName = computed(() => nameDraft.value.trim())
const canSaveName = computed(() => !nameSaving.value && trimmedName.value.length > 0 && trimmedName.value.length <= MAX_NAME_LENGTH)

function editName() {
  if (nameSaving.value) {
    return
  }
  nameDraft.value = user.value?.displayName || ''
  nameEditorVisible.value = true
  // 弹层动画结束后再聚焦：小程序聚焦后才会弹出微信昵称推荐。
  setTimeout(() => {
    nameInputFocus.value = true
  }, 300)
}

function closeNameEditor() {
  if (nameSaving.value) {
    return
  }
  nameInputFocus.value = false
  nameEditorVisible.value = false
}

function syncNameDraft(event: { detail?: { value?: string } }) {
  const value = event?.detail?.value
  if (typeof value === 'string') {
    nameDraft.value = value
  }
}

async function confirmName() {
  if (!canSaveName.value) {
    info(trimmedName.value ? `用户名不能超过 ${MAX_NAME_LENGTH} 个字符` : '用户名不能为空')
    return
  }
  if (trimmedName.value === (user.value?.displayName || '')) {
    nameEditorVisible.value = false
    return
  }
  nameSaving.value = true
  globalLoading.loading('正在保存...')
  try {
    await profileApi.updateBasic({ displayName: trimmedName.value }).send()
    authStore.patchUser({ displayName: trimmedName.value })
    success('用户名已更新')
    nameEditorVisible.value = false
  }
  finally {
    nameSaving.value = false
    globalLoading.close()
  }
}

function openIdentityBind() {
  if (identityBound.value) {
    info('身份已绑定，不能修改')
    return
  }
  router.push(buildIdentityBindLocation(''))
}

function handleItemClick(item: ProfileInfoItem) {
  if (item.key === 'name') {
    editName()
  }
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
              <!-- #ifdef MP-WEIXIN -->
              <button
                class="pi-avatar pi-avatar--button app-pressable"
                open-type="chooseAvatar"
                :disabled="avatarUploading"
                aria-label="修改头像"
                @chooseavatar="handleWechatChooseAvatar"
              >
                <wd-avatar
                  :src="avatarSrc"
                  :text="avatarText"
                  size="112rpx"
                  shape="round"
                  bg-color="var(--app-action-primary)"
                  color="var(--app-text-inverse)"
                />
                <view class="pi-avatar__badge">
                  <wd-icon name="camera" size="24rpx" color="var(--app-text-inverse)" />
                </view>
              </button>
              <!-- #endif -->
              <!-- #ifndef MP-WEIXIN -->
              <view class="pi-avatar app-pressable" role="button" aria-label="修改头像" @click="openAvatarSheet">
                <wd-avatar
                  :src="avatarSrc"
                  :text="avatarText"
                  size="112rpx"
                  shape="round"
                  bg-color="var(--app-action-primary)"
                  color="var(--app-text-inverse)"
                />
                <view class="pi-avatar__badge">
                  <wd-icon name="camera" size="24rpx" color="var(--app-text-inverse)" />
                </view>
              </view>
              <!-- #endif -->
              <view class="min-w-0 flex-1">
                <view class="pi-header__name truncate">
                  {{ profileName }}
                </view>
                <view class="mt-2 flex items-center">
                  <text class="pi-header__role">
                    {{ businessIdentityText }}
                  </text>
                  <text v-if="!identityBound" class="pi-header__bind" @click="openIdentityBind">
                    去绑定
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
            :is-link="item.editable"
            @click="handleItemClick(item)"
          >
            <template #prefix>
              <view class="pi-icon app-tone relative top-[-3px]">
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

    <!-- #ifndef MP-WEIXIN -->
    <wd-action-sheet
      v-model="avatarSheetVisible"
      root-portal
      title="修改头像"
      cancel-text="取消"
      :actions="avatarActions"
      :close-on-click-action="true"
      @select="handleAvatarSelect"
    />
    <!-- #endif -->

    <wd-popup
      v-model="nameEditorVisible"
      position="bottom"
      :z-index="2000"
      :close-on-click-modal="false"
      custom-class="pi-name-popup"
      @close="closeNameEditor"
    >
      <view class="pi-name">
        <view class="pi-name__header">
          <text class="pi-name__title">
            修改用户名
          </text>
          <view class="pi-name__close app-pressable" @click="closeNameEditor">
            <wd-icon name="close" size="32rpx" color="var(--app-text-tertiary)" />
          </view>
        </view>

        <view class="pi-name__field">
          <text class="pi-name__label">
            用户名
          </text>
          <input
            class="pi-name__input"
            :type="nameEditorType"
            :value="nameDraft"
            :focus="nameInputFocus"
            :maxlength="MAX_NAME_LENGTH"
            placeholder="请输入用户名"
            placeholder-class="pi-name__placeholder"
            @input="syncNameDraft"
            @blur="syncNameDraft"
            @change="syncNameDraft"
          >
        </view>

        <view class="pi-name__meta">
          <!-- #ifdef MP-WEIXIN -->
          <text class="pi-name__hint">
            点击输入框可用微信昵称，也可自行输入
          </text>
          <!-- #endif -->
          <!-- #ifndef MP-WEIXIN -->
          <text class="pi-name__hint">
            用户名将展示在项目协作与 AI 对话中
          </text>
          <!-- #endif -->
          <text class="pi-name__count" :class="{ 'pi-name__count--warn': trimmedName.length > MAX_NAME_LENGTH }">
            {{ trimmedName.length }}/{{ MAX_NAME_LENGTH }}
          </text>
        </view>

        <view class="pi-name__actions">
          <wd-button custom-class="pi-name__btn" :disabled="nameSaving" @click="closeNameEditor">
            取消
          </wd-button>
          <wd-button
            type="primary"
            custom-class="pi-name__btn"
            :loading="nameSaving"
            :disabled="!canSaveName"
            @click="confirmName"
          >
            保存
          </wd-button>
        </view>
      </view>
    </wd-popup>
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
  position: relative;
  flex-shrink: 0;
  margin-right: 24rpx;
  padding: 8rpx;
  border-radius: var(--app-radius-pill);
  background: var(--app-action-primary-soft);
}

.pi-avatar__badge {
  position: absolute;
  right: 0;
  bottom: 4rpx;
  display: flex;
  width: 40rpx;
  height: 40rpx;
  align-items: center;
  justify-content: center;
  border: 2rpx solid var(--app-bg-surface);
  border-radius: 50%;
  background: var(--app-action-primary);
}

/* 小程序 chooseAvatar 按钮：抹掉原生 button 外观，只保留头像样式 */
.pi-avatar--button {
  margin: 0 24rpx 0 0;
  padding: 8rpx;
  overflow: visible;
  border: 0;
  background: var(--app-action-primary-soft);
  line-height: 1;
}

.pi-avatar--button::after {
  border: none;
}

.pi-avatar--button[disabled] {
  opacity: 0.7;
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

.pi-header__bind {
  margin-left: 16rpx;
  color: var(--app-action-primary);
  font-size: 22rpx;
  font-weight: 600;
  line-height: 32rpx;
}

.pi-header__hint {
  margin-top: 8rpx;
  color: var(--app-text-tertiary);
  font-size: 20rpx;
  line-height: 28rpx;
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
  width: 38rpx;
  height: 38rpx;
}

.pi-tip {
  color: var(--app-text-tertiary);
}

.pi-name {
  box-sizing: border-box;
  padding: 32rpx 32rpx calc(24rpx + env(safe-area-inset-bottom));
  background: var(--app-bg-surface);
}

:deep(.pi-name-popup) {
  background: var(--app-bg-surface);
}

.pi-name__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pi-name__title {
  color: var(--app-text-primary);
  font-size: 32rpx;
  font-weight: 700;
  line-height: 44rpx;
}

.pi-name__close {
  padding: 4rpx;
}

.pi-name__field {
  display: flex;
  align-items: center;
  margin-top: 28rpx;
  padding: 24rpx 28rpx;
  border-radius: var(--app-radius-md);
  background: var(--app-bg-soft);
}

.pi-name__label {
  flex-shrink: 0;
  margin-right: 20rpx;
  color: var(--app-text-secondary);
  font-size: 28rpx;
}

.pi-name__input {
  min-width: 0;
  flex: 1;
  color: var(--app-text-primary);
  font-size: 28rpx;
  line-height: 40rpx;
}

.pi-name__placeholder {
  color: var(--app-text-tertiary);
}

.pi-name__meta {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-top: 12rpx;
}

.pi-name__hint {
  min-width: 0;
  flex: 1;
  color: var(--app-text-tertiary);
  font-size: 22rpx;
  line-height: 32rpx;
}

.pi-name__count {
  flex-shrink: 0;
  margin-left: 16rpx;
  color: var(--app-text-tertiary);
  font-size: 22rpx;
  line-height: 32rpx;
}

.pi-name__count--warn {
  color: var(--app-danger);
}

.pi-name__actions {
  display: flex;
  gap: 20rpx;
  margin-top: 32rpx;
}

:deep(.pi-name__btn) {
  flex: 1;
  min-height: 84rpx;
  border-radius: 999rpx;
}

.pi-logout {
  color: var(--app-text-tertiary);
  font-size: 26rpx;
  line-height: 36rpx;
}
</style>
