import { useQuery } from '@tanstack/react-query'
import { fetchKnowledgeCategories } from '@/api/modules/knowledge'

/** 资料分类是被多处复用的字典型数据（列表筛选、新建弹窗、分类管理互相影响） */
export function useKnowledgeCategories(enabled = true) {
  return useQuery({
    enabled,
    queryFn: ({ signal }) => fetchKnowledgeCategories(signal),
    queryKey: ['knowledge-categories'],
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
}
