import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from '@tanstack/react-router'
import type { CaptchaChallenge } from '@/types/auth'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Loader2, LogIn, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { fetchCaptcha } from '@/api/modules/auth'
import { useAuthStore } from '@/stores/auth-store'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/password-input'

const formSchema = z.object({
  identifier: z.string().min(1, '请输入账号'),
  password: z.string().min(1, '请输入密码'),
  captchaCode: z.string().optional(),
})

type LoginFormValues = z.infer<typeof formSchema>

interface UserAuthFormProps extends React.HTMLAttributes<HTMLFormElement> {
  redirectTo?: string
}

function toMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '登录失败，请稍后重试'
}

export function UserAuthForm({
  className,
  redirectTo,
  ...props
}: UserAuthFormProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null)
  const [captchaError, setCaptchaError] = useState(false)
  const navigate = useNavigate()
  const login = useAuthStore((state) => state.login)

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      captchaCode: '',
      identifier: '',
      password: '',
    },
  })

  const refreshCaptcha = useCallback(async () => {
    setCaptchaError(false)
    try {
      setCaptcha(await fetchCaptcha())
    } catch {
      setCaptcha(null)
      setCaptchaError(true)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchCaptcha()
      .then((challenge) => {
        if (!cancelled) {
          setCaptcha(challenge)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCaptchaError(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const captchaEnabled = captcha?.captchaEnabled === true

  async function onSubmit(data: LoginFormValues) {
    if (captchaEnabled && !data.captchaCode?.trim()) {
      form.setError('captchaCode', { message: '请输入验证码' })
      return
    }

    setIsLoading(true)
    try {
      await login({
        captchaCode: data.captchaCode?.trim() ?? '',
        captchaUuid: captcha?.uuid ?? '',
        identifier: data.identifier.trim(),
        password: data.password,
      })
      toast.success('登录成功')
      navigate({ to: redirectTo || '/', replace: true })
    } catch (error) {
      toast.error(toMessage(error))
      form.setValue('captchaCode', '')
      if (captchaEnabled) {
        await refreshCaptcha()
      }
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-4', className)}
        {...props}
      >
        <FormField
          control={form.control}
          name='identifier'
          render={({ field }) => (
            <FormItem>
              <FormLabel>账号</FormLabel>
              <FormControl>
                <Input
                  autoComplete='username'
                  placeholder='请输入账号'
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name='password'
          render={({ field }) => (
            <FormItem>
              <FormLabel>密码</FormLabel>
              <FormControl>
                <PasswordInput
                  autoComplete='current-password'
                  placeholder='请输入密码'
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {captchaEnabled && (
          <FormField
            control={form.control}
            name='captchaCode'
            render={({ field }) => (
              <FormItem>
                <FormLabel>验证码</FormLabel>
                <div className='flex items-center gap-2'>
                  <FormControl>
                    <Input
                      autoComplete='off'
                      placeholder='请输入验证码'
                      {...field}
                    />
                  </FormControl>
                  <button
                    type='button'
                    className='flex h-8 min-w-24 items-center justify-center rounded-md border border-input bg-card transition-colors duration-(--motion-duration) hover:border-ring/60'
                    onClick={() => void refreshCaptcha()}
                    aria-label='刷新验证码'
                  >
                    {captcha?.image ? (
                      <img src={captcha.image} alt='验证码' className='h-7' />
                    ) : (
                      <RefreshCw className='size-4 text-muted-foreground' />
                    )}
                  </button>
                </div>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        {captchaError && (
          <p className='text-sm text-destructive'>验证码加载失败，请刷新重试</p>
        )}
        <Button
          type='submit'
          size='lg'
          className='mt-2 w-full'
          disabled={isLoading}
        >
          {isLoading ? <Loader2 className='animate-spin' /> : <LogIn />}
          登录
        </Button>
      </form>
    </Form>
  )
}
