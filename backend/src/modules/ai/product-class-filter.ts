import { z } from "zod";
export const productClassFiltersSchema = z.array(z.object({ value: z.enum(["I", "II", "III"]),
  operation: z.enum(["INCLUDE", "EXCLUDE"]), evidence: z.string().min(1).max(500) }).strict()).max(3);
export type ProductClassFilters = z.infer<typeof productClassFiltersSchema>;
/** 复用原知识召回的封闭型号格式，不理解意图、包含/排除关系或正式身份。 */
export function requestedSpecClasses(message: string) {
  const terms = message.normalize("NFKC").match(/(?:III|II|I|[123一二三])型/gi) ?? [];
  const values: Record<string, "I" | "II" | "III"> = { I: "I", II: "II", III: "III", "1": "I", "2": "II", "3": "III", 一: "I", 二: "II", 三: "III" };
  return [...new Map(terms.map(term => [values[term.slice(0, -1).toUpperCase()]!, { term, specClass: values[term.slice(0, -1).toUpperCase()]! }])).values()];
}
export function productClassEvidenceMatches(message: string, filters: ProductClassFilters) {
  return filters.every(item => {
    const found = requestedSpecClasses(item.evidence);
    return message.includes(item.evidence) && found.length === 1 && found[0]!.specClass === item.value;
  });
}
