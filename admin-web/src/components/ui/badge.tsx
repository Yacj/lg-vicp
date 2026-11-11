import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex h-5.5 items-center justify-center gap-1 rounded-sm px-1.5 text-xs leading-5 font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] duration-(--motion-duration-fast) overflow-hidden',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90',
        secondary:
          'border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-fill-strong',
        destructive:
          'border-transparent bg-destructive-solid text-destructive-foreground [a&]:hover:bg-destructive-solid/90',
        outline:
          'border-input text-foreground [a&]:hover:bg-fill [a&]:hover:text-foreground',
        success: 'border-success-border bg-success-bg text-success',
        warning: 'border-warning-border bg-warning-bg text-warning',
        info: 'border-info-border bg-info-bg text-info',
        'destructive-soft':
          'border-destructive-border bg-destructive-bg text-destructive',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
)

function Badge({
  className,
  variant,
  dot = false,
  render,
  children,
  ...props
}: useRender.ComponentProps<'span'> &
  VariantProps<typeof badgeVariants> & {
    /** 状态点：AntD 风格的圆点徽标 */
    dot?: boolean
  }) {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      {
        children: (
          <>
            {dot && <span className='size-1.5 rounded-full bg-current' />}
            {children}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: 'badge',
      variant,
    },
  })
}

export { Badge, badgeVariants }
