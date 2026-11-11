import { useEffect } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemRole } from '@/types/system-org'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createRole, updateRole } from '@/api/modules/system-org'
import { dataScopeLabels, dataScopeOptions } from '@/lib/system-role'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const schema = z.object({
  code: z
    .string()
    .trim()
    .min(1, '请输入角色编码')
    .max(50, '编码不超过 50 个字符')
    .regex(/^[a-z0-9_]+$/, '仅支持小写字母、数字与下划线'),
  dataScope: z.enum([
    'ALL',
    'CUSTOM',
    'DEPT',
    'DEPT_AND_CHILDREN',
    'PROJECT_OWNER',
    'SELF',
  ]),
  description: z.string().trim().max(200, '描述不超过 200 个字符'),
  enabled: z.boolean(),
  name: z
    .string()
    .trim()
    .min(1, '请输入角色名称')
    .max(50, '名称不超过 50 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return {
    code: '',
    dataScope: 'SELF',
    description: '',
    enabled: true,
    name: '',
  }
}

export interface RoleFormDialogProps {
  role: SystemRole | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function RoleFormDialog({
  role,
  open,
  onOpenChange,
}: RoleFormDialogProps) {
  const isEdit = Boolean(role)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (!open) {
      return
    }
    form.reset(
      role
        ? {
            code: role.code,
            dataScope: role.dataScope,
            description: role.description ?? '',
            enabled: role.enabled,
            name: role.name,
          }
        : emptyValues()
    )
  }, [form, open, role])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      if (role) {
        return updateRole(role.id, {
          dataScope: values.dataScope,
          description: values.description || '',
          enabled: values.enabled,
          name: values.name,
        })
      }
      return createRole({
        code: values.code,
        dataScope: values.dataScope,
        description: values.description || undefined,
        enabled: values.enabled,
        name: values.name,
      })
    },
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '操作失败，请稍后重试'
      )
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['system-roles'] })
      await queryClient.invalidateQueries({ queryKey: ['system-roles-manage'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑角色' : '新建角色'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>角色名称</FormLabel>
                    <FormControl>
                      <Input placeholder='如：平台管理员' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='code'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>角色编码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        disabled={isEdit}
                        placeholder='如：platform_admin'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name='dataScope'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>数据范围</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger className='w-full'>
                        <SelectValue>{dataScopeLabels[field.value]}</SelectValue>
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {dataScopeOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='description'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>描述</FormLabel>
                  <FormControl>
                    <Textarea placeholder='选填' rows={3} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <FormItem className='flex items-center justify-between rounded-md border px-3 py-2'>
                  <FormLabel className='m-0'>启用</FormLabel>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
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
