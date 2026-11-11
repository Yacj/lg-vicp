import type { DateRangeValue } from '@/components/date-range-picker'

/** 采集结果的筛选条件：时间区间 / 数据源 / 关键词 */
export interface SiteFilterValue {
  /** 作用在采集时间，不冒充发布时间 */
  range: DateRangeValue | null
  keyword: string
  sourceId: string
}

export function createSiteFilterValue(): SiteFilterValue {
  return { range: null, keyword: '', sourceId: '' }
}
