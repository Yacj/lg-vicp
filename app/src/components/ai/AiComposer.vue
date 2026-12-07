<script setup lang="ts">
import type { ChatImageDraft } from '@/composables/useChatImageUpload'
import { readKeyboardHeight, reportKeyboardHeight } from '@/composables/useKeyboardVisibility'
import { useVoiceInput } from '@/composables/useVoiceInput'
import { isWechatMiniProgram } from '@/services/platform'

const props = defineProps<{
  modelValue: string
  active: boolean
  streaming: boolean
  disabled?: boolean
  attachments?: ChatImageDraft[]
  uploading?: boolean
  placeholder?: string
  statusText?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:active': [value: boolean]
  'send': []
  'stop': []
  'pick': [type: 'camera' | 'album']
  'remove-attachment': [key: string]
}>()

const sheetVisible = ref(false)
/** 语音模式：输入区换成「按住 说话」，按住录音、松手结束 */
const voiceMode = ref(false)
/** 上滑取消的位移阈值（px） */
const CANCEL_THRESHOLD = 60

const toast = useGlobalToast()

const { phase, cancelIntent, start, stop, markCancelIntent, reset } = useVoiceInput({
  onResult: handleVoiceResult,
})

const isRecording = computed(() => phase.value === 'recording')
const isRecognizing = computed(() => phase.value === 'recognizing')
const voiceActive = computed(() => isRecording.value || isRecognizing.value)
/** 语音态始终是单行胶囊，不进入多行输入卡片 */
const voiceSurface = computed(() => voiceMode.value || voiceActive.value)
const speakLabel = computed(() => {
  if (isRecognizing.value)
    return '识别中…'
  if (cancelIntent.value)
    return '松开取消'
  if (isRecording.value)
    return '松开结束'
  return '按住 说话'
})
const voiceDisabled = computed(() => props.streaming || Boolean(props.disabled) || Boolean(props.uploading))
const isMp = isWechatMiniProgram()
const placeholderText = computed(() => props.placeholder || '输入你的问题...')
/** 小程序原生 textarea 在原生层，遮罩盖不住它，继续用原生 placeholder；其余端用自绘占位保证与光标同基线 */
const showCustomPlaceholder = computed(() => !isMp && !props.modelValue)
const nativePlaceholder = computed(() => (isMp ? placeholderText.value : ''))
const canSend = computed(() => Boolean(props.modelValue.trim() || props.attachments?.length))
const statusLine = computed(() => {
  if (props.disabled)
    return '正在加载会话…'
  if (props.uploading)
    return '正在上传图片…'
  return props.statusText || ''
})
const attachDisabled = computed(() => props.streaming || Boolean(props.disabled) || Boolean(props.uploading) || voiceActive.value)
const sheetActions = [
  { name: '拍照' },
  { name: '从相册选择' },
]

/**
 * 收起态：未聚焦、无草稿/图片、非生成中、无弹层时，只保留一行空白输入条。
 * 语音模式自己也是这一行胶囊，不把卡片撑成多行。
 * 失焦后延迟收起，让「麦克风 / 键盘 / 发送」的点击先于收起生效，避免按钮被抽走吃掉点击。
 */
const focused = ref(false)
const expanded = ref(false)
/** 主动聚焦开关：点整条输入条任意位置都能拉起键盘 */
const autoFocus = ref(false)
/** H5/App 的 custom-textarea-class 落在 uni-textarea 外层，小程序落在原生 textarea 上，相关样式写在全局样式表里 */
const textareaClass = 'ai-composer__textarea ai-composer__textarea--multi'
const hasContent = computed(() => Boolean(props.modelValue.trim() || props.attachments?.length))
const idle = computed(() => !focused.value && !hasContent.value && !props.streaming && !sheetVisible.value)
let collapseTimer: ReturnType<typeof setTimeout> | undefined
watch(idle, (isIdle) => {
  clearTimeout(collapseTimer)
  if (isIdle) {
    collapseTimer = setTimeout(() => {
      expanded.value = false
    }, 160)
  }
  else {
    expanded.value = true
  }
}, { immediate: true })

onUnmounted(() => {
  clearTimeout(collapseTimer)
  detachMouseListeners()
  reset()
})

