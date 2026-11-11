/** 与C端一致的备注显示边界；识别/字段映射说明不当作原页工程正文。 */
export function readableReferenceAnnotations(values: readonly string[] | undefined): string[] {
  if (!Array.isArray(values)) return [];
  return values.filter((value): value is string => typeof value === "string").map(value => value.trim()).filter(value => value
    && !/\b(?:layers|options|null|renderModel|constructionId|optionId|thicknessMm|rValue|productThermalResistance|totalThermalResistance|kValue)\b/i.test(value)
    && !/按构造编号.*(?:分为|划分|拆分)/.test(value));
}
