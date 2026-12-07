import { useQuery } from '@tanstack/react-query'
import type { SystemDepartmentMember } from '@/types/system-user'
import { fetchUserDetail } from '@/api/modules/users'
import {
  resolveAccountTypeLabel,
  resolveUserAccessTags,
  userGenderLabels,
  userStatusLabels,
} from '@/lib/system-user'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'

function InfoItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className='grid gap-1'>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='truncate text-sm'>{value || '—'}</dd>
    </div>
  )
}

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className='grid gap-3'>
      <h3 className='text-sm font-medium'>{title}</h3>
      {children}
    </section>
  )
}

export interface UserDetailSheetProps {
  user: SystemDepartmentMember | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function UserDetailSheet({
  user,
  open,
  onOpenChange,
}: UserDetailSheetProps) {
  const userId = user?.id ?? null
  const detailQuery = useQuery({
    enabled: open && Boolean(userId),
    queryFn: () => {
      if (!userId) {
        throw new Error('缺少用户')
      }
      return fetchUserDetail(userId)
    },
    queryKey: ['system-user-detail', userId],
  })

  const detail = detailQuery.data
  const profile = detail?.user ?? user
  const accessTags = profile ? resolveUserAccessTags(profile) : []
  const initial = profile?.displayName.slice(0, 1) || '·'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className='flex w-full flex-col gap-0 p-0 sm:max-w-md'>
        <SheetHeader className='border-b px-6 py-5 pe-12'>
          <div className='flex items-center gap-3'>
            <Avatar className='size-11'>
              {profile?.avatarUrl ? (
                <AvatarImage src={profile.avatarUrl} alt={profile.displayName} />
              ) : null}
              <AvatarFallback className='bg-primary/10 text-base font-semibold text-primary'>
                {initial}
              </AvatarFallback>
            </Avatar>
            <div className='min-w-0 flex-1'>
              <SheetTitle className='truncate text-base'>
                {profile?.displayName ?? '用户详情'}
              </SheetTitle>
              <SheetDescription className='truncate text-xs'>
                {profile?.loginIdentifier ?? '—'}
              </SheetDescription>
            </div>
            {profile &&
              (profile.deletedAt ? (
                <Badge variant='destructive'>已删除</Badge>
              ) : (
                <Badge
                  variant={
                    profile.status === 'ACTIVE' ? 'default' : 'secondary'
                  }
                >
                  {userStatusLabels[profile.status]}
                </Badge>
              ))}
          </div>
        </SheetHeader>

        {detailQuery.isPending ? (
          <div className='grid gap-4 px-6 py-6'>
            <Skeleton className='h-4 w-1/3' />
            <div className='grid grid-cols-2 gap-4'>
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className='h-8 w-full' />
              ))}
            </div>
            <Skeleton className='h-4 w-1/4' />
            <Skeleton className='h-16 w-full' />
          </div>
        ) : detailQuery.isError ? (
          <div className='grid gap-3 px-6 py-10 text-center'>
            <p className='text-sm text-destructive'>详情加载失败</p>
            <Button
              size='sm'
              variant='outline'
              className='mx-auto w-fit'
              onClick={() => void detailQuery.refetch()}
            >
              重试
            </Button>
          </div>
        ) : (
          <div className='flex-1 space-y-7 overflow-y-auto px-6 py-6'>
            <Section title='基本信息'>
              <dl className='grid grid-cols-2 gap-x-6 gap-y-4'>
                <InfoItem label='手机号' value={profile?.phone} />
                <InfoItem label='邮箱' value={profile?.email} />
                <InfoItem
                  label='性别'
                  value={profile ? userGenderLabels[profile.gender] : ''}
                />
                <InfoItem
                  label='账号类型'
                  value={profile ? resolveAccountTypeLabel(profile.role, profile.channelType) : ''}
                />
              </dl>
            </Section>

            <Section title='访问权限'>
              {accessTags.length > 0 ? (
                <div className='flex flex-wrap gap-2'>
                  {accessTags.map((tag) => (
                    <Badge
                      key={tag.app}
                      variant={tag.app === 'ADMIN' ? 'default' : 'secondary'}
                    >
                      {tag.label}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className='text-sm text-muted-foreground'>—</p>
              )}
            </Section>

            <Section title='角色与岗位'>
              <dl className='grid gap-4'>
                <div className='grid gap-1.5'>
                  <dt className='text-xs text-muted-foreground'>角色</dt>
                  <dd className='flex flex-wrap gap-1.5'>
                    {detail && detail.roles.length > 0 ? (
                      detail.roles.map((role) => (
                        <Badge key={role.id} variant='secondary'>
                          {role.name}
                        </Badge>
                      ))
                    ) : (
                      <span className='text-sm text-muted-foreground'>—</span>
                    )}
                  </dd>
                </div>
                <div className='grid gap-1.5'>
                  <dt className='text-xs text-muted-foreground'>岗位</dt>
                  <dd className='flex flex-wrap gap-1.5'>
                    {detail && detail.posts.length > 0 ? (
                      detail.posts.map((post) => (
                        <Badge key={post.id} variant='outline'>
                          {post.name}
                        </Badge>
                      ))
                    ) : (
                      <span className='text-sm text-muted-foreground'>—</span>
                    )}
                  </dd>
                </div>
                <InfoItem
                  label='所属部门'
                  value={
                    detail && detail.departments.length > 0
                      ? `${detail.departments.length} 个`
                      : ''
                  }
                />
              </dl>
            </Section>

            {profile?.remark && (
              <Section title='备注'>
                <p className='text-sm whitespace-pre-wrap text-foreground/80'>
                  {profile.remark}
                </p>
              </Section>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
