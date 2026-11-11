/**
 * 宽松比对用的文本归一化。
 *
 * 客户在手机上输入，全角字母数字、大小写、多余空格都很常见：
 * 「ＣＢ型」「cb型」「C B 型」都应该是同一个东西。
 * 所有面向客户输入的比对都应该先过这一层，避免每遇到一种写法就补一条规则。
 */
export function normalizeLoose(value: string): string {
  return value
    .replace(/\u3000/g, " ")
    // 全角字母/数字转半角（ＦＦ０１～ＦＦ５Ａ 等）
    .replace(/[\uFF01-\uFF5E]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/\s+/g, "")
    .toLowerCase()
}

/** 判断两个文本在宽松口径下是否相等 */
export function looseEquals(left: string, right: string): boolean {
  return normalizeLoose(left) === normalizeLoose(right)
}

/** 判断 haystack 在宽松口径下是否包含 needle */
export function looseIncludes(haystack: string, needle: string): boolean {
  const target = normalizeLoose(needle)
  return target.length > 0 && normalizeLoose(haystack).includes(target)
}
