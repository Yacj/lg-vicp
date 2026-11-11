import type { WorkbenchActivityKind } from '@/types/workbench'
import type { TimelineRow } from '@/lib/workbench'

/** 动态类型 → 圆点颜色（枚举映射，禁止拼接类名） */
export const ACTIVITY_DOT_CLASS: Record<WorkbenchActivityKind, string> = {
  AUDIT: 'bg-fg-tertiary',
  PROJECT: 'bg-primary',
  REPORT: 'bg-success',
}

/** 单条动态的副标题：类型标签 + 后端补充说明（操作人 / 可见范围等） */
export function activityDescription(
  row: Pick<TimelineRow, 'kindLabel' | 'subtitle'>
): string {
  return row.subtitle ? `${row.kindLabel} · ${row.subtitle}` : row.kindLabel
}

/** 两种动态视图共用的入参 */
export interface ActivityFeedProps {
  rows: readonly TimelineRow[]
  loading?: boolean
  /** 后端返回 items === null：三路都无权限 */
  unavailable?: boolean
  onOpen: (path: string) => void
}
