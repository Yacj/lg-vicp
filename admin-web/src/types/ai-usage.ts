/** 用量天数。0 表示全部。 */
export type AiUsageDays = 0 | 7 | 30 | 90

export interface AiUsageBreakdown {
  answers: number
  tokensInput: number
  tokensOutput: number
}

export interface AiUsageScene extends AiUsageBreakdown {
  scene: string
  label: string
}

export interface AiUsageModel extends AiUsageBreakdown {
  model: string | null
  label: string
}

export interface AiUsageDailyPoint {
  date: string
  tokensInput: number
  tokensOutput: number
}

export interface AiUsageSummary {
  days: AiUsageDays
  scope: { mode: 'PLATFORM' | 'SELF'; label: string }
  note: string
  dailyNote: string | null
  totals: AiUsageBreakdown
  daily: AiUsageDailyPoint[]
  byScene: AiUsageScene[]
  byModel: AiUsageModel[]
}

export interface AiUsageRecord {
  id: string
  conversationId: string
  createdAt: string
  scene: string
  sceneLabel: string
  model: string | null
  modelLabel: string
  tokenInput: number
  tokenOutput: number
  durationMs: number | null
}

export interface AiUsageRecords {
  items: AiUsageRecord[]
  total: number
  page: number
  pageSize: number
}
