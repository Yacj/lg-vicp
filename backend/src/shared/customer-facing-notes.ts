/**
 * 内部识别/核验备注不该出现在客户回答里。
 *
 * 这些句子是给录入人员的：「按原文字形抄录，请人工核对」「印刷页码暂无法确定，可查看完整原页」
 * 「已留空，请核对原图页脚」「图签页次与 pageLabel 不一致」——
 * 客户看不懂，也做不了什么，只会觉得系统在报错。真正要提示数据不确定时，
 * 一句话「该页印刷信息以原图为准」就够了，由提示词约束模型去说。
 *
 * 这里做的是最后一道闸：参考回答是整段生成、一次性推送的，可以逐行过滤；
 * 流式回答没法事后裁，靠 HARD_RESPONSE_CONSTRAINTS 里的规则约束模型。
 */
const INTERNAL_NOTE_PATTERNS: RegExp[] = [
  /请人工核对/,
  /按原文字形抄录/,
  /印刷页码暂(时)?无法确定/,
  /已留空/,
  /核对原图(页脚)?/,
  /pageLabel/i,
  /与当前.{0,8}页签.{0,8}不一致/
];

function isInternalNote(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  return INTERNAL_NOTE_PATTERNS.some(pattern => pattern.test(text));
}

/** 逐行剔除内部备注；被剔除行留下的多余空行压回一段 */
export function stripInternalReviewNotes(text: string): string {
  const lines = String(text ?? "").split(/\r?\n/);
  const kept = lines.filter(line => !isInternalNote(line));
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
