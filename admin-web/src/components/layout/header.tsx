import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

type HeaderProps = React.HTMLAttributes<HTMLElement> & {
  fixed?: boolean
  ref?: React.Ref<HTMLElement>
}

export function Header({ className, fixed, children, ...props }: HeaderProps) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    if (!fixed) return

    const onScroll = () => {
      const next = window.scrollY > 10
      // Only re-render when the threshold is actually crossed; otherwise the
      // sticky header repaints every scroll frame and visibly jitters.
      setScrolled((prev) => (prev === next ? prev : next))
    }

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })

    return () => window.removeEventListener('scroll', onScroll)
  }, [fixed])

  return (
    <header
      className={cn(
        'z-50 h-13 border-b border-split bg-card',
        fixed && 'header-fixed peer/header sticky top-0 w-[inherit]',
        scrolled && fixed ? 'shadow-card' : 'shadow-none',
        className
      )}
      {...props}
    >
      <div
        className={cn(
          'relative flex h-full items-center gap-3 p-4 sm:gap-4',
          scrolled &&
            fixed &&
            'after:absolute after:inset-0 after:-z-10 after:bg-card/20 after:backdrop-blur-lg'
        )}
      >
        <SidebarTrigger variant='outline' className='max-md:scale-125' />
        <Separator orientation='vertical' className='h-6' />
        {children}
      </div>
    </header>
  )
}
