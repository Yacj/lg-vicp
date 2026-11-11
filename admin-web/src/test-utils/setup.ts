/**
 * Vitest 浏览器模式全局装配。
 *
 * 必须加载真实样式表：Base UI 的浮层依赖 `fixed` / `z-index` 等实际样式完成
 * 堆叠与命中测试，缺失样式会让全屏的 `InternalBackdrop` 覆盖弹窗内容，
 * 导致指针事件被拦截的假失败。
 */
import '@/styles/index.css'