function handleAction() {
  if (props.streaming) {
    emit('stop')
    return
  }
  if (!props.disabled && !props.uploading && canSend.value) {
    emit('send')
  }
}

function handleVoiceResult(text: string) {
  const merged = props.modelValue.trim() ? `${props.modelValue.trim()}\n${text}` : text
  emit('update:modelValue', merged)
  emit('update:active', true)
  voiceMode.value = false
}

/** 点麦克风：先换成「按住 说话」，手指按下后才开始录音 */
function enterVoiceMode() {
  if (voiceDisabled.value || voiceActive.value) {
    return
  }
  voiceMode.value = true
  focused.value = false
  autoFocus.value = false
  uni.hideKeyboard()
}

function exitVoiceMode() {
  if (isRecording.value) {
    markCancelIntent(true)
    void stop()
  }
  if (isRecognizing.value) {
    return
  }
  voiceMode.value = false
}

/** 当前这轮按住是否还按着，避免 touch 之后的鼠标事件再开一轮 */
let holding = false
let pressStartY = 0
let ignoreMouseUntil = 0

function beginHold(clientY: number) {
  if (holding || voiceDisabled.value || isRecognizing.value) {
    return
  }
  holding = true
  pressStartY = clientY
  markCancelIntent(false)
  start()
}

function moveHold(clientY: number) {
  if (!holding || !isRecording.value) {
    return
  }
  markCancelIntent(pressStartY - clientY > CANCEL_THRESHOLD)
}

async function endHold() {
  if (!holding) {
    return
  }
  holding = false
  detachMouseListeners()
  if (!isRecording.value) {
    return
  }
  const outcome = await stop()
  if (outcome.cancelled && outcome.reason === 'tooShort') {
    toast.info('说话时间太短')
  }
}

function handleTouchStart(event: TouchEvent) {
  ignoreMouseUntil = Date.now() + 800
  beginHold(event.touches[0]?.clientY ?? 0)
}

function handleTouchMove(event: TouchEvent) {
  moveHold(event.touches[0]?.clientY ?? pressStartY)
}

function handleTouchEnd() {
  ignoreMouseUntil = Date.now() + 800
  void endHold()
}

function handleTouchCancel() {
  if (holding) {
    markCancelIntent(true)
  }
  void endHold()
}

function handleMouseMove(event: MouseEvent) {
  moveHold(event.clientY)
}

function handleMouseUp() {
  if (Date.now() < ignoreMouseUntil) {
    detachMouseListeners()
    return
  }
  void endHold()
}

function detachMouseListeners() {
  if (typeof window === 'undefined') {
    return
  }
  window.removeEventListener('mousemove', handleMouseMove)
  window.removeEventListener('mouseup', handleMouseUp)
}

function handleMouseDown(event: MouseEvent) {
  if (Date.now() < ignoreMouseUntil || typeof window === 'undefined') {
    return
  }
  beginHold(event.clientY)
  window.addEventListener('mousemove', handleMouseMove)
  window.addEventListener('mouseup', handleMouseUp)
}

function handleKeyboardHeightChange(payload: unknown) {
  const height = readKeyboardHeight(payload)
  if (height === null) {
    return
  }
  reportKeyboardHeight(height)
}

function handleFocus(payload: unknown) {
  focused.value = true
  emit('update:active', true)
  const height = readKeyboardHeight(payload)
  if (height) {
    reportKeyboardHeight(height)
  }
}

function handleBlur() {
  focused.value = false
  autoFocus.value = false
  emit('update:active', false)
}

/** 收起态点整条输入条：先撑开成完整输入框，输入框挂载后再聚焦拉起键盘 */
function requestFocus() {
  if (props.disabled || voiceActive.value || voiceMode.value) {
    return
  }
  if (!expanded.value) {
    expanded.value = true
    nextTick(() => {
      autoFocus.value = true
    })
  }
}

function openAttachSheet() {
  if (attachDisabled.value) {
    return
  }
  sheetVisible.value = true
}

function onSheetSelect({ index }: { index: number }) {
  emit('pick', index === 0 ? 'camera' : 'album')
}

function previewDraft(draft: ChatImageDraft) {
  const urls = (props.attachments || []).map(item => item.path)
  uni.previewImage({
    urls,
    current: draft.path,
  })
}
</script>

