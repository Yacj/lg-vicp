<script setup lang="ts">
import type { ApiEnvelope } from '@/api/types'
import { profileBusinessApi } from '@/api/modules/selection'
import { applyAuthRedirect, getLoginRedirect } from '@/utils/authRedirect'

definePage({
  name: 'identity-bind',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
    navigationBarTitleText: '身份绑定',
  },
})

type BusinessIdentity = 'GENERAL' | 'DESIGNER'

interface IdentityOption {
  value: BusinessIdentity
  label: string
  description: string
  icon: string
}

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()
const globalDialog = useGlobalDialog()
const globalLoading = useGlobalLoading()
const { success } = useGlobalToast()

const identityOptions: IdentityOption[] = [
  {
    value: 'GENERAL',
    label: '普通用户',
    description: '查看项目资料、发起 AI 对话与分析',
    icon: 'i-my-icons-profile',
  },
  {
    value: 'DESIGNER',
    label: '设计师',
    description: '以设计方身份参与项目协作（单位选填）',
    icon: 'i-my-icons-project',
  },
]

const identity = ref<BusinessIdentity>('GENERAL')
const companyName = ref('')
const submitting = ref(false)

const boundIdentity = computed(() => authStore.user?.businessIdentity || null)
const alreadyBound = computed(() => Boolean(boundIdentity.value))
const redirectTarget = computed(() => getLoginRedirect(route))
const isDesigner = computed(() => identity.value === 'DESIGNER')
const selectedLabel = computed(() => identityOptions.find(item => item.value === identity.value)?.label || '普通用户')
const canSubmit = computed(() => !submitting.value)

onMounted(() => {
  // 未登录或已绑定身份时不停留在此页：绑定页只在登录后、身份为空时出现。
  if (!authStore.isAuthenticated) {
    router.replace({ name: 'login' }).catch(() => {})
    return
  }
  if (alreadyBound.value) {
    void leave()
  }
})

function selectIdentity(value: BusinessIdentity) {
  if (submitting.value || alreadyBound.value) {
    return
  }
  identity.value = value
}

function requestSubmit() {
  if (submitting.value || alreadyBound.value) {
    return
  }
  globalDialog.confirm({
    title: '确认绑定身份',
    msg: `你将绑定为「${selectedLabel.value}」。身份绑定后不可修改，请确认无误。`,
    confirmButtonText: '确认绑定',
    cancelButtonText: '再想想',
    success() {
      void submit()
    },
  })
}

async function submit() {
  if (submitting.value) {
    return
  }
  submitting.value = true
  globalLoading.loading('正在绑定身份...')
  try {
    const response = await profileBusinessApi.update({
      businessIdentity: identity.value,
      companyName: isDesigner.value ? companyName.value.trim() : null,
    }).send() as ApiEnvelope<{ businessIdentity: BusinessIdentity, companyName?: string | null }>
    authStore.patchUser({
      businessIdentity: response.data.businessIdentity,
      companyName: response.data.companyName ?? null,
    })
    success('身份绑定成功')
    await leave()
  }
  finally {
    submitting.value = false
    globalLoading.close()
  }
}

async function leave() {
  await applyAuthRedirect(router, redirectTarget.value)
}
</script>

<template>
  <view class="app-page app-page--immersive app-page--login identity-page box-border min-h-screen flex flex-col">
    <wd-navbar
      custom-class="!bg-transparent"
      safe-area-inset-top
      title=""
    />

    <view class="min-h-0 flex flex-1 flex-col px-5 pt-6">
      <view class="identity-content w-full">
        <view class="text-6 font-bold leading-8">
          完善你的身份
        </view>
        <view class="mt-7 flex flex-col gap-3">
          <view
            v-for="option in identityOptions"
            :key="option.value"
            class="identity-option app-pressable"
            :class="{ 'identity-option--on': identity === option.value }"
            role="button"
            :aria-label="option.label"
            @click="selectIdentity(option.value)"
          >
            <view class="identity-option__icon app-tone" :class="identity === option.value ? 'is-primary' : 'is-neutral'">
              <view class="identity-option__glyph" :class="option.icon" />
            </view>
            <view class="min-w-0 flex-1">
              <view class="identity-option__label">
                {{ option.label }}
              </view>
            </view>
            <view class="identity-option__radio" :class="{ 'identity-option__radio--on': identity === option.value }" />
          </view>
        </view>

        <view v-if="isDesigner" class="mt-5">
          <wd-input
            v-model="companyName"
            label="单位"
            placeholder="单位名称（选填）"
            :maxlength="60"
            clearable
            no-border
            custom-class="identity-input"
          />
        </view>
      </view>
    </view>

    <view class="identity-footer box-border px-5 pb-6">
      <wd-button
        type="primary"
        block
        custom-class="identity-submit"
        :loading="submitting"
        :disabled="!canSubmit"
        @click="requestSubmit"
      >
        确认绑定
      </wd-button>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.identity-page {
  overflow: hidden;
}

.identity-content {
  max-width: 640rpx;
}

.identity-option {
  display: flex;
  align-items: center;
  padding: 28rpx 24rpx;
  border: 1px solid var(--app-border-default);
  border-radius: var(--app-radius-md);
  background: var(--app-bg-surface);
  transition: border-color 0.2s ease, background 0.2s ease;
}

.identity-option--on {
  border-color: var(--app-action-primary);
  background: var(--app-action-primary-soft);
}

.identity-option__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 72rpx;
  height: 72rpx;
  margin-right: 20rpx;
  border-radius: 20rpx;
}

.identity-option__glyph {
  width: 36rpx;
  height: 36rpx;
}

.identity-option__label {
  color: var(--app-text-primary);
  font-size: 30rpx;
  font-weight: 600;
  line-height: 42rpx;
}

.identity-option__radio {
  flex-shrink: 0;
  width: 34rpx;
  height: 34rpx;
  margin-left: 16rpx;
  border: 2rpx solid var(--app-border-default);
  border-radius: 50%;
  box-sizing: border-box;
}

.identity-option__radio--on {
  border: 9rpx solid var(--app-action-primary);
}

:deep(.identity-input) {
  overflow: hidden;
  border-radius: 999rpx;
  background: var(--app-login-input-bg);
  padding: 24rpx;
}

:deep(.identity-input .wd-input__inner) {
  background: transparent;
}

.identity-footer {
  flex-shrink: 0;
  padding-bottom: calc(24rpx + env(safe-area-inset-bottom));
}

:deep(.identity-submit) {
  min-height: 88rpx;
  border-radius: 999rpx;
}
</style>
