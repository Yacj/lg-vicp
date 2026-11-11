import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors duration-(--motion-duration) disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive:
          'bg-destructive-solid text-destructive-foreground hover:bg-destructive-solid/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40',
        outline:
          'border border-input bg-card text-foreground hover:border-ring/60 hover:text-primary dark:border-input dark:bg-card dark:hover:bg-fill',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-fill-strong',
        ghost: 'hover:bg-fill hover:text-foreground dark:hover:bg-fill',
        link: 'text-primary hover:text-primary/80',
      },
      size: {
        default: 'h-8 px-4 has-[>svg]:px-3',
        sm: 'h-7 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-8',
        /** 表格行内链接按钮：无高度、无内边距，便于多操作并排 */
        inline: 'h-auto gap-1 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

/**
 * Base UI 版本按钮：组合子元素使用官方 `render` 机制，不再使用 `asChild`。
 * 注意：Base UI 的 useButton 会把原生 `<button>` 的 type 默认成 `"button"`，
 * 因此放在 `<form>` 内的提交按钮必须显式写 `type='submit'`，否则表单不会提交。
 * `render` 传入非 `<button>` 元素时需同时设置 `nativeButton={false}`。
 */
function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot='button'
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
