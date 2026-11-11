/**
 * 轻度模糊匹配：专治错字、少字、多字。
 *
 * 用编辑距离而不是字符重合：「薄膜灰」和「薄抹灰」重合字符只有 2 个，
 * 但编辑距离只有 1，是同一个词写错了；两者结论完全相反。
 * 阈值保守，宁可要客户再说一遍，也不要把「夹心板」认成「复合板」。
 */
export function editDistance(left: string, right: string) {
  const a = [...left]
  const b = [...right]
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      current[j] = Math.min(current[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + cost)
    }
    previous = current
  }
  return previous[b.length]!
}

/** 0~1，1 表示完全相同 */
export function similarity(left: string, right: string) {
  const a = String(left ?? '').trim()
  const b = String(right ?? '').trim()
  if (!a || !b) return 0
  if (a === b) return 1
  return 1 - editDistance(a, b) / Math.max([...a].length, [...b].length)
}

/**
 * 从候选里挑出与 query 足够像的几项。
 * 短词（≤2 字）要求完全相同，避免「一层」被认成「二层」。
 */
export function fuzzyMatches<T>(query: string, items: readonly T[], nameOf: (item: T) => string, threshold = 0.62) {
  const text = String(query ?? '').trim()
  if (!text) return []
  const scored = items.map(item => ({ item, name: nameOf(item), score: similarity(text, nameOf(item)) }))
    .filter(entry => {
      const minLength = Math.min([...text].length, [...entry.name].length)
      return entry.score >= (minLength <= 2 ? 1 : threshold)
    })
    .sort((left, right) => right.score - left.score)
  return scored.map(entry => entry.item)
}

/** 在长句里找最像某个候选名称的片段：按候选名称长度做滑窗比一次 */
export function bestSubstringMatch<T>(message: string, items: readonly T[], nameOf: (item: T) => string, threshold = 0.62) {
  const text = String(message ?? '')
  const scored: Array<{ item: T, score: number }> = []
  for (const item of items) {
    const name = nameOf(item)
    const width = [...name].length
    if (width < 3 || width > text.length) continue
    const chars = [...text]
    let best = 0
    for (let start = 0; start + width <= chars.length; start++) {
      const window = chars.slice(start, start + width).join('')
      best = Math.max(best, similarity(window, name))
    }
    // 少字/多字时窗口宽度对不上，再放宽 ±1
    for (const delta of [-1, 1]) {
      const w = width + delta
      if (w < 3) continue
      for (let start = 0; start + w <= chars.length; start++) {
        const window = chars.slice(start, start + w).join('')
        best = Math.max(best, similarity(window, name))
      }
    }
    if (best >= threshold) scored.push({ item, score: best })
  }
  return scored.sort((left, right) => right.score - left.score).map(entry => entry.item)
}
