import { useEffect, useMemo } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  SystemDepartmentMember,
  SystemUserGender,
  SystemUserStatus,
} from '@/types/system-user'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createUser, updateUser } from '@/api/modules/users'
import { userGenderLabels, userStatusLabels } from '@/lib/system-user'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

export interface UserFormValues {
  displayName: string
  email: string
  gender: SystemUserGender
  identifier: string
  password: string
  phone: string
  remark: string
  status: SystemUserStatus
}

const optionalEmail = z.union([
  z.literal(''),
  z.string().email('邮箱格式不正确'),
])

/** 新建要求账号与初始密码，编辑只改资料，账号与密码不在此处维护 */
function buildUserSchema(isEdit: boolean) {
  return z.object({
    displayName: z
      .string()
      .trim()
      .min(1, '请输入姓名')
      .max(50, '姓名不超过 50 个字符'),
    email: optionalEmail,
    gender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']),
    identifier: isEdit
      ? z.string()
      : z
          .string()
          .trim()
          .min(1, '请输入登录账号')
          .max(50, '账号不超过 50 个字符'),
    password: isEdit ? z.string() : z.string().min(6, '密码至少 6 位'),
    phone: z.string().trim().max(20, '手机号不超过 20 个字符'),
    remark: z.string().trim().max(200, '备注不超过 200 个字符'),
    status: z.enum(['ACTIVE', 'DISABLED']),
  })
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function emptyValues(): UserFormValues {
  return {
    displayName: '',
    email: '',
    gender: 'UNKNOWN',
    identifier: '',
    password: '',
    phone: '',
    remark: '',
    status: 'ACTIVE',
  }
}

export interface UserFormDialogProps {
  /** 传入用户表示编辑，否则为新建 */
  user: SystemDepartmentMember | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function UserFormDialog({
  user,
  open,
  onOpenChange,
}: UserFormDialogProps) {
  const isEdit = Boolean(user)
  const queryClient = useQueryClient()
  const schema = useMemo(() => buildUserSchema(isEdit), [isEdit])

  const form = useForm<UserFormValues>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (!open) {
      return
    }
    form.reset(
      user
        ? {
            displayName: user.displayName,
            email: user.email ?? '',
            gender: user.gender,
            identifier: user.loginIdentifier ?? '',
            password: '',
            phone: user.phone ?? '',
            remark: user.remark ?? '',
            status: user.status,
          }
        : emptyValues()
    )
  }, [form, open, user])

  const mutation = useMutation({
    mutationFn: async (values: UserFormValues) => {
      if (user) {
        return updateUser(user.id, {
          displayName: values.displayName,
          email: values.email || null,
          gender: values.gender,
          phone: values.phone || null,
          remark: values.remark || null,
          status: values.status,
        })
      }
      return createUser({
        displayName: values.displayName,
        email: values.email || undefined,
        gender: values.gender,
        identifier: values.identifier,
        password: values.password,
        phone: values.phone || undefined,
        remark: values.remark || undefined,
        role: 'SUPER_ADMIN',
        status: values.status,
      })
    },
    onError: (error) => {
      toast.error(errorMessage(error))
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['system-users'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑用户' : '新建用户'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='identifier'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>登录账号</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        disabled={isEdit}
                        placeholder='请输入登录账号'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='displayName'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>姓名</FormLabel>
                    <FormControl>
                      <Input placeholder='请输入姓名' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {!isEdit && (
              <FormField
                control={form.control}
                name='password'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>初始密码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='new-password'
                        placeholder='至少 6 位'
                        type='password'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='gender'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>性别</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue>{userGenderLabels[field.value]}</SelectValue>
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {Object.entries(userGenderLabels).map(
                          ([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='status'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>状态</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue>{userStatusLabels[field.value]}</SelectValue>
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {Object.entries(userStatusLabels).map(
                          ([value, label]) => (
                            <SelectItem key={value} value={value}>
                              {label}
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='phone'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>手机号</FormLabel>
                    <FormControl>
                      <Input placeholder='选填' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='email'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>邮箱</FormLabel>
                    <FormControl>
                      <Input placeholder='选填' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name='remark'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>备注</FormLabel>
                  <FormControl>
                    <Textarea placeholder='选填' rows={3} {...field} />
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
                保存
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
