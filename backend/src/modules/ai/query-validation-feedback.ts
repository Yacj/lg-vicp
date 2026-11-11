import { customerConditionLabel, customerName } from "../../shared/customer-display.js";
import type { SemanticQuery } from "../thermal/semantic-query.js";

/** 工程校验结果保留原字段/原因；客户只需知道真正待确认的条件。 */
export function customerQueryValidationFeedback(issues: readonly { field: string; reason: string }[], query?: SemanticQuery, evidenceText?: string) {
  if (issues.length && issues.every(issue => issue.field === "applicationPart"))
    return ["这次的使用部位还没有核对完整，暂时不能给出可靠匹配。刚才的其他条件我会保留，可以继续核对原表。"]; 
  const material = issues.some(issue => issue.field === "substrateMaterial");
  const thickness = issues.some(issue => issue.field === "substrateThickness");
  if (material || thickness) {
    const name = query?.constraints.find(item => item.type === "ENTITY" && item.field === "substrateMaterial")?.entityText;
    return [(material ? `${name ? `你说的“${name}”` : "墙体材料"}还需要确认具体叫法` : "墙体厚度还需要确认准确值")
      + (material && thickness ? "，墙厚也需要准确值" : "")
      + "。方便请设计师或施工方确认后告诉我吗？已经说过的使用位置和其他条件会保留，不用重新填写。"]; 
  }
  return issues.map(issue => customerQueryIdentityFeedback([issue], query, evidenceText)[0] ?? issue.reason);
}

/** 只解释原话可定位的未决名称，不从诊断原因推测实体或授权。 */
export function customerQueryIdentityFeedback(issues: readonly { field: string; reason: string }[], query?: SemanticQuery, evidenceText?: string) {
  return issues.flatMap(issue => {
    const constraint = query?.constraints.find(item => item.type === "ENTITY" && item.field === issue.field
      && item.entityText && item.evidence.includes(item.entityText) && evidenceText?.includes(item.evidence));
    const name = constraint?.entityText && constraint.entityText.length <= 80 ? customerName(constraint.entityText, "") : "";
    if (!name) return [];
    return [`你说的“${name}”还没能对应到唯一的${customerConditionLabel(issue.field)}。可以告诉我资料里的具体名称，或先查看有哪些参考做法。其他已明确的条件会保留，不用重复。`];
  });
}
