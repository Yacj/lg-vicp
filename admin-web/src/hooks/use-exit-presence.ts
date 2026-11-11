import { useCallback, useState } from 'react'

/**
 * 弹窗内容「挂载期」跟随开关，但关闭时延后到退出动画结束再卸载。
 *
 * Base UI 在关闭时会让弹窗容器继续留在 DOM 里播完退出动画；如果内容跟着
 * `open` 立刻卸载，容器会在关闭的第一帧从整块表单塌成标题栏高度，
 * 只剩一个空壳淡出——看起来像「内容瞬间消失、弹窗却还赖着」。
 *
 * 用法：
 * ```tsx
 * const { present, onOpenChangeComplete } = useExitPresence(open)
 * <Dialog open={open} onOpenChangeComplete={onOpenChangeComplete} …>
 *   <DialogContent>{present ? <Body key={…} /> : null}</DialogContent>
 * </Dialog>
 * ```
 * `present` 只在动画真正结束时转 false，所以要重置表单仍可靠 `key` 重挂载。
 */
export function useExitPresence(open: boolean) {
  const [present, setPresent] = useState(open)

  // 打开时同步挂载（渲染期派生，避免多一帧空白）
  if (open && !present) {
    setPresent(true)
  }

  const onOpenChangeComplete = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setPresent(false)
    }
  }, [])

  return { present, onOpenChangeComplete }
}
