import type { PageResult } from '@/types/api'
import type {
  ThermalCalcExecution,
  ThermalCalcRequest,
  ThermalReferenceRow,
  ThermalReferenceSet,
  ThermalReferenceSetQuery,
  ThermalRowQuery,
  ThermalRowSettingsInput,
  ThermalCalculationMode,
  ThermalStandardLimit,
  ThermalStandardLimitInput,
  ThermalStandardLimitQuery,
} from '@/types/thermal'
import { api } from '@/api/http/client'

const THERMAL_PREFIX = '/api/v1/platform/thermal'

/**
 * 执行热工计算：后端按冻结快照落库并返回结果，
 * 前端不复算 K / R，只展示快照投影。
 */
export function executeThermalCalc(
  input: ThermalCalcRequest
): Promise<ThermalCalcExecution> {
  return api.post<ThermalCalcExecution>(`${THERMAL_PREFIX}/calc`, input)
}

/** ---------------------------------------------------------------- 地区标准限值 */

export function fetchStandardLimits(
  query: ThermalStandardLimitQuery,
  signal?: AbortSignal
): Promise<PageResult<ThermalStandardLimit>> {
  return api.get<PageResult<ThermalStandardLimit>>(
    `${THERMAL_PREFIX}/standard-limits`,
    { params: query, signal }
  )
}

export function createStandardLimit(
  input: ThermalStandardLimitInput
): Promise<ThermalStandardLimit> {
  return api.post<ThermalStandardLimit>(
    `${THERMAL_PREFIX}/standard-limits`,
    input
  )
}

export function updateStandardLimit(
  id: string,
  input: Partial<ThermalStandardLimitInput> & {
    sourcePageLabel?: string | null
    limitKExclusive?: boolean
  }
): Promise<ThermalStandardLimit> {
  return api.patch<ThermalStandardLimit>(
    `${THERMAL_PREFIX}/standard-limits/${id}`,
    input
  )
}

export function deleteStandardLimit(id: string): Promise<unknown> {
  return api.delete<unknown>(`${THERMAL_PREFIX}/standard-limits/${id}`)
}

/** 审核流转：与主数据工作流同一套状态机 */
export function reviewStandardLimit(
  id: string,
  action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable',
  note?: string
): Promise<ThermalStandardLimit> {
  return api.post<ThermalStandardLimit>(
    `${THERMAL_PREFIX}/standard-limits/${id}/${action}`,
    note ? { note } : {}
  )
}

export interface ThermalReferenceSetOption {
  id: string
  code: string
  name: string
  version: number
  status: string
}

export interface ThermalRecordRow {
  id: string
  sourcePageLabel: string | null
  calculationMode: 'EQUIVALENT' | 'LAYERED' | null
  recommendPriority: number | null
  pageLabelVerified: boolean
  thicknessMm: number
  kValue: number
}

export function fetchThermalSets(signal?: AbortSignal) {
  return api.get<{ items: ThermalReferenceSetOption[]; total: number }>(
    `${THERMAL_PREFIX}/sets`,
    { params: { page: 1, pageSize: 100 }, signal }
  )
}

export function fetchThermalRows(setId: string, signal?: AbortSignal) {
  return api.get<{ items: ThermalRecordRow[]; total: number }>(
    `${THERMAL_PREFIX}/sets/${setId}/rows`,
    { params: { page: 1, pageSize: 200 }, signal }
  )
}

export function batchThermalRowSettings(input: {
  ids: string[]
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  recommendPriority?: number | null
  pageLabelVerified?: boolean
}) {
  return api.post<{ updated: number }>(`${THERMAL_PREFIX}/rows/batch-settings`, input)
}

/** ---------------------------------------------------------------- 图集参考集与档位（V1 图集档位页） */

export function fetchReferenceSets(
  query: ThermalReferenceSetQuery,
  signal?: AbortSignal
): Promise<PageResult<ThermalReferenceSet>> {
  return api.get<PageResult<ThermalReferenceSet>>(`${THERMAL_PREFIX}/sets`, {
    params: query,
    signal,
  })
}

export function updateReferenceSet(
  id: string,
  input: {
    calculationMode?: ThermalCalculationMode | null
    recommendPriority?: number | null
    changeNote?: string | null
  }
): Promise<ThermalReferenceSet> {
  return api.patch<ThermalReferenceSet>(`${THERMAL_PREFIX}/sets/${id}`, input)
}

/** 参考集审核流转：与主数据共用同一套状态机 */
export function reviewReferenceSet(
  id: string,
  action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable',
  note?: string
): Promise<unknown> {
  return api.post<unknown>(
    `${THERMAL_PREFIX}/sets/${id}/${action}`,
    note ? { note } : {}
  )
}

export function fetchReferenceRows(
  setId: string,
  query: ThermalRowQuery,
  signal?: AbortSignal
): Promise<PageResult<ThermalReferenceRow>> {
  return api.get<PageResult<ThermalReferenceRow>>(
    `${THERMAL_PREFIX}/sets/${setId}/rows`,
    { params: query, signal }
  )
}

/** 批量设置：只允许改「计算方式 / 优先推荐 / 页次核验」，数值与来源不能批量改 */
export function batchRowSettings(
  input: ThermalRowSettingsInput
): Promise<{ updated: number }> {
  return api.post<{ updated: number }>(
    `${THERMAL_PREFIX}/rows/batch-settings`,
    input
  )
}
