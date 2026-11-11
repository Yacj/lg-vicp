/**
 * 计算方式的确定性解析。
 *
 * 真跑发现：用户说「按当量计算」时，模型有时当轮抽不到 `calculationMode`，
 * 于是这一轮仍按「缺算法」处理、推荐走默认口径，下一轮才补上——同一句话要等两轮。
 * 这里只认**二选一已明确**的说法：只提当量、或只提分层。
 * 同时出现（「当量还是分层」「当量比分层薄」）一律不判，交回澄清流程。
 */
export function parseExplicitCalculationMode(message: string): "EQUIVALENT" | "LAYERED" | null {
  const text = message.replace(/\s+/g, "");
  const mentionsEquivalent = /当量/.test(text);
  const mentionsLayered = /分层/.test(text);
  if (mentionsEquivalent === mentionsLayered) return null;
  // 「不用当量」「别按分层」是否定，不能当成选择
  const target = mentionsEquivalent ? "当量" : "分层";
  if (new RegExp(`(?:不|别|无需|不用|不要)(?:用|按|采用)?${target}`).test(text)) return null;
  return mentionsEquivalent ? "EQUIVALENT" : "LAYERED";
}
