/** SM-LEGACY-PAGE-SCOPE-01：仅已确认旧表的封闭正式表名；不解析用户意图或改写源JSON。 */
export function legacyConfirmedPagePart(pageTitle: string | null | undefined) {
  const title = pageTitle?.normalize("NFKC").replace(/\s/g, "");
  const match = title ? /^建筑(外墙|屋面)热工计算参考选用表(?:\([^()]+\))?$/.exec(title) : undefined;
  return match?.[1] === "外墙" ? "EXTERNAL_WALL" as const : match?.[1] === "屋面" ? "ROOF" as const : undefined;
}

/** 旧确认表缺少独立属性时，仅投影完整的正式构造标签；不解析用户输入、不补源数据或防水等级。 */
export function legacyConfirmedRoofAttributes(...labels: (string | null | undefined)[]) {
  const parsed = labels.filter((value): value is string => !!value).map(label =>
    /^(平屋面|坡屋面)(?:\((正置|倒置)(?:[,，、][^()]*)?\))?$/.exec(label.normalize("NFKC").replace(/\s/g, "")));
  const known = parsed.filter((value): value is NonNullable<typeof value> => !!value);
  if (!known.length || known.length !== parsed.length) return undefined;
  const forms = new Set(known.map(value => value[1]));
  const positions = new Set(known.map(value => value[2]).filter(Boolean));
  if (forms.size !== 1 || positions.size > 1) return undefined;
  return { roofForm: known[0]![1] === "平屋面" ? "FLAT" as const : "SLOPED" as const,
    placement: positions.size ? [...positions][0] === "正置" ? "UPRIGHT" as const : "INVERTED" as const : undefined };
}

/** 只读正式表标题的单一型号；不解析用户输入，不补写确认快照或用于正式候选准入。 */
export function confirmedTableTitleSpecClass(pageTitle: string | null | undefined) {
  const title = pageTitle?.normalize("NFKC").replace(/\s/g, "");
  const match = title ? /^建筑(?:外墙|屋面)热工计算参考选用表\((I|II|III)型VICP[^()]*\)$/.exec(title) : undefined;
  return match && [...title!.matchAll(/(?:III|II|I)型VICP/g)].length === 1 ? match[1] as "I" | "II" | "III" : undefined;
}
