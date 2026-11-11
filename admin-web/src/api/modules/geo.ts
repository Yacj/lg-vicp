/**
 * 地区与气候区接口（对应 backend `src/modules/geo`）。
 *
 * 两条不要改的约定：
 * 1. 已发布城市只能改「描述字段」（气候区/分区/来源/别名/标准文本）；
 *    改省份或城市名会被后端拒绝（编码被项目与标准限值引用），要变更必须先停用再新增。
 * 2. Excel 导入只走运维脚本，前端不提供上传入口，避免一次误传覆盖 337 条已审核数据。
 */
import { api } from '@/api/http/client'
import type { PageResult } from '@/types/api'
import type {
  GeoClimateZone,
  GeoOrphanCode,
  GeoRegion,
  GeoRegionDetail,
  GeoRegionInput,
  GeoRegionQuery,
  GeoRegionUpdateInput,
  GeoReviewAction,
  GeoStandardText,
} from '@/types/geo'

// 与其他模块保持一致：后端注册在 /api/v1 前缀下，漏写会直接 404（此处曾踩过一次）
const GEO_PREFIX = '/api/v1/platform/geo'

export function fetchGeoRegions(
  query: GeoRegionQuery,
  signal?: AbortSignal
): Promise<PageResult<GeoRegion>> {
  return api.get<PageResult<GeoRegion>>(`${GEO_PREFIX}/regions`, {
    params: query,
    signal,
  })
}

export function fetchGeoRegion(id: string): Promise<GeoRegionDetail> {
  return api.get<GeoRegionDetail>(`${GEO_PREFIX}/regions/${id}`)
}

export function createGeoRegion(
  input: GeoRegionInput
): Promise<{ message: string; region: GeoRegion }> {
  return api.post<{ message: string; region: GeoRegion }>(
    `${GEO_PREFIX}/regions`,
    input
  )
}

export function updateGeoRegion(
  id: string,
  input: GeoRegionUpdateInput
): Promise<{ message: string; region: GeoRegion }> {
  return api.patch<{ message: string; region: GeoRegion }>(
    `${GEO_PREFIX}/regions/${id}`,
    input
  )
}

export function deleteGeoRegion(id: string): Promise<{ message: string }> {
  return api.delete<{ message: string }>(`${GEO_PREFIX}/regions/${id}`)
}

/** 审核流转：SUBMIT/APPROVE/REJECT/PUBLISH/DISABLE；驳回必须给原因 */
export function reviewGeoRegion(
  id: string,
  action: GeoReviewAction,
  note?: string
): Promise<{ message: string; region: GeoRegion }> {
  return api.post<{ message: string; region: GeoRegion }>(
    `${GEO_PREFIX}/regions/${id}/review`,
    { action, note }
  )
}

export function saveGeoStandardText(
  id: string,
  input: { buildingType: 'RESIDENTIAL' | 'PUBLIC'; standardText: string; standardNo?: string }
): Promise<{ message: string; standardText: GeoStandardText }> {
  return api.put<{ message: string; standardText: GeoStandardText }>(
    `${GEO_PREFIX}/regions/${id}/standard-texts`,
    input
  )
}

export function fetchGeoClimateZones(
  query: { page: number; pageSize: number } = { page: 1, pageSize: 50 }
): Promise<PageResult<GeoClimateZone>> {
  return api.get<PageResult<GeoClimateZone>>(`${GEO_PREFIX}/climate-zones`, {
    params: query,
  })
}

export function fetchGeoOrphanCodes(): Promise<{ items: GeoOrphanCode[] }> {
  return api.get<{ items: GeoOrphanCode[] }>(`${GEO_PREFIX}/orphan-codes`)
}
