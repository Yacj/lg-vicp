import { Link } from '@tanstack/react-router'
import { X } from 'lucide-react'
import logoUrl from '@/assets/logo.png'
import { getAppTitle } from '@/lib/env'
import { cn } from '@/lib/utils'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { Button } from '../ui/button'

/** 侧栏只留产品名，字标已经是品牌，不再重复「管理端」。 */
function getSidebarTitle() {
  return getAppTitle().replace(/管理端$/, '').trim()
}

export function AppTitle() {
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          size='lg'
          className='gap-0 py-0 hover:bg-transparent active:bg-transparent'
          render={<div />}
        >
          <Link
            to='/'
            onClick={() => setOpenMobile(false)}
            className='flex min-w-0 flex-1 items-center gap-2 text-sm leading-tight'
          >
            <img
              src={logoUrl}
              alt='Longer'
              className='h-6 w-auto shrink-0 object-contain object-left group-data-[collapsible=icon]:size-6'
            />
            <span className='truncate text-lg font-medium leading-none group-data-[collapsible=icon]:hidden'>
              {getSidebarTitle()}
            </span>
          </Link>
          <ToggleSidebar />
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function ToggleSidebar({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar()

  return (
    <Button
      data-sidebar='trigger'
      data-slot='sidebar-trigger'
      variant='ghost'
      size='icon'
      // 桌面端的侧栏开关统一在顶栏，这里只作为移动端抽屉的关闭按钮
      className={cn('aspect-square size-8 max-md:scale-125 md:hidden', className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <X />
      <span className='sr-only'>关闭侧栏</span>
    </Button>
  )
}
