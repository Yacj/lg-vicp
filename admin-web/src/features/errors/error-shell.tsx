import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type ErrorShellProps = {
  code: string
  title: string
  className?: string
  children?: ReactNode
}

/** 错误页统一外壳：状态码 + 标题 + 操作，不写解释性段落 */
export function ErrorShell({
  code,
  title,
  className,
  children,
}: ErrorShellProps) {
  return (
    <div
      className={cn(
        'flex min-h-svh w-full flex-col items-center justify-center gap-8 p-6',
        className
      )}
    >
      <div className='flex items-baseline gap-3'>
        <span className='text-4xl font-semibold tracking-tight text-muted-foreground/50'>
          {code}
        </span>
        <h1 className='text-xl font-semibold tracking-tight'>{title}</h1>
      </div>
      {children}
    </div>
  )
}