<template>
  <view class="ai-composer-wrap">
    <view class="ai-composer app-panel-flat" :class="{ 'is-collapsed': !expanded || voiceSurface }">
      <view v-if="attachments?.length && !voiceSurface" class="ai-composer__thumbs mb-2">
        <view
          v-for="item in attachments"
          :key="item.key"
          class="ai-composer__thumb"
        >
          <image
            class="ai-composer__thumb-image"
            :src="item.path"
            mode="aspectFill"
            @click="previewDraft(item)"
          />
          <view
            class="ai-composer__thumb-remove"
            aria-label="删除图片"
            @click.stop="emit('remove-attachment', item.key)"
          >
            <wd-icon name="close" size="22rpx" color="var(--app-text-inverse)" />
          </view>
          <view v-if="item.status === 'uploading'" class="ai-composer__thumb-mask">
            <wd-loading size="28rpx" color="var(--app-text-inverse)" />
          </view>
          <view v-else-if="item.status === 'failed'" class="ai-composer__thumb-mask ai-composer__thumb-mask--failed">
            <text class="text-2">
              失败
            </text>
          </view>
        </view>
      </view>

      <view v-if="statusLine && expanded && !voiceSurface" class="ai-composer__status app-tertiary text-2.5">
        {{ statusLine }}
      </view>

      <!-- 语音：和文字输入同一条胶囊。键盘图标在左，说话在中间，发送在右 -->
      <view v-if="voiceSurface" class="ai-composer__bar">
        <view
          class="ai-composer__icon-btn flex items-center justify-center"
          :class="{ 'is-disabled': isRecognizing }"
          aria-label="切换到键盘"
          @click.stop="exitVoiceMode"
        >
          <wd-icon name="keyboard" size="40rpx" color="var(--app-text-secondary)" />
        </view>
        <view
          class="ai-composer__speak"
          :class="{
            'is-stop': isRecording && !cancelIntent,
            'is-cancel': cancelIntent,
            'is-disabled': voiceDisabled && !isRecording,
          }"
          @touchstart.stop.prevent="handleTouchStart"
          @touchmove.stop.prevent="handleTouchMove"
          @touchend.stop.prevent="handleTouchEnd"
          @touchcancel.stop="handleTouchCancel"
          @mousedown.stop.prevent="handleMouseDown"
          @mouseup.stop="handleMouseUp"
        >
          <view v-if="voiceActive" class="ai-composer__voice-waves flex items-center justify-center gap-1">
            <view
              v-for="bar in 4"
              :key="bar"
              class="ai-composer__voice-wave"
              :class="{ 'is-recognizing': isRecognizing }"
              :style="{ animationDelay: `${(bar - 1) * 90}ms` }"
            />
          </view>
          <text>{{ speakLabel }}</text>
        </view>
        <view class="ai-composer__send-wrap">
          <wd-button
            :type="props.streaming ? 'warning' : 'primary'"
            size="mini"
            :icon="props.streaming ? 'close' : 'caret-up'"
            :disabled="!props.streaming && (disabled || uploading || !canSend || isRecognizing)"
            custom-class="ai-composer__send"
            :aria-label="props.streaming ? '停止生成' : '发送消息'"
            @click="handleAction"
          />
        </view>
      </view>

      <!-- 收起态：纯文本胶囊，不用原生 textarea，避免小程序上 line-height 失效、点不到、文字被裁 -->
      <view v-else-if="!expanded" class="ai-composer__idle">
        <view class="ai-composer__idle-main" @click="requestFocus">
          <text class="ai-composer__idle-text">
            {{ placeholderText }}
          </text>
        </view>
        <view
          class="ai-composer__icon-btn flex items-center justify-center"
          :class="{ 'is-disabled': voiceDisabled }"
          aria-label="语音输入"
          @click.stop="enterVoiceMode"
        >
          <text class="i-my-icons-mic text-4.5" />
        </view>
      </view>

      <!-- 展开态才挂载真正的输入框：文字贴顶、按钮在右下 -->
      <view v-else class="ai-composer__field">
        <wd-textarea
          :model-value="modelValue"
          :disabled="disabled"
          :cursor-spacing="0"
          :adjust-position="false"
          :fixed="isMp"
          :hold-keyboard="false"
          :disable-default-padding="true"
          :auto-height="false"
          :focus="autoFocus"
          confirm-type="send"
          :show-confirm-bar="false"
          :placeholder="nativePlaceholder"
          no-border
          :compact="true"
          custom-class="ai-composer__input"
          :custom-textarea-class="textareaClass"
          @focus="handleFocus"
          @blur="handleBlur"
          @confirm="handleAction"
          @keyboardheightchange="handleKeyboardHeightChange"
          @update:model-value="emit('update:modelValue', $event)"
        />
        <!-- 自绘占位：原生 textarea 的 placeholder 与文字基线对不齐，H5/App 统一用遮罩层 -->
        <view v-if="showCustomPlaceholder" class="ai-composer__placeholder">
          {{ placeholderText }}
        </view>
      </view>

      <!-- 展开后的文字输入才使用这一行操作区；语音态的键盘和发送已经在胶囊里 -->
      <view v-if="expanded && !voiceSurface" class="ai-composer__actions">
        <!-- <view
          class="ai-composer__icon-btn flex items-center justify-center"
          :class="{ 'is-disabled': attachDisabled }"
          aria-label="添加图片"
          @click="openAttachSheet"
        >
          <text class="i-my-icons-plus text-4.5" />
        </view> -->
        <view
          class="ai-composer__icon-btn flex items-center justify-center"
          :class="{ 'is-disabled': voiceDisabled }"
          aria-label="语音输入"
          @click="enterVoiceMode"
        >
          <text class="i-my-icons-mic text-4.5" />
        </view>
        <view class="ai-composer__send-wrap">
          <wd-button
            :type="props.streaming ? 'warning' : 'primary'"
            size="mini"
            :icon="props.streaming ? 'close' : 'caret-up'"
            :disabled="!props.streaming && (disabled || uploading || !canSend)"
            custom-class="ai-composer__send"
            :aria-label="props.streaming ? '停止生成' : '发送消息'"
            @click="handleAction"
          />
        </view>
      </view>
    </view>

    <view class="app-tertiary mt-2 text-center text-2.5">
      AI 内容可能存在误差，请结合项目规范核对
    </view>

    <wd-action-sheet
      v-model="sheetVisible"
      :actions="sheetActions"
      cancel-text="取消"
      :z-index="2000"
      @select="onSheetSelect"
    />
  </view>
