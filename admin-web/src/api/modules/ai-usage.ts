import type { AiUsageDays, AiUsageRecords, AiUsageSummary } from '@/types/ai-usage'
import { api } from '@/api/http/client'

const PREFIX = '/api/v1/platform/ai/usage'

export function fetchAiUsageSummary(
  days: AiUsageDays,
  signal?: AbortSignal
): Promise<AiUsageSummary> {
  return api.get<AiUsageSummary>(`${PREFIX}/summary`, {
    params: { days },
    signal,
  })
}

export function fetchAiUsageRecords(
  query: { days: AiUsageDays; page: number; pageSize: number },
  signal?: AbortSignal
): Promise<AiUsageRecords> {
  return api.get<AiUsageRecords>(`${PREFIX}/records`, {
    params: query,
    signal,
  })
}
