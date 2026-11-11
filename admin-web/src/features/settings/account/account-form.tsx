import { useMemo, useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { toast } from 'sonner'
import { accountRoleLabels } from '@/lib/system-user'
import { useAuthStore } from '@/stores/auth-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Separator } from '@/components/ui/separator'
import { PasswordInput } from '@/components/password-input'
import { cn } from '@/lib/utils'

const passwordSchema = z
  .object({
    confirmPassword: z.string().min(1, '请再次输入新密码'),
    currentPassword: z.string().min(1, '请输入当前密码'),
    newPassword: z
      .string()
      .min(8, '密码至少 8 位')
      .max(32, '密码不能超过 32 位')
      .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, '密码需同时包含字母和数字'),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: '两次输入的新密码不一致',
    path: ['confirmPassword'],
  })
  .refine((values) => values.newPassword !== values.currentPassword, {
    message: '新密码不能与当前密码相同',
    path: ['newPassword'],
  })

type PasswordValues = z.infer<typeof passwordSchema>

const strengthLabels = ['弱', '中', '强'] as const

function passwordStrength(value: string): 0 | 1 | 2 {
  if (!value) {
    return 0
  }
  let score = 0
  if (value.length >= 8) score += 1
  if (/[A-Za-z]/.test(value) && /\d/.test(value)) score += 1
  if (/[^A-Za-z0-9]/.test(value) || value.length >= 12) score += 1
  return Math.min(2, score) as 0 | 1 | 2
}

function InfoRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className='grid grid-cols-[6rem_1fr] items-center gap-4 py-2.5'>
      <dt className='text-sm leading-5 text-muted-foreground'>{label}</dt>
      <dd className='min-w-0 text-sm leading-5 text-foreground'>{children}</dd>
    </div>
  )
}

export function AccountForm() {
  const user = useAuthStore((state) => state.user)
  const [submitting, setSubmitting] = useState(false)

  const form = useForm<PasswordValues>({
    defaultValues: {
      confirmPassword: '',
      currentPassword: '',
      newPassword: '',
    },
    resolver: zodResolver(passwordSchema),
  })

  const newPassword = form.watch('newPassword')
  const strength = useMemo(() => passwordStrength(newPassword), [newPassword])

  const onSubmit = () => {
    setSubmitting(true)
    window.setTimeout(() => {
      setSubmitting(false)
      form.reset()
      toast.success('密码已更新')
    }, 400)
  }

  return (
    <div className='space-y-6'>
      <section>
        <h3 className='text-sm leading-5 font-semibold text-foreground'>
          修改密码
        </h3>
        <p className='mt-1 text-sm leading-5 text-muted-foreground'>
          建议使用 8-32 位字母与数字组合，不要与其他站点复用同一密码。
        </p>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className='mt-4 max-w-sm space-y-5'
          >
            <FormField
              control={form.control}
              name='currentPassword'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>当前密码</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete='current-password'
                      placeholder='请输入当前密码'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='newPassword'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>新密码</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete='new-password'
                      placeholder='请输入新密码'
                      {...field}
                    />
                  </FormControl>
                  {newPassword ? (
                    <div className='flex items-center gap-2'>
                      <div className='flex flex-1 gap-1'>
                        {[0, 1, 2].map((index) => (
                          <span
                            key={index}
                            className={cn(
                              'h-1 flex-1 rounded-full bg-fill-strong',
                              index <= strength &&
                                (strength === 0
                                  ? 'bg-destructive'
                                  : strength === 1
                                    ? 'bg-warning'
                                    : 'bg-success')
                            )}
                          />
                        ))}
                      </div>
                      <span className='w-4 text-xs leading-5 text-muted-foreground'>
                        {strengthLabels[strength]}
                      </span>
                    </div>
                  ) : (
                    <FormDescription>
                      至少 8 位，需同时包含字母和数字
                    </FormDescription>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='confirmPassword'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>确认新密码</FormLabel>
                  <FormControl>
                    <PasswordInput
                      autoComplete='new-password'
                      placeholder='请再次输入新密码'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button type='submit' disabled={submitting}>
              {submitting ? '提交中…' : '更新密码'}
            </Button>
          </form>
        </Form>
      </section>

      <Separator />

      <section>
        <h3 className='text-sm leading-5 font-semibold text-foreground'>
          登录信息
        </h3>
        <dl className='mt-2 divide-y divide-split'>
          <InfoRow label='登录账号'>
            {user?.phone ?? user?.email ?? '—'}
          </InfoRow>
          <InfoRow label='绑定手机'>{user?.phone ?? '—'}</InfoRow>
          <InfoRow label='绑定邮箱'>{user?.email ?? '—'}</InfoRow>
          <InfoRow label='登录端'>
            <Badge variant='info' dot>
              B 端管理后台
            </Badge>
          </InfoRow>
          <InfoRow label='权限角色'>
            {user ? accountRoleLabels[user.role] : '—'}
          </InfoRow>
        </dl>
        <p className='mt-3 text-xs leading-5 text-fg-tertiary'>
          登录账号与绑定信息由平台管理员维护；忘记密码时请联系管理员重置。
        </p>
      </section>
    </div>
  )
}
