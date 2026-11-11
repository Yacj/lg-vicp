/** 用户展示投影：只改变名称，不修改正式身份、来源、数值或授权。 */
export interface CustomerNamedEntity {
  id?: string | null
  candidateId?: string | null
  systemId?: string | null
  schemeId?: string | null
  productSpecId?: string | null
  calculationId?: string | null
  sourcePageId?: string | null
  schemeCode?: string | null
  constructionCode?: string | null
  schemeName?: string | null
  systemName?: string | null
  productName?: string | null
  name?: string | null
  sourceType?: string | null
  referenceKind?: string | null
  publishedReferenceSource?: unknown
}
const identityFields = ['id', 'candidateId', 'systemId', 'schemeId', 'productSpecId', 'calculationId', 'sourcePageId'] as const
/** 封闭UUID格式识别，不参与任何自然语言意图判断。 */
export function isOpaqueIdentifier(value: string): boolean {
  const parts = value.split('-')
  return parts.length === 5 && parts.every((part, i) => part.length === [8, 4, 4, 4, 12][i]
    && [...part.toLowerCase()].every(char => '0123456789abcdef'.includes(char)))
}
export function customerName(value: unknown, fallback = '未填写', internalValues: readonly (string | null | undefined)[] = []): string {
  const name = typeof value === 'string' ? value.trim() : ''
  return name && customerText(name) === name && !internalValues.some(value => value && name.includes(value)) ? name : fallback
}

/** 查询合同字段的显示标签，校验与匹配仍使用原字段。 */
export function customerConditionLabel(field: string): string {
  const labels: Record<string, string> = { systemId: '保温体系', systemIds: '保温体系', systemHint: '保温体系', schemeId: '构造做法', schemeCode: '构造做法', constructionCodes: '构造做法', productSpecId: '产品规格', catalogProductId: '产品', specClass: '产品类型', specClasses: '产品类型', substrateMaterial: '基层材料', substrateThickness: '基层厚度', thicknessMm: '保温厚度', thicknessMin: '厚度下限', thicknessMax: '厚度上限', regionCode: '项目地区', buildingType: '建筑类型', standardLimitId: '适用标准', applicationPart: '应用部位', roofForm: '屋面形式', placement: '构造位置', placements: '构造位置', waterproofGrade: '防水等级', pageLabel: '来源页码', K: '传热系数 K', PRODUCT_R: '产品层热阻 R', TOTAL_R: '总热阻 R₀' }
  return labels[field.split(':')[0]!] ?? '当前筛选条件'
}
export function customerCandidateName(entity: CustomerNamedEntity): string {
  const originalCode = entity.referenceKind === 'KNOWLEDGE_PAGE' && entity.sourcePageId && !entity.publishedReferenceSource && entity.sourceType !== 'CALCULATED'
    ? customerName(entity.constructionCode ?? entity.schemeCode, '')
    : ''
  if (originalCode)
    return originalCode
  const internal = [...identityFields.map(key => entity[key]), entity.schemeCode, entity.constructionCode]
  for (const value of [entity.schemeName, entity.name, entity.productName, entity.systemName]) {
    const name = customerName(value, '', internal)
    if (name)
      return name
  }
  return '保温参考方案'
}
/** 兼容旧快照/旧说明中的身份插值；仅替换当前已绑定实体的技术字段。 */
export function customerEntityText(value: string, entities: readonly CustomerNamedEntity[]): string {
  const replacements = entities.flatMap((entity) => {
    const label = customerCandidateName(entity)
    const fields = [...identityFields.map(key => entity[key]), ...(entity.referenceKind !== 'KNOWLEDGE_PAGE' || !entity.sourcePageId || entity.publishedReferenceSource || entity.sourceType === 'CALCULATED' ? [entity.schemeCode, entity.constructionCode] : [])]
    return fields.filter((field): field is string => typeof field === 'string' && field.length >= 8).map(field => [field, label] as const)
  }).sort((a, b) => b[0].length - a[0].length)
  return customerText(replacements.reduce((text, [identity, label]) => identity === label ? text : text.split(identity).join(label), value))
}

/** 旧文字里未绑定的UUID也不作为客户说明显示。仅识别封闭ID格式。 */
export function customerText(value: string): string {
  let result = ''
  for (let index = 0; index < value.length;) {
    if (isOpaqueIdentifier(value.slice(index, index + 36))) {
      result += '（内部标识已隐藏）'
      index += 36
    }
    else {
      result += value[index]
      index += 1
    }
  }
  return result
}

/** 用户日期统一按UTC+8显示；原UTC值仍留在冻结数据中。 */
export function customerDateTime(value: unknown): string {
  const date = value instanceof Date ? value : new Date(typeof value === 'string' ? value : Number.NaN)
  if (!Number.isFinite(date.getTime()))
    return '未记录'
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`
}
