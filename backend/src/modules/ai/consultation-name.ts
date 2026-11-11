import { z } from "zod";
import { normalizeEntityText } from "../thermal/thermal-query-state.js";
import type { SemanticDictionary } from "../thermal/semantic-query.js";
import { isAffirmativeReply } from "./domain-clarification.js";

export const nameBindingSchema = z.object({ field: z.enum(["systemHint", "systemText", "subjectText"]),
  original: z.string().min(2).max(200), name: z.string().min(2).max(200) }).strict();
export const nameSuggestionSchema = z.object({ field: nameBindingSchema.shape.field, original: nameBindingSchema.shape.original,
  options: z.array(z.string().min(2).max(200)).min(1).max(3) }).strict();
export type NameBinding = z.infer<typeof nameBindingSchema>;
export type NameSuggestion = z.infer<typeof nameSuggestionSchema>;

function distance(a: string, b: string) {
  const table = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    table[i]![j] = Math.min(table[i - 1]![j]! + 1, table[i]![j - 1]! + 1, table[i - 1]![j - 1]! + Number(a[i - 1] !== b[j - 1]));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) table[i]![j] = Math.min(table[i]![j]!, table[i - 2]![j - 2]! + 1);
  }
  return table[a.length]![b.length]!;
}
/** 动态正式名称上的相近词建议。只生成提示，不签发实体ID、不删除原名称条件。 */
export function suggestConsultationNames(text: string, names: readonly string[]): string[] {
  const target = normalizeEntityText(text);
  if (target.length < 2 || target.length > 64) return [];
  if (names.some(name => normalizeEntityText(name) === target)) return [];
  const numbers = (value: string) => value.match(/\d+(?:\.\d+)?/g)?.join("|") ?? "";
  const ranked = [...new Map(names.filter(name => name.trim()).map(name => [normalizeEntityText(name), name])).entries()]
    .flatMap(([candidate, name]) => {
      if (Math.abs(candidate.length - target.length) > 2 || numbers(candidate) !== numbers(target)) return [];
      const edits = distance(target, candidate), shared = [...new Set(target)].filter(char => candidate.includes(char)).length;
      if (edits > Math.min(3, Math.ceil(Math.max(target.length, candidate.length) * .4)) || !shared) return [];
      return [{ name, edits, score: edits / Math.max(target.length, candidate.length) - shared / Math.max(target.length, candidate.length) / 10 }];
    }).sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  const first = ranked[0];
  return first ? ranked.filter(value => value.score <= first.score + .15).slice(0, 3).map(value => value.name) : [];
}
export function dictionaryNames(dictionary: SemanticDictionary) {
  return [...new Set(dictionary.entities.filter(entity => entity.field === "systemId" || entity.field === "catalogProductId")
    .flatMap(entity => [...entity.names, ...(entity.family ? [entity.family] : []), ...(entity.category ? [entity.category] : [])]))];
}
/** 封闭回执只选择本轮已展示选项；附带新条件、否定或多选均交回正常语义解析。 */
export function acceptNameSuggestion(message: string, suggestion: NameSuggestion): NameBinding | undefined {
  const text = message.trim();
  const choices = ["第一个", "第二个", "第三个"];
  const index = suggestion.options.length === 1 && isAffirmativeReply(text) ? 0 : choices.indexOf(text);
  const name = index >= 0 ? suggestion.options[index] : suggestion.options.find(option => normalizeEntityText(option) === normalizeEntityText(text));
  return name ? { field: suggestion.field, original: suggestion.original, name } : undefined;
}
export function confirmedName(text: string, field: NameBinding["field"], bindings?: readonly NameBinding[]) {
  return bindings?.find(binding => binding.field === field && normalizeEntityText(binding.original) === normalizeEntityText(text))?.name ?? text;
}
export function dictionaryWithNameBindings<T extends SemanticDictionary>(dictionary: T, bindings: readonly NameBinding[] = [], knowledgeNames: readonly string[] = []): T {
  const names = [...dictionaryNames(dictionary), ...knowledgeNames];
  const valid = bindings.filter(binding => names.includes(binding.name));
  return { ...dictionary, aliases: [...dictionary.aliases, ...valid.map(binding => ({ term: binding.name, alias: binding.original }))], confirmedNameBindings: valid };
}
export function nameSuggestionQuestion(suggestion: NameSuggestion) {
  return suggestion.options.length === 1 ? `你说的“${suggestion.original}”是指“${suggestion.options[0]}”吗？确认后我就按刚才的条件继续。`
    : `“${suggestion.original}”可能是指${suggestion.options.map(name => `“${name}”`).join("或")}，你想查哪一种？刚才的其他条件会保留。`;
}
