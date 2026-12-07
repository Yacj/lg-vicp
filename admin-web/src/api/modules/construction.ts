import type { PageResult } from '@/types/api'
import type {
  ConstructionScheme,
  ConstructionSchemeDetail,
} from '@/types/construction'
import { api } from '@/api/http/client'

const CONSTRUCTION_PREFIX = '/api/v1/platform/construction'

export interface ThicknessRule {
  id: string
  systemId: string
  calculationMode: 'EQUIVALENT' | 'LAYERED' | null
  applicationPart: 'EXTERNAL_WALL' | 'ROOF' | null
  minThicknessMm: number | null
  maxThicknessMm: number | null
  note: string | null
  status: string
}

export interface InsulationSystemOption {
  id: string
  name: string
  code: string
}

export function fetchThicknessRules(signal?: AbortSignal) {
  return api.get<{ items: ThicknessRule[]; total: number }>(
    `${CONSTRUCTION_PREFIX}/thickness-rules`,
    { params: { page: 1, pageSize: 100 }, signal }
  )
}

export function fetchInsulationSystems(signal?: AbortSignal) {
  return api.get<{ items: InsulationSystemOption[]; total: number }>(
    `${CONSTRUCTION_PREFIX}/insulation-systems`,
    { params: { page: 1, pageSize: 100 }, signal }
  )
}

export function createThicknessRule(systemId: string, input: {
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  applicationPart?: 'EXTERNAL_WALL' | 'ROOF' | null
  minThicknessMm: number
  maxThicknessMm?: number | null
  note?: string | null
}) {
  return api.post<ThicknessRule>(`${CONSTRUCTION_PREFIX}/thickness-rules/systems/${systemId}/thickness-rules`, input)
}

export function updateThicknessRule(id: string, input: {
  calculationMode?: 'EQUIVALENT' | 'LAYERED' | null
  applicationPart?: 'EXTERNAL_WALL' | 'ROOF' | null
  minThicknessMm?: number
  maxThicknessMm?: number | null
  note?: string | null
}) {
  return api.patch<ThicknessRule>(`${CONSTRUCTION_PREFIX}/thickness-rules/thickness-rules/${encodeURIComponent(id)}`, input)
}

export function publishThicknessRule(id: string) {
  return api.post<ThicknessRule>(`${CONSTRUCTION_PREFIX}/thickness-rules/thickness-rules/${encodeURIComponent(id)}/publish`)
}

export function deleteThicknessRule(id: string) {
  return api.delete<{ id: string }>(`${CONSTRUCTION_PREFIX}/thickness-rules/thickness-rules/${encodeURIComponent(id)}`)
}

export function annotateConstructionScheme(id: string, input: {
  isDefault?: boolean
  atlasPage?: string | null
}) {
  return api.patch<ConstructionScheme>(`${CONSTRUCTION_PREFIX}/construction-schemes/${encodeURIComponent(id)}/annotation`, input)
}

/** 已发布构造方案：热工计算的可选范围，只读 */
export function fetchPublishedConstructionSchemes(
  query: { systemId?: string; schemeCode?: string; keyword?: string; page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PageResult<ConstructionScheme>> {
  return api.get<PageResult<ConstructionScheme>>(
    `${CONSTRUCTION_PREFIX}/published/construction-schemes`,
    { params: query, signal }
  )
}

export function fetchPublishedConstructionSchemeDetail(
  id: string,
  signal?: AbortSignal
): Promise<ConstructionSchemeDetail> {
  return api.get<ConstructionSchemeDetail>(
    `${CONSTRUCTION_PREFIX}/published/construction-schemes/${encodeURIComponent(id)}`,
    { signal }
  )
}
