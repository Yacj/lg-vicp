/**
 * 自定义构造热工计算（按《VICP 热工计算表格公式.xls》口径）。
 *
 * 表格里的公式：
 *   单层热阻 R = 厚度(m) / (导热系数 λ × 修正系数 a)
 *   各层之和 ΣR
 *   墙体总热阻 R0 = 0.11(内表面) + ΣR + 0.04(外表面)
 *   传热系数 K = 1 / R0
 *   当量导热系数 λ_eq = 总厚度(m) / ΣR（保温部分）
 *
 * 客户常给的是「芯材 λ=0.0025、修正 1.3、浆料 λ=0.80、修正 1.25、厚度 16」这类参数，
 * 以前这类句子会被当成选型条件，系统只会回「某某市 · 几套体系 · 几个档位」。
 */

export interface CalculatedLayer {
  name: string;
  /** 厚度（mm） */
  thicknessMm: number | null;
  /** 导热系数 W/(m·K) */
  lambda: number | null;
  /** 修正系数 */
  correction: number | null;
  /** 热阻 (m²·K)/W，缺参数时为 null */
  resistance: number | null;
}

export interface CustomConstructionInput {
  layers: CalculatedLayer[];
  /** 是否含内外表面换热阻（墙体默认含，屋面按图集口径也给 0.11/0.04） */
  includeSurfaceResistance?: boolean;
}

const INTERNAL_SURFACE = 0.11;
const EXTERNAL_SURFACE = 0.04;

/** 单层热阻：h(mm) → m，再除以 (λ × a) */
export function layerResistance(thicknessMm: number, lambda: number, correction: number): number | null {
  if (!(thicknessMm > 0) || !(lambda > 0) || !(correction > 0)) return null;
  return (thicknessMm / 1000) / (lambda * correction);
}

export interface CustomConstructionResult {
  layers: CalculatedLayer[];
  totalThicknessMm: number;
  sumResistance: number;
  totalResistance: number;
  kValue: number;
  /** 保温部分当量导热系数（只按能算的保温层算） */
  equivalentLambda: number | null;
  missing: string[];
}

