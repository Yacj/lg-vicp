import type { UploadPhase } from '../types'

export type PhaseBadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'success'
  | 'warning'
  | 'info'
  | 'destructive-soft'

const PHASE_BADGE: Record<
  UploadPhase,
  { variant: PhaseBadgeVariant; label: string }
> = {
  canceled: { label: '已取消', variant: 'outline' },
  completing: { label: '确认上传', variant: 'info' },
  failed: { label: '失败', variant: 'destructive-soft' },
  hashing: { label: '校验中', variant: 'info' },
  pending: { label: '等待上传', variant: 'secondary' },
  processing: { label: '解析中', variant: 'warning' },
  requesting: { label: '申请凭证', variant: 'info' },
  success: { label: '已完成', variant: 'success' },
  uploading: { label: '上传中', variant: 'info' },
}

const ACTIVE_PHASES: UploadPhase[] = [
  'hashing',
  'requesting',
  'uploading',
  'completing',
  'processing',
]

export function phaseBadgeOf(file: {
  phase: UploadPhase
  reused?: boolean
  serverStatus?: string
}): { variant: PhaseBadgeVariant; label: string } {
  if (file.phase === 'success' && file.reused) {
    return { label: '已秒传', variant: 'success' }
  }
  if (file.phase === 'success' && file.serverStatus === 'FAILED') {
    return { label: '解析失败', variant: 'destructive-soft' }
  }
  if (file.phase === 'processing' && file.serverStatus === 'OCR_REQUIRED') {
    return { label: '需 OCR', variant: 'warning' }
  }
  return PHASE_BADGE[file.phase]
}

export function isActivePhase(phase: UploadPhase): boolean {
  return ACTIVE_PHASES.includes(phase)
}
