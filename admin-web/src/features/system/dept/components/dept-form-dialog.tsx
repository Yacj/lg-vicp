import { useEffect, useMemo } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDepartment, SystemDepartmentTreeNode } from '@/types/system-org'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createDepartment, updateDepartment } from '@/api/modules/system-org'
import {
  collectDepartmentSubtreeIds,
  findDepartmentTreeNode,
  flattenDepartmentOptions,
  toNullableText,
} from '@/lib/system-org'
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

const ROOT_VALUE = '__root__'

const schema = z.object({
  code: z
    .string()
    .trim()
    .min(1, '请输入部门编码')
    .max(80, '编码不超过 80 个字符'),
  email: z.union([z.literal(''), z.string().email('邮箱格式不正确')]),
  enabled: z.boolean(),
  leader: z.string().trim().max(120, '负责人不超过 120 个字符'),
  name: z
    .string()
    .trim()
    .min(1, '请输入部门名称')
    .max(120, '名称不超过 120 个字符'),
  parentId: z.string(),
  phone: z.string().trim().max(32, '联系电话不超过 32 个字符'),
  sortOrder: z.string().trim().regex(/^-?\d+$/, '排序值必须是整数'),
})

type Values = z.infer<typeof schema>

function emptyValues(parentId = ''): Values {
  return {
    code: '',
    email: '',
    enabled: true,
    leader: '',
    name: '',
    parentId,
    phone: '',
    sortOrder: '0',
  }
}

function toValues(department: SystemDepartment): Values {
  return {
    code: department.code,
    email: department.email ?? '',
    enabled: department.enabled,
    leader: department.leader ?? '',
    name: department.name,
    parentId: department.parentId ?? '',
    phone: department.phone ?? '',
    sortOrder: String(department.sortOrder),
  }
}

export interface DeptFormDialogProps {
  /** 完整部门树：上级部门选项取自这里，不受列表搜索影响 */
  tree: readonly SystemDepartmentTreeNode[]
  department: SystemDepartment | null
  open: boolean
  /** 新增子级部门时预置的上级 id */
  defaultParentId?: string
  onOpenChange: (open: boolean) => void
}

export function DeptFormDialog({
  tree,
  department,
  open,
  defaultParentId = '',
  onOpenChange,
}: DeptFormDialogProps) {
  const isEdit = Boolean(department)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (open) {
      form.reset(
        department ? toValues(department) : emptyValues(defaultParentId)
      )
    }
  }, [defaultParentId, department, form, open])

  /** 编辑时排除自身与后代，避免把部门挂到自己的子级下成环 */
  const parentOptions = useMemo(() => {
    if (!department) {
      return flattenDepartmentOptions(tree)
    }
    const node = findDepartmentTreeNode(tree, department.id)
    const excluded = node
      ? collectDepartmentSubtreeIds(node)
      : new Set([department.id])
    return flattenDepartmentOptions(tree, 0, excluded)
  }, [department, tree])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const common = {
        enabled: values.enabled,
        name: values.name,
        parentId: values.parentId || null,
        sortOrder: Number(values.sortOrder),
      }
      if (department) {
        return updateDepartment(department.id, {
          code: values.code,
          email: toNullableText(values.email),
          leader: toNullableText(values.leader),
          phone: toNullableText(values.phone),
          ...common,
        })
      }
      return createDepartment({ code: values.code, ...common })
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
      await queryClient.invalidateQueries({
        queryKey: ['system-department-tree'],
      })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑部门' : '新增部门'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <FormField
              control={form.control}
              name='parentId'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>上级部门</FormLabel>
                  <Select
                    items={[
                      { label: '无（根部门）', value: ROOT_VALUE },
                      ...parentOptions.map((option) => ({
                        label: option.label,
                        value: option.id,
                      })),
                    ]}
                    value={field.value || ROOT_VALUE}
                    onValueChange={(value) =>
                      field.onChange(value === ROOT_VALUE ? '' : value)
                    }
                  >
                    <FormControl>
                      <SelectTrigger className='w-full'>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={ROOT_VALUE}>无（根部门）</SelectItem>
                      {parentOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>部门名称</FormLabel>
                    <FormControl>
                      <Input autoComplete='off' {...field} />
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
                    <FormLabel>部门编码</FormLabel>
                    <FormControl>
                      <Input autoComplete='off' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {isEdit && (
              <>
                <div className='grid gap-4 sm:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='leader'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>负责人</FormLabel>
                        <FormControl>
                          <Input autoComplete='off' {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='phone'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>联系电话</FormLabel>
                        <FormControl>
                          <Input autoComplete='off' {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <FormField
                  control={form.control}
                  name='email'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>邮箱</FormLabel>
                      <FormControl>
                        <Input autoComplete='off' type='email' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            )}

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='sortOrder'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>排序</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='enabled'
                render={({ field }) => (
                  <FormItem className='flex items-center justify-between self-end rounded-md border px-3 py-2'>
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
            </div>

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
