import { useCallback } from 'react'
import { useRouter } from '@tanstack/react-router'

/**
 * 详情页返回：优先回退浏览器历史，保留上一页的 URL（含 search 参数）与滚动位置；
 * 从分享链接、通知直达时没有可回退的历史，落到调用方给的兜底列表页。
 *
 * 注意：只有把筛选条件放进 URL search 的列表页（如 users、tasks）才能靠回退还原筛选；
 * 筛选存在组件 state 的列表页，回退只是回到同一路径，条件仍会重置。
 */
export function useGoBack(fallback: () => void): () => void {
  const { history } = useRouter()

  return useCallback(() => {
    if (history.canGoBack()) {
      history.back()
      return
    }
    fallback()
  }, [fallback, history])
}
