import type { PageResult } from '@/types/api'
import type { ProductSpec } from '@/types/masterdata'
import { api } from '@/api/http/client'

const MASTERDATA_PREFIX = '/api/v1/platform/masterdata'

/** 已发布产品规格：热工计算的产品来源，只读 */
export function fetchPublishedProductSpecs(
  query: {
    page?: number
    pageSize?: number
    seriesId?: string
    specClass?: string
    keyword?: string
  },
  signal?: AbortSignal
): Promise<PageResult<ProductSpec>> {
  return api.get<PageResult<ProductSpec>>(
    `${MASTERDATA_PREFIX}/published/product-specs`,
    { params: query, signal }
  )
}