export function calculateCustomConstruction(input: CustomConstructionInput): CustomConstructionResult {
  const layers = input.layers.map(layer => ({
    ...layer,
    resistance: layer.thicknessMm != null && layer.lambda != null && layer.correction != null
      ? layerResistance(layer.thicknessMm, layer.lambda, layer.correction)
      : null
  }));
  const missing = layers.filter(layer => layer.resistance == null).map(layer => layer.name);
  const computed = layers.filter(layer => layer.resistance != null);
  const sumResistance = computed.reduce((sum, layer) => sum + (layer.resistance ?? 0), 0);
  const totalThicknessMm = computed.reduce((sum, layer) => sum + (layer.thicknessMm ?? 0), 0);
  const includeSurface = input.includeSurfaceResistance !== false;
  const totalResistance = sumResistance + (includeSurface ? INTERNAL_SURFACE + EXTERNAL_SURFACE : 0);
  return {
    layers,
    totalThicknessMm,
    sumResistance,
    totalResistance,
    kValue: totalResistance > 0 ? 1 / totalResistance : 0,
    equivalentLambda: sumResistance > 0 ? (totalThicknessMm / 1000) / sumResistance : null,
    missing
  };
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;

/**
 * 从客户一句自然语言里抽「材料 + 厚度 + λ + 修正」。
 *
 * 实测原话：
 *   「芯材导热系数是0.0025，修正系数是1.3包括酱料是0.80，导热系数厚度是16，修正系数是1.25」
 * 解析结果：芯材 λ=0.0025 / a=1.3 / 厚 16mm；浆料（客户打成"酱料"）λ=0.80 / a=1.25；浆料厚度缺。
 */
export function parseCustomLayers(message: string): CalculatedLayer[] {
  const text = String(message ?? "").replace(/\s+/g, "");
  const layers: CalculatedLayer[] = [];
  const take = (pattern: RegExp): number | null => {
    const hit = pattern.exec(text);
    return hit ? Number(hit[1]) : null;
  };

  const hasCore = /芯材|真空绝热板|VIP/i.test(text);
  const hasSlurry = /浆料|酱料|包覆/.test(text);

  if (hasCore) {
    const lambda = take(new RegExp(`(?:芯材|真空绝热板)[^。；]{0,12}?(?:导热系数|λ)[^0-9]{0,4}${NUM}`))
      ?? take(new RegExp(`(?:导热系数|λ)[^0-9]{0,4}${NUM}`));
    const correction = take(new RegExp(`(?:芯材|真空绝热板)[^。；]{0,20}?修正[^0-9]{0,4}${NUM}`));
    const thickness = take(new RegExp(`(?:厚度|厚)[^0-9]{0,6}${NUM}`));
    layers.push({ name: "芯材", thicknessMm: thickness, lambda, correction, resistance: null });
  }

  if (hasSlurry) {
    const lambda = take(new RegExp(`(?:浆料|酱料|包覆)[^。；]{0,10}?${NUM}`));
    const correction = take(new RegExp(`(?:浆料|酱料|包覆)[^。；]{0,24}?修正[^0-9]{0,4}${NUM}`));
    /**
     * 浆料厚度两种说法：「每面 10mm」（两侧共 20mm）、「厚 10mm」（单层）。
     * 客户说每面时按两层计，不然热阻少算一半。
     */
    const perSide = /每面|单面|两侧|双面/.test(text);
    /**
     * 浆料厚度只认两种明确说法：「每面 10mm」「浆料厚 10mm」。
     * 以前允许跨 14 个字去找「厚」，结果「酱料是0.80，导热系数厚度是16」里的 16 被当成了浆料厚度。
     * 所以用逗号做硬边界，别跨分句。
     */
    const rawThickness = take(new RegExp(`(?:每面|单面)[^0-9]{0,4}${NUM}`))
      ?? take(new RegExp(`(?:浆料|酱料|包覆)[^。；，,]{0,6}?厚[^0-9]{0,2}${NUM}`));
    const thicknessMm = rawThickness != null ? (perSide ? rawThickness * 2 : rawThickness) : null;
    layers.push({ name: "包覆浆料", thicknessMm, lambda, correction, resistance: null });
  }

  return layers;
}

/** 客户补充的那句「每面 10mm」这类浆料厚度 */
export function parseSlurryThickness(message: string): number | null {
  const text = String(message ?? "").replace(/\s+/g, "");
  const hit = new RegExp(`(?:浆料|酱料|包覆)[^。，,;；]{0,8}?(?:每面|单面|厚)?[^0-9]{0,4}${NUM}`).exec(text)
    ?? new RegExp(`(?:每面|单面)[^0-9]{0,4}${NUM}`).exec(text);
  return hit ? Number(hit[1]) : null;
}

export function formatCustomResult(result: CustomConstructionResult): string {
  const rows = result.layers.map(layer => {
    const r = layer.resistance != null ? layer.resistance.toFixed(3) : "待补";
    return `| ${layer.name} | ${layer.thicknessMm ?? "—"} | ${layer.lambda ?? "—"} | ${layer.correction ?? "—"} | ${r} |`;
  });
  const head = [
    "| 构造层 | 厚度(mm) | 导热系数 | 修正系数 | 热阻 |",
    "| --- | --- | --- | --- | --- |",
    ...rows
  ].join("\n");
  const lines = [
    "按热工计算表格口径（R=h/(λ·a)，R0=0.11+ΣR+0.04，K=1/R0）计算：",
    head,
    `- 各层热阻之和 ΣR = **${result.sumResistance.toFixed(3)}** (m²·K)/W`,
    `- 墙体总热阻 R0 = **${result.totalResistance.toFixed(3)}** (m²·K)/W`,
    `- 传热系数 K = **${result.kValue.toFixed(3)}** W/(m²·K)`,
    result.equivalentLambda != null
      ? `- 当量导热系数 λ_eq = 总厚 ${result.totalThicknessMm}mm ÷ ΣR = **${result.equivalentLambda.toFixed(4)}** W/(m·K)`
      : null
  ].filter(Boolean) as string[];
  return lines.join("\n");
}

export function missingHint(missing: string[]): string {
  if (!missing.length) return "";
  const need = missing.map(name => (name === "包覆浆料" ? "包覆浆料每面厚度（mm）" : `${name}的厚度（mm）`));
  return `还差：${need.join("、")}。补齐我就能出当量导热系数。`;
}
