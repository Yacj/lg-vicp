import type { SelectionTaskView } from '@/api/selection-types'

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export function parseSelectionTask(value: unknown): SelectionTaskView | null {
  const task = record(value)
  const progress = record(task?.progress)
  if (!task || typeof task.taskId !== 'string' || typeof task.revision !== 'number' || !progress)
    return null
  if (!Number.isInteger(progress.currentStep) || !Array.isArray(task.parts))
    return null
  return task as unknown as SelectionTaskView
}

export const selectionStepLabels = ['城市', '建筑类型', '部位与体系', '目标 K', '确认'] as const

export function selectionPartLabel(part: string) {
  return part === 'ROOF' ? '屋面' : '外墙'
}
