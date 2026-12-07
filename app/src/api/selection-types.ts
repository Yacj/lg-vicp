export type SelectionPartCode = 'EXTERNAL_WALL' | 'ROOF'
export type SelectionBuildingType = 'RESIDENTIAL' | 'PUBLIC'
export type SelectionCalcMode = 'EQUIVALENT' | 'LAYERED'
export type SelectionComparator = 'LT' | 'LTE'

export interface SelectionTaskPart {
  partId: string
  applicationPart: SelectionPartCode
  systemScope: string[]
  /** 体系名快照：历史卡片回显、零命中提示都要用 */
  systemScopeNames?: string[]
  targetK: number | null
  targetKComparator: SelectionComparator | null
  targetKSource: 'USER_INPUT' | 'STANDARD_DERIVED' | 'UNVERIFIED_STANDARD' | null
  targetKNeedsRecheck: boolean
  calculationMode: SelectionCalcMode | null
  readiness: string
  invalidReason: string | null
  solutionStateId: string | null
}

export interface SelectionMissingField {
  step: number
  field: string
  reason: string
  blocking?: boolean
  partId?: string
}

export interface SelectionTaskView {
  taskId: string
  conversationId: string
  projectId: string | null
  revision: number
  status: string
  regionCode: string | null
  regionName: string | null
  regionResolution: 'RESOLVED' | 'AMBIGUOUS' | 'UNVERIFIED' | null
  buildingType: SelectionBuildingType | null
  comparisonRequested: boolean
  activePartId: string | null
  confirmedSnapshotId: string | null
  parts: SelectionTaskPart[]
  progress: {
    currentStep: number
    canEnterStep4: boolean
    canConfirm: boolean
    nextMissingFields: SelectionMissingField[]
    blockedPartIds: string[]
  }
}

export interface SelectionRegionOption {
  code: string
  name: string
  shortName: string | null
  provinceName: string | null
  climateZoneCode: string | null
}

export interface SelectionSystemOption {
  id: string
  code: string
  name: string
  systemType: string | null
}

export interface SelectionTaskPatchBody {
  expectedRevision: number
  regionCode?: string | null
  regionResolution?: 'RESOLVED' | 'AMBIGUOUS' | 'UNVERIFIED' | null
  buildingType?: SelectionBuildingType | null
  comparisonRequested?: boolean
  parts?: Array<{
    applicationPart: SelectionPartCode
    systemScope?: string[]
    targetK?: number | null
    targetKComparator?: SelectionComparator
    targetKSource?: 'USER_INPUT' | null
    calculationMode?: SelectionCalcMode | null
  }>
  removeParts?: SelectionPartCode[]
}
