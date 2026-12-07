import { computed, onMounted, onUnmounted, ref } from 'vue'

const keyboardHeight = ref(0)
const viewportHeight = ref(0)

interface KeyboardHeightEvent {
  height: number
}

interface WindowResizeEvent {
  size: {
    windowHeight: number
  }
}

function setKeyboardHeight(height: number) {
  keyboardHeight.value = Math.max(0, height)
}

/**
 * 键盘高度在不同链路上的形状不一样：
 * - `uni.onKeyboardHeightChange` / `wd-textarea` 抛出的是 `{ height }`
 * - 小程序原生 textarea 事件是 `{ detail: { height } }`
 * 读不到时返回 null，避免把已经拿到的高度覆盖成 0。
 */
export function readKeyboardHeight(payload: unknown): number | null {
  if (typeof payload === 'number' && Number.isFinite(payload)) {
    return Math.max(0, payload)
  }
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const record = payload as { height?: unknown, detail?: unknown, __args__?: unknown }
  if (Array.isArray(record.__args__) && record.__args__.length > 0) {
    return readKeyboardHeight(record.__args__[0])
  }

  const detail = record.detail
  if (detail && typeof detail === 'object') {
    const detailRecord = detail as { height?: unknown, __args__?: unknown }
    if (Array.isArray(detailRecord.__args__) && detailRecord.__args__.length > 0) {
      return readKeyboardHeight(detailRecord.__args__[0])
    }
    if (typeof detailRecord.height === 'number' && Number.isFinite(detailRecord.height)) {
      return Math.max(0, detailRecord.height)
    }
  }

  if (typeof record.height === 'number' && Number.isFinite(record.height)) {
    return Math.max(0, record.height)
  }
  return null
}

/** 供输入组件在 keyboardheightchange 事件里回补键盘高度。 */
export function reportKeyboardHeight(height: number) {
  setKeyboardHeight(height)
}

/** 只读共享键盘高度，不注册监听，避免组件卸载时把高度清零。 */
export function useKeyboardInset() {
  return computed(() => keyboardHeight.value)
}

function setViewportHeight(height: number) {
  if (height > 0) {
    viewportHeight.value = height
  }
}

export function useKeyboardVisibility() {
  const isKeyboardVisible = computed(() => keyboardHeight.value > 0)

  function handleKeyboardHeightChange(event: KeyboardHeightEvent) {
    setKeyboardHeight(event.height)
  }

  function handleWindowResize(event: WindowResizeEvent) {
    // #ifdef MP-WEIXIN
    // 自定义导航下小程序 webview 占满整屏，windowHeight 会少算状态栏，用 screenHeight 才能铺满
    setViewportHeight(uni.getSystemInfoSync().screenHeight)
    // #endif
    // #ifndef MP-WEIXIN
    setViewportHeight(event.size.windowHeight)
    // #endif
  }

  // #ifdef H5
  let visualViewport: VisualViewport | null = null
  let handleViewportResize: (() => void) | null = null
  let maximumViewportHeight = 0
  // #endif

  onMounted(() => {
    const systemInfo = uni.getSystemInfoSync()
    // #ifdef MP-WEIXIN
    setViewportHeight(systemInfo.screenHeight)
    // #endif
    // #ifndef MP-WEIXIN
    setViewportHeight(systemInfo.windowHeight)
    // #endif
    uni.onWindowResize(handleWindowResize)

    // #ifdef APP-PLUS || MP-WEIXIN
    uni.onKeyboardHeightChange(handleKeyboardHeightChange)
    // #endif

    // #ifdef H5
    visualViewport = window.visualViewport
    if (visualViewport) {
      maximumViewportHeight = Math.max(window.innerHeight, visualViewport.height)
      handleViewportResize = () => {
        const activeElement = document.activeElement
        const isEditable = activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement
        if (!isEditable) {
          maximumViewportHeight = Math.max(maximumViewportHeight, visualViewport!.height)
        }
        const coveredHeight = maximumViewportHeight - visualViewport!.height + visualViewport!.offsetTop
        setViewportHeight(visualViewport!.height)
        setKeyboardHeight(isEditable && coveredHeight > 120 ? coveredHeight : 0)
      }
      visualViewport.addEventListener('resize', handleViewportResize)
      visualViewport.addEventListener('scroll', handleViewportResize)
    }
    // #endif
  })

  onUnmounted(() => {
    uni.offWindowResize(handleWindowResize)

    // #ifdef APP-PLUS || MP-WEIXIN
    uni.offKeyboardHeightChange(handleKeyboardHeightChange)
    // #endif

    // #ifdef H5
    if (visualViewport && handleViewportResize) {
      visualViewport.removeEventListener('resize', handleViewportResize)
      visualViewport.removeEventListener('scroll', handleViewportResize)
    }
    // #endif
    setKeyboardHeight(0)
  })

  return {
    keyboardHeight: computed(() => keyboardHeight.value),
    viewportHeight: computed(() => viewportHeight.value),
    isKeyboardVisible,
  }
}
