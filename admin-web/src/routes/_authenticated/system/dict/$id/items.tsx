import { createFileRoute } from '@tanstack/react-router'
import { DictItemsRoute } from '@/features/system/dict/dict-items-route'

/**
 * 字典项：种子未收录此菜单，作为 `/system/dict` 的隐藏详情路由，
 * 字典名通过 `?name=` 带入，返回时回字典列表。
 */
export const Route = createFileRoute('/_authenticated/system/dict/$id/items')({
  component: DictItemsRoute,
  validateSearch: (search: Record<string, unknown>) => ({
    name: typeof search.name === 'string' ? search.name : undefined,
  }),
})
