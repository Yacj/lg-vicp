/** 识别模型的字段映射说明不是原页内容；历史消息也只展示可读备注。 */
export function readableReferenceAnnotations(values: readonly string[] | undefined): string[] {
  if (!Array.isArray(values))
    return []
  return values.filter((value): value is string => typeof value === 'string')
    .map(value => value.trim())
    .filter(value => value
      && !/\b(?:layers|options|null|renderModel|constructionId|optionId|thicknessMm|rValue|productThermalResistance|totalThermalResistance|kValue)\b/i.test(value)
      && !/按构造编号.*(?:分为|划分|拆分)/.test(value)
      && !/仅有材料层\/芯层热阻，产品整体热阻未核验，不作自动热工同步/.test(value))
}
import type { KnowledgePageRenderModel } from '@/api/reference-page'
import { constructionLabel } from '@/utils/thermalSourceLabels'


/** 翻译Backend生成的识别诊断，不解析用户问句或改写AI回答；未知业务备注原样保留。 */
export function customerPageWarnings(model: KnowledgePageRenderModel | null | undefined): string[] {
  if (!model)
    return []
  const translations = new Map<string, string>([
    ['构造标签中的防水等级书写不完整，缺失等级数字，waterproofGrade已填null。', '原图中的防水等级数字不完整，无法确定具体等级。'],
    ['印刷页码尚未核验，请人工核对原图，不使用物理页序补齐', '印刷页码暂无法确定，可查看完整原页。'],
    ['表头“外墙主断面”与屋面主题不一致，已被原样保留。', '屋面页的原表表头写为“外墙主断面”，这里按原文展示。'],
  ])
  const raw = new Set(model.warnings ?? [])
  const extra: string[] = []
  for (const [index, construction] of model.constructions.entries()) {
    const group = `第${index + 1}组构造`
    const label = constructionLabel(construction)
    translations.set(`${group}的部位尚未核验，请对照标题、标签和构造简图`, `${label}：资料未明确应用部位，请查看原图中的做法说明后再选用。`)
    translations.set(`${group}的基层材料或厚度尚未核验，请核对同组材料行`, `${label}：现有资料无法确定基层材料或厚度，选用前需要查看原图中的对应材料层。`)
    translations.set(`${group}的防水等级尚未核验，请核对原图字形`, `${label}：现有资料无法确定防水等级，不能据此判断防水要求。`)
    const affected = construction.options.flatMap((option, optionIndex) => {
      const diagnostic = `${group}第${optionIndex + 1}档仅有材料层/芯层热阻，产品整体热阻未核验，不作自动热工同步`
      if (!raw.has(diagnostic))
        return []
      translations.set(diagnostic, '')
      return [option.thicknessMm != null ? `${option.thicknessMm}mm` : `第${optionIndex + 1}档`]
    })
    if (affected.length)
      extra.push(`${label}（${affected.join('、')}）：这些档位只提供材料层的热阻，没有单独提供整块板的热阻，不能直接用于整板热阻比较或正式计算。`)
  }
  // 此类内部页码订正记录不重复显示；页面来源区仍按Backend返回的印刷页码及验证状态展示。
  const pageAudit = /^资料原标页码[^；\n]+；(?:本次按原图核验印刷页码[^。\n]+|原图页次为空，印刷页码未核实)。$/
  return [...new Set([...readableReferenceAnnotations((model.warnings ?? []).filter(note => !pageAudit.test(note)).map(note => translations.get(note) ?? note)), ...extra])]
}
