import { useParams, useSearch } from '@tanstack/react-router'
import { SystemDictItemsPage } from './items'

/** 路由适配层：从静态隐藏路由取字典 id 与名称 */
export function DictItemsRoute() {
  const { id } = useParams({ from: '/_authenticated/system/dict/$id/items' })
  const { name } = useSearch({ from: '/_authenticated/system/dict/$id/items' })

  return <SystemDictItemsPage dictionaryId={id} dictionaryName={name} />
}
