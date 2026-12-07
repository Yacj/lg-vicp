/**
 * 构造编号的自然序比较：D1-1 < D2-1 < D5-1，A1-2 < A1-10。
 *
 * 为什么不能直接比字符串：图集编号带数字段，字符串序会把 A1-10 排到 A1-2 前面；
 * 而客户和审图人员看的顺序是图集顺序。
 *
 * 为什么单独成文件：对话推荐（selection-recommendation）和方案报告
 * （solution-scheme-report）必须用同一套排序，否则同一条件下两边会给出不同的构造。
 */
export function compareSchemeCode(left: string | null | undefined, right: string | null | undefined): number {
  const a = tokenize(left ?? "");
  const b = tokenize(right ?? "");
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const x = a[index]!;
    const y = b[index]!;
    const xIsNumber = /^\d+$/.test(x);
    const yIsNumber = /^\d+$/.test(y);
    if (xIsNumber && yIsNumber) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff;
      continue;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

function tokenize(value: string): string[] {
  return value.match(/\d+|\D+/g) ?? [];
}
