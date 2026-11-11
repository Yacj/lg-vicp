/**
 * 工作台接口契约（对齐后端 `backend/src/modules/workbench/workbench.schemas.ts`）。
 *
 * 约定：**null 表示未提供**（无权限或该分区计算失败），真实零是 0。
 * 页面不得把 null 渲染成 0，也不得用 0 冒充「加载中」。
 * 展示文案（报告类型 / 审计动作 / 目标类型 / 热工模式）由后端翻译后下发。
 */

export type WorkbenchScopeMode = 'PLATFORM' | 'SELF'

export interface WorkbenchScope {
  mode: WorkbenchScopeMode
  label: string
}

export interface WorkbenchAiMetrics {
  conversations: number
  conversations7d: number
  tokensInput: number
  tokensOutput: number
}

export interface WorkbenchProjectMetrics {
  total: number
  public: number
  private: number
  department: number
}

export interface WorkbenchReportMetrics {
  total: number
  pendingReview: number
  failed: number
}

export interface WorkbenchMetrics {
  ai: WorkbenchAiMetrics | null
  projects: WorkbenchProjectMetrics | null
  reports: WorkbenchReportMetrics | null
}

export type WorkbenchActivityKind = 'PROJECT' | 'REPORT' | 'AUDIT'

export interface WorkbenchActivity {
  id: string
  kind: WorkbenchActivityKind
  title: string
  subtitle: string | null
  actorName: string | null
  createdAt: string
  /** 审计类为 null（不提供逐条跳转） */
  route: string | null
}

export interface WorkbenchOverview {
  generatedAt: string
  scope: WorkbenchScope
  permissions: string[]
  metrics: WorkbenchMetrics
  recent: {
    /** null = 项目/报告/审计三路都无权限 */
    items: WorkbenchActivity[] | null
  }
  /** 请求失败导致缺失的分区 key（不含无权限） */
  unavailable: string[]
}

export interface WorkbenchAiUsagePoint {
  /** YYYY-MM-DD */
  date: string
  conversations: number
  answers: number
}

export interface WorkbenchAiUsage {
  items: WorkbenchAiUsagePoint[]
  totals: {
    conversations: number
    answers: number
  }
}

export interface WorkbenchSearchHeat {
  total: number
  /** 0~1 零结果查询占比 */
  zeroResultRate: number
  top: Array<{ query: string; count: number }>
}

export interface WorkbenchThermal {
  total: number
  /** 0~1；没有可判定合规的记录时为 null */
  compliantRate: number | null
  byMode: Array<{ mode: string; label: string; count: number }>
}

export interface WorkbenchInsights {
  days: 7 | 30
  aiUsage: WorkbenchAiUsage | null
  searchHeat: WorkbenchSearchHeat | null
  thermal: WorkbenchThermal | null
  unavailable: string[]
}
