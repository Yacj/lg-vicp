import { ChevronDown, LogOut, ShieldCheck, UserRound } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { accountRoleLabels } from '@/lib/system-user'
import { useProfileAvatar } from '@/hooks/use-profile-avatar'
import useDialogState from '@/hooks/use-dialog-state'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SignOutDialog } from '@/components/sign-out-dialog'

export function ProfileDropdown() {
  const [open, setOpen] = useDialogState()
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.user)

  const displayName = user?.displayName ?? ''
  const initial = displayName.slice(0, 1) || '·'
  const { url: avatarUrl } = useProfileAvatar()

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <Button
              variant='ghost'
              className='h-8 gap-2 rounded-full ps-1 pe-2'
              aria-label='账号'
            />
          }
        >
          <Avatar className='size-6'>
            {avatarUrl ? <AvatarImage src={avatarUrl} alt='' /> : null}
            <AvatarFallback className='text-xs'>{initial}</AvatarFallback>
          </Avatar>
          <span className='hidden max-w-28 truncate text-sm font-medium sm:inline'>
            {displayName || '—'}
          </span>
          <ChevronDown className='hidden size-3.5 opacity-60 sm:inline' />
        </DropdownMenuTrigger>
        <DropdownMenuContent className='w-56' align='end'>
          <DropdownMenuLabel className='font-normal'>
            <div className='flex flex-col gap-1.5'>
              <p className='text-sm leading-none font-medium'>
                {displayName || '—'}
              </p>
              <p className='text-xs leading-none text-muted-foreground'>
                {user ? accountRoleLabels[user.role] : '—'}
                {user?.phone ? ` · ${user.phone}` : ''}
              </p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate({ to: '/settings' })}>
            <UserRound />
            个人中心
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => navigate({ to: '/settings/account' })}
          >
            <ShieldCheck />
            账号安全
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant='destructive' onClick={() => setOpen(true)}>
            <LogOut />
            退出登录
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <SignOutDialog open={!!open} onOpenChange={setOpen} />
    </>
  )
}
