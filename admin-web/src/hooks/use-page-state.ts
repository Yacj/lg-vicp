import { useEffect, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import {
  readPageState,
  readScrollPosition,
  writePageState,
  writeScrollPosition,
} from '@/lib/page-state-cache'

/**
 * `useState` 的会话内持久版本：首次挂载优先读快照，之后每次变更写回。
 *
 * 用于列表页的筛选草稿、已应用条件、页码、页大小，以及树上展开态。
 * 因为条件被还原，`queryKey` 与离开前一致，TanStack Query 直接命中缓存，
 * 返回时首帧就有数据、不会闪空——这也是不需要 keep-alive 的主要原因。
 * 弹窗开关、正在编辑的行这类瞬时状态不要用它。
 */
export function usePageState<T>(
  key: string,
  initial: T | (() => T)
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const cached = readPageState<T>(key)
    if (cached !== undefined) return cached
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })

  useEffect(() => {
    writePageState(key, value)
  }, [key, value])

  return [value, setValue]
}

/**
 * 恢复滚动容器的滚动位置（表格纵向滚动落在 `Table` 的容器上）。
 *
 * 内容还没渲染出来时 `scrollTop` 会被夹到 0，所以先 rAF 重试，最多约 30 帧；
 * 滚动过程中持续写入快照，卸载时再补写一次，防止最后一小段滚动没触发事件。
 */
export function useScrollRestore(
  key: string | undefined,
  ref: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const element = ref.current
    if (!key || !element) return

    const target = readScrollPosition(key)
    let frame = 0
    let attempts = 0

    const restore = () => {
      if (!element.isConnected) return
      if (target <= 0) return
      element.scrollTop = target
      if (Math.abs(element.scrollTop - target) > 1 && attempts < 30) {
        attempts += 1
        frame = requestAnimationFrame(restore)
      }
    }
    frame = requestAnimationFrame(restore)

    const handleScroll = () => writeScrollPosition(key, element.scrollTop)
    element.addEventListener('scroll', handleScroll, { passive: true })

    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('scroll', handleScroll)
      writeScrollPosition(key, element.scrollTop)
    }
  }, [key, ref])
}
