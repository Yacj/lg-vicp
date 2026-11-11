import { cn } from '@/lib/utils'
import type { UploadPhase } from './types'

type UploadProgressProps = {
  value: number
  phase: UploadPhase
  label?: string
  className?: string
}

const INDETERMINATE: UploadPhase[] = ['hashing', 'requesting']

/**
 * 进度条：宽度只能通过 CSS 变量 + 固定类名表达（AGENTS 3.4 对动态值的唯一放行方式）。
 */
export function UploadProgress({
  value,
  phase,
  label,
  className,
}: UploadProgressProps) {
  const indeterminate = INDETERMINATE.includes(phase)
  const failed = phase === 'failed'

  return (
    <div
      role='progressbar'
      aria-label={label ?? '上传进度'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(value)}
      className={cn(
        'h-1 w-full overflow-hidden rounded-full bg-fill-strong',
        className
      )}
    >
      <div
        data-phase={phase}
        style={
          indeterminate
            ? undefined
            : ({ '--progress': `${Math.min(100, Math.max(0, value))}%` } as React.CSSProperties)
        }
        className={cn(
          'h-full rounded-full transition-[width] duration-(--motion-duration) ease-standard motion-reduce:transition-none',
          indeterminate
            ? 'w-1/3 animate-pulse bg-primary/60 motion-reduce:animate-none'
            : 'w-(--progress)',
          failed ? 'bg-destructive' : 'bg-primary'
        )}
      />
    </div>
  )
}
