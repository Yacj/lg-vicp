/** 长度记法归一，不识别查询意图；只接受完整数字紧邻明确的长度单位。 */
function chineseNumber(text: string): number | undefined {
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (text.includes("点")) {
    const parts = text.split("点");
    if (parts.length !== 2 || !parts[1] || [...parts[1]].some(ch => digits[ch] == null)) return undefined;
    const whole = chineseNumber(parts[0]!);
    return whole == null ? undefined : Number(`${whole}.${[...parts[1]].map(ch => digits[ch]).join("")}`);
  }
  if (text.length === 1 && digits[text] != null) return digits[text];
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  let total = 0, pending: number | undefined, lastUnit = 10000, explicitZero = false;
  for (const ch of text) {
    if (digits[ch] != null) {
      if (pending != null && pending !== 0) return undefined;
      if (digits[ch] === 0) explicitZero = true;
      pending = digits[ch];
    } else {
      const unit = units[ch];
      if (!unit || unit >= lastUnit || pending === 0 || pending == null && unit !== 10) return undefined;
      total += (pending ?? 1) * unit;
      pending = undefined; lastUnit = unit; explicitZero = false;
    }
  }
  // 口语“一百二”可能指120或102，不能自动补齐。
  if (pending != null && pending > 0 && lastUnit > 10 && !explicitZero) return undefined;
  return total + (pending ?? 0);
}

export function normalizeLengthNotation(text: string): string {
  return text.normalize("NFKC").replace(/([0-9]+(?:\.[0-9]+)?|[零〇一二两三四五六七八九十百千点]+)\s*(毫米|厘米|公分|mm\b|cm\b)/gi,
    (raw, token: string, unit: string, offset: number, source: string) => {
      // 不将负长度或缺少明确连接的口语数词改成可执行正数。
      if (/[负−-]\s*$/.test(source.slice(0, offset))) return raw;
      const value = /^\d/.test(token) ? Number(token) : chineseNumber(token);
      if (value == null || !Number.isFinite(value)) return raw;
      const millimetres = value * (/^(?:cm|厘米|公分)$/i.test(unit) ? 10 : 1);
      // 中文单位后可直接跟英文材料名。保留单位词边界，不能把“25毫米ABC”
      // 归一成“25mmABC”后再把25识别为无单位性能目标。
      const boundary = /^[A-Za-z]/.test(source.slice(offset + raw.length)) ? " " : "";
      return `${Number(millimetres.toFixed(8))}mm${boundary}`;
    });
}
