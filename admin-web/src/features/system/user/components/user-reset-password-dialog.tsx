import { useEffect } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDepartmentMember } from '@/types/system-user'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { resetUserPassword } from '@/api/modules/users'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

const schema = z
  .object({
    confirmPassword: z.string().min(1, '请再次输入新密码'),
    password: z.string().min(6, '密码至少 6 位'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: '两次输入的密码不一致',
    path: ['confirmPassword'],
  })

type Values = z.infer<typeof schema>

export interface UserResetPasswordDialogProps {
  user: SystemDepartmentMember | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function UserResetPasswordDialog({
  user,
  open,
  onOpenChange,
}: UserResetPasswordDialogProps) {
  const form = useForm<Values>({
    defaultValues: { confirmPassword: '', password: '' },
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (open) {
      form.reset({ confirmPassword: '', password: '' })
    }
  }, [form, open])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      if (!user) {
        throw new Error('缺少用户')
      }
      return resetUserPassword(user.id, values.password)
    },
    onError: (error) => {
      const message =
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '操作失败，请稍后重试'
      toast.error(message)
    },
    onSuccess: (result) => {
      toast.success(result.message)
      onOpenChange(false)
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-sm'>
        <DialogHeader>
          <DialogTitle>重置密码</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <FormField
              control={form.control}
              name='password'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>新密码</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete='new-password'
                      type='password'
                      {...field}
                    />
                  </FormControl>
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
                    <Input
                      autoComplete='new-password'
                      type='password'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button
                disabled={mutation.isPending}
                type='button'
                variant='outline'
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button disabled={mutation.isPending} type='submit'>
                {mutation.isPending && <Loader2 className='animate-spin' />}
                确认重置
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
