import type { DomainTurnSemantic } from "./ai-domain-semantic.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";
import { parseThermalThicknessMessage } from "../thermal/thermal-lookup-thickness.js";
import { matchesSpecThickness, validateSpecThickness, type ProductParameterQuery } from "./product-parameter-query.js";
import type { ProductKnowledgeItem, ProductKnowledgeSource } from "./product-knowledge-facts.js";

type Filter = NonNullable<ProductParameterQuery["specThickness"]>;
/** 只给已经确认的产品阅读目标补齐规范长度字段，不凭数字决定意图或路由。 */
export function normalizeProductThickness(message: string, semantic: DomainTurnSemantic, previous?: DomainTurnSemantic["productQuery"]) {
  let q = semantic.productQuery;
  if (!q || semantic.requestedEffect !== "READ_ONLY" || semantic.intent !== "PRODUCT_DETAIL" && semantic.intent !== "PRODUCT_DISCOVERY") return semantic;
  const parsed = parseThermalThicknessMessage(message, {}, 2);
  // 当前明确改板厚时，旧筛选只是基底，不能压住本轮变更；新提案的错误值仍由Policy拒绝。
  if (parsed.changed && previous?.specThickness && JSON.stringify(q.specThickness) === JSON.stringify(previous.specThickness)
    && !!validateSpecThickness(message, q.specThickness))
    q = { ...q, specThickness: null };
  if (!q.specThickness && parsed.changed && !parsed.remove && !parsed.needsClarification) {
    const roles = describeNumberRoles(message);
    if (roles.length !== 1 || roles[0]?.role !== "THICKNESS") return semantic;
    const f: Filter | undefined = parsed.query.thicknessMm != null ? { operator: "EXACT", valueMm: parsed.query.thicknessMm, evidence: message }
      : parsed.query.thicknessMax != null && parsed.query.thicknessMin == null
        ? { operator: parsed.query.thicknessMaxExclusive ? "LT" : "LTE", valueMm: parsed.query.thicknessMax, evidence: message }
        : parsed.query.thicknessMin != null && parsed.query.thicknessMax == null
          ? { operator: parsed.query.thicknessMinExclusive ? "GT" : "GTE", valueMm: parsed.query.thicknessMin, evidence: message } : undefined;
    if (f && !validateSpecThickness(message, f)) return { ...semantic, productQuery: { ...q, specThickness: f } };
  }
  if (!q.specThickness && !parsed.changed && semantic.relation === "CONTINUE" && previous?.specThickness
    && q.scope === previous.scope && q.entityText === previous.entityText && q.granularity === previous.granularity
    && semantic.productContinuation?.action !== "FIND_OTHERS") return { ...semantic, productQuery: { ...q, specThickness: previous.specThickness } };
  return q === semantic.productQuery ? semantic : { ...semantic, productQuery: q };
}

/** 参数必须来自具有匹配厚度的同一原表构造/材料层，先筛来源再按名称合组。 */
export function filterKnowledgeThickness(items: readonly ProductKnowledgeItem[], filter: Filter) {
  const key = (s: ProductKnowledgeSource) => JSON.stringify([s.documentId, s.versionId, s.pageId, s.revision, s.constructionId, s.layerId]);
  return items.flatMap(item => {
    const allowed = new Set(item.attributes.filter(a => a.key === "THICKNESS" && matchesSpecThickness(a.value, filter)).map(a => key(a.source)));
    if (!allowed.size) return [];
    return [{ ...item, sources: item.sources.filter(s => allowed.has(key(s))),
      attributes: item.attributes.filter(a => allowed.has(key(a.source)) && (a.key !== "THICKNESS" || matchesSpecThickness(a.value, filter))) }];
  });
}
