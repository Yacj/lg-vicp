import type { ApiEnvelope } from '../types'
import { request } from '../request'

export type ThermalMode = 'EQUIVALENT' | 'LAYERED'

export interface ClientConstructionOption {
  schemeId: string
  code: string
  name: string
  substrateMaterial: string | null
  substrateThickness: number | null
  layers: Array<{ order: number; name: string; thicknessMm: number | null; layerType: string }>
  productOptions: Array<{ productSpecId: string, label: string, minThickness: number, maxThickness: number, defaultThickness: number | null }>
  modes: ThermalMode[]
  tiers: Array<{ thicknessMm: number, kValue: number, totalThermalResistance: number | null, calculationMode: ThermalMode | null }>
}

export interface ThermalComputeLayer {
  name: string
  thicknessMm: number
  lambda: number | null
  alpha: number | null
  resistance: number
  variable: boolean
}

export interface ThermalCompute {
  source: 'LAYERS' | 'TIER_FIT'
  needsThickness: boolean
  scheme: { id: string, code: string, name: string }
  page: { pageId: string, pageLabel: string | null, documentTitle: string } | null
  layers: ThermalComputeLayer[]
  variableLayers: Array<{ index: number, name: string, lambda: number | null, alpha: number | null }>
  warnings: string[]
  sumR: number | null
  r0: number | null
  kValue: number | null
  method: string
}

export interface ThermalEstimate {
  scheme: { id: string, code: string, name: string }
  mode: ThermalMode | null
  availableModes: ThermalMode[]
  thicknessMm: number
  kValue: number
  totalThermalResistance: number
  source: 'TIER_EXACT' | 'TIER_FIT'
  fit: { baseResistance: number, lambda: number, samples: number, maxError: number } | null
  outOfRange: boolean
  tiers: Array<{ thicknessMm: number, kValue: number, totalThermalResistance: number | null }>
  method: string
}

/** 传热系数计算：只读构造档位 + 按档位换算，不需要项目也不需要会话。 */
export const thermalApi = {
  listSystems(applicationPart?: 'EXTERNAL_WALL' | 'ROOF') {
    return request('GET', '/client/masterdata/systems', { params: applicationPart ? { applicationPart } : {} })
  },
  listConstructions(systemId: string) {
    return request('GET', '/client/thermal/systems/{systemId}/constructions', { pathParams: { systemId } })
  },
  estimate(data: { schemeId: string, thicknessMm: number, calculationMode?: ThermalMode }) {
    return request('POST', '/client/thermal/estimate', { data })
  },
  /** 逐层真算：与客户《VICP热工计算表格公式》同口径；不传厚度时只回需要填哪几层 */
  compute(data: { schemeId: string, thicknessMm?: number, thicknesses?: number[] }) {
    return request('POST', '/client/thermal/compute', { data })
  },
}

export type ThermalSystemOption = { id: string, code: string, name: string, systemType: string | null }
export type { ApiEnvelope }