</template>

<style lang="scss" scoped>
.ai-composer {
  /* wd-textarea 走官方 CSS 变量，避免内边距/行高把文字挤出输入框 */
  --wot-textarea-padding: 0;
  --wot-textarea-bg: transparent;
  --wot-textarea-inner-min-height: 48rpx;
  --wot-textarea-inner-line-height: 48rpx;
  --wot-textarea-inner-font-size: 28rpx;
  --wot-textarea-inner-color: var(--app-text-primary);
  --wot-textarea-inner-placeholder-color: var(--app-text-tertiary);

  display: flex;
  flex-direction: column;
  padding: 24rpx 24rpx 16rpx;
  border: 0.5px solid transparent;
  border-radius: 32rpx;
  background: var(--app-bg-surface);
  box-shadow: var(--app-shadow-input);
  /* 不做形状补间：收起/展开的中间态会露出错位的布局，直接切换更干净 */
  transition: none;
}

/* 收起态：没有任何内容的单行输入条，整条都可点 */
.ai-composer.is-collapsed {
  padding: 0 28rpx;
  border-radius: 999rpx;
}

.ai-composer__status {
  margin-bottom: 8rpx;
}

.ai-composer__field {
  position: relative;
  width: 100%;
  min-width: 0;
  height: 96rpx;
  /* 高度已固定，禁止出现滚动条；超出的内容由 textarea 自己滚 */
  overflow: hidden;
}

/* 收起态：纯文本胶囊，整条可点，文字靠 flex 垂直居中（原生 textarea 在小程序上不认 line-height） */
.ai-composer__idle {
  display: flex;
  align-items: center;
  gap: 8rpx;
  height: 92rpx;
}

.ai-composer__idle-main {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  height: 100%;
}

