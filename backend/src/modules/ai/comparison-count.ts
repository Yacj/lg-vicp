/** 封闭数量格式核验，仅校验已提案的比较数量，不判定意图或选择产品身份。 */
export function comparisonCountMatches(evidence: string, count: number) {
  const words: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const quantities = [...evidence.matchAll(/([0-9]+|[一二两三四五六七八九十])\s*(?:个|种|条|项|套|档)/g)]
    .map(match => words[match[1]!] ?? Number(match[1]));
  return quantities.length === 1 && quantities[0] === count && count >= 1 && count <= 10;
}
