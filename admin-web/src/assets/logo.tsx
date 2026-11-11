import { type SVGProps } from 'react'
import { cn } from '@/lib/utils'

/**
 * 品牌标记：三段错位叠层，对应建筑构造层与节能分层。
 * 使用 currentColor，随容器前景色变化。
 */
export function Logo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox='0 0 32 32'
      xmlns='http://www.w3.org/2000/svg'
      height='24'
      width='24'
      fill='none'
      stroke='currentColor'
      strokeWidth='2'
      strokeLinejoin='round'
      strokeLinecap='round'
      role='img'
      aria-label='蓝格 VICP'
      className={cn('size-6', className)}
      {...props}
    >
      <rect x='4' y='5' width='24' height='6' rx='2' />
      <rect x='4' y='13' width='18' height='6' rx='2' />
      <rect x='4' y='21' width='12' height='6' rx='2' />
    </svg>
  )
}
