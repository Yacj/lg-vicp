/** 地区与气候区（对应 backend `src/modules/geo`） */
export type GeoReviewStatus =
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'DISABLED'
  | 'REJECTED'

export type GeoBuildingType = 'RESIDENTIAL' | 'PUBLIC'

export type GeoRegion = {
  id: string
  /** 业务编码，形如「浙江-杭州市」；跨表引用只认它 */
  code: string
  /** GB/T 2260 六位码，未回填时为 null */
  nationalCode: string | null
  /** 甲方原表序号，人工新增的城市为 null */
  sourceNo: number | null
  name: string
  shortName: string | null
  provinceName: string | null
  climateZoneCode: string | null
  zoneLevelOne: string | null
  zoneLevelTwo: string | null
  mappingNote: string | null
  aliases: string[]
  lifecycle: 'ACTIVE' | 'RENAMED' | 'MERGED'
  supersededByCode: string | null
  status: GeoReviewStatus
  approvedAt: string | null
  publishedAt: string | null
  updatedAt: string
}

export type GeoStandardText = {
  id: string
  buildingType: GeoBuildingType
  standardText: string
  standardNo: string | null
  status: GeoReviewStatus
}

export type GeoRegionDetail = GeoRegion & { standards: GeoStandardText[] }

export type GeoRegionQuery = {
  page: number
  pageSize: number
  keyword?: string
  provinceName?: string
  climateZoneCode?: string
  status?: GeoReviewStatus
}

export type GeoRegionInput = {
  name: string
  provinceName: string
  climateZoneCode: string
  shortName?: string
  zoneLevelOne?: string
  zoneLevelTwo?: string
  mappingNote?: string
  aliases?: string[]
}

export type GeoRegionUpdateInput = Partial<GeoRegionInput> & {
  nationalCode?: string | null
}

export type GeoClimateZone = {
  id: string
  code: string
  name: string
  levelOneName: string | null
  designPrinciple: string | null
  status: GeoReviewStatus
  sortOrder: number
}

export type GeoOrphanCode = {
  source_table: string
  raw_value: string
  row_count: number
}

export type GeoReviewAction = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'PUBLISH' | 'DISABLE'