.ai-composer__idle-text {
  overflow: hidden;
  color: var(--app-text-tertiary);
  font-size: 28rpx;
  line-height: 48rpx;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ai-composer__placeholder {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  overflow: hidden;
  color: var(--app-text-tertiary);
  font-size: 28rpx;
  line-height: 48rpx;
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
}

.ai-composer__field :deep(.wd-textarea) {
  padding: 0;
  background: transparent;
}

.ai-composer__actions {
  position: relative;
  z-index: 5;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 12rpx;
  margin-top: 8rpx;
}

.ai-composer__send-wrap {
  flex-shrink: 0;
}

.ai-composer__thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.ai-composer__thumb {
  position: relative;
  width: 112rpx;
  height: 112rpx;
  overflow: hidden;
  border-radius: 16rpx;
  background: var(--app-bg-drawer);
}

.ai-composer__thumb-image {
  width: 100%;
  height: 100%;
}

.ai-composer__thumb-remove {
  position: absolute;
  top: 4rpx;
  right: 4rpx;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: rgb(0 0 0 / 45%);
}

.ai-composer__thumb-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--app-text-inverse);
  background: rgb(0 0 0 / 35%);
}

.ai-composer__thumb-mask--failed {
  background: rgb(0 0 0 / 50%);
}

.ai-composer__icon-btn {
  width: 64rpx;
  height: 64rpx;
  flex-shrink: 0;
  color: var(--app-text-secondary);
  border-radius: 50%;
  transition: color var(--app-transition-fast) ease, background-color var(--app-transition-fast) ease, transform var(--app-transition-fast) ease;
}

.ai-composer__icon-btn:active {
  color: var(--app-action-primary);
  background: var(--app-action-primary-soft);
  transform: scale(0.92);
}

.ai-composer__icon-btn.is-disabled {
  opacity: 0.4;
  pointer-events: none;
}

.ai-composer__send {
  width: 68rpx !important;
  height: 68rpx !important;
  min-width: 68rpx !important;
  padding: 0 !important;
  border-radius: 50% !important;
  box-shadow: none !important;
}

.ai-composer__bar {
  display: flex;
  align-items: center;
  gap: 8rpx;
  height: 92rpx;
}

.ai-composer__speak {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  min-width: 0;
  height: 100%;
  color: var(--app-text-primary);
  font-size: 32rpx;
  font-weight: 600;
  user-select: none;
}

.ai-composer__speak:active {
  color: var(--app-action-primary);
}

.ai-composer__speak.is-stop {
  color: var(--app-action-primary);
}

.ai-composer__speak.is-cancel {
  color: var(--app-danger);
}

.ai-composer__speak.is-disabled {
  opacity: 0.4;
  pointer-events: none;
}

.ai-composer__voice-waves {
  height: 28rpx;
}

.ai-composer__voice-wave {
  width: 8rpx;
  height: 100%;
  border-radius: 999rpx;
  background: var(--app-action-primary);
  transform-origin: center;
  animation: voice-wave 1s ease-in-out infinite;
}

.ai-composer__voice-wave.is-recognizing {
  animation: voice-wave-loading 1s ease-in-out infinite;
}

@keyframes voice-wave {
  0%,
  100% {
    transform: scaleY(0.3);
    opacity: 0.5;
  }

  50% {
    transform: scaleY(1);
    opacity: 1;
  }
}

@keyframes voice-wave-loading {
  0%,
  100% {
    transform: scaleY(0.4);
    opacity: 0.3;
  }

  50% {
    transform: scaleY(0.8);
    opacity: 0.7;
  }
}
</style>

<style lang="scss">
/* wd-textarea 根节点的默认内边距：用组件自身的 compact 也覆盖了，这里再兜一层 */
.ai-composer__input,
.ai-composer__input .wd-textarea__body {
  padding: 0 !important;
  background: transparent !important;
}

/* custom-class 落在 wd-button 根节点上，scoped 选择器套不到，尺寸放在这里 */
.ai-composer__send.wd-button {
  width: 64rpx !important;
  height: 64rpx !important;
  min-width: 64rpx !important;
  padding: 0 !important;
  border-radius: 50% !important;
  box-shadow: none !important;
}
</style>
