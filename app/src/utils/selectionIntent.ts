interface CandidateLike {
  candidateId: string
  constructionCode?: string
  kValue?: number
  confirmationEligible?: boolean
}

/**
 * 客户用自然语言点方案。
 *
 * 设计原则：只在「有把握」时接管，其余一律返回 null 交回原来的对话流程。
 * 猜错的代价比不处理大得多——客户说「再看看」不能被当成选方案。
 */
export type SelectionIntent =
  | { kind: 'CLEAR' }
  | { kind: 'ALL' }
  | { kind: 'CODE', code: string }

const ALL_PATTERN = /^(都|全部|全要|都要|全都|全选|随便|你定|都行|all|any)$/
const CLEAR_PATTERN = /^(不用了|不要了|取消|算了|重新选|清空|换个条件|重来)$/
/** 图集编号：A3-4 / A3—4 / a3 4；允许带「外墙/屋面」前缀 */
const CODE_PATTERN = /(外墙|屋面|屋顶)?\s*([A-Za-z]{1,2})\s*\d*\s*[-—－]\s*\d+/g

/** 归一化：去空格、统一横线、大写，用于编号比较 */
export function normalizeConstructionCode(value: string) {
  return value.replace(/^(外墙|屋面|屋顶)/, '').replace(/[\s—－-]+/g, '-').toUpperCase()
}

export function parseSelectionIntent(text: string, candidates: CandidateLike[]): SelectionIntent | null {
  const raw = text.trim()
  if (!raw || raw.length > 24)
    return null
  // 纯符号/带问号的不当选择
  if (/[?？]/.test(raw))
    return null
  const compact = raw.replace(/[\s,，。.!！~～]+/g, '')

  if (CLEAR_PATTERN.test(compact))
    return { kind: 'CLEAR' }

  if (ALL_PATTERN.test(compact))
    return candidates.length ? { kind: 'ALL' } : null

  const codes = [...raw.matchAll(CODE_PATTERN)]
    .map(match => normalizeConstructionCode(match[0]))
    .filter(Boolean)
  const known = new Set(candidates.map(candidate => normalizeConstructionCode(candidate.constructionCode ?? '')))
  const hit = codes.find(code => known.has(code))
  return hit ? { kind: 'CODE', code: hit } : null
}

/**
 * 选定后要落到哪些候选：
 * - 全都：所有可确认的档位
 * - 指定构造：取该构造下 K 最小的一档（最稳的达标档），避免一次塞进 9 个档位
 */
export function resolveSelectionCandidateIds(intent: SelectionIntent, candidates: CandidateLike[]) {
  const eligible = candidates.filter(candidate => candidate.confirmationEligible !== false)
  if (intent.kind === 'ALL')
    return eligible.map(candidate => candidate.candidateId)
  if (intent.kind !== 'CODE')
    return []
  const same = eligible.filter(candidate => normalizeConstructionCode(candidate.constructionCode ?? '') === intent.code)
  if (!same.length)
    return []
  const best = same.reduce((left, right) => {
    const leftK = Number.isFinite(Number(left.kValue)) ? Number(left.kValue) : Number.POSITIVE_INFINITY
    const rightK = Number.isFinite(Number(right.kValue)) ? Number(right.kValue) : Number.POSITIVE_INFINITY
    return rightK < leftK ? right : left
  })
  return [best.candidateId]
}
