import { useEffect } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createPost, updatePost } from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemPost } from '@/types/system-org'
import { toNullableText } from '@/lib/system-org'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const schema = z.object({
  code: z
    .string()
    .trim()
    .min(1, '请输入岗位编码')
    .regex(
      /^[a-z][a-z0-9_.-]{1,79}$/,
      '编码应以小写字母开头，仅包含小写字母、数字、点、下划线或连字符'
    ),
  enabled: z.boolean(),
  name: z
    .string()
    .trim()
    .min(1, '请输入岗位名称')
    .max(120, '名称不超过 120 个字符'),
  remark: z.string().trim().max(1000, '备注不超过 1000 个字符'),
  sortOrder: z.string().trim().regex(/^-?\d+$/, '排序值必须是整数'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { code: '', enabled: true, name: '', remark: '', sortOrder: '0' }
}

function toValues(post: SystemPost): Values {
  return {
    code: post.code,
    enabled: post.enabled,
    name: post.name,
    remark: post.remark ?? '',
    sortOrder: String(post.sortOrder),
  }
}

export interface PostFormDialogProps {
  post: SystemPost | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function PostFormDialog({ post, open, onOpenChange }: PostFormDialogProps) {
  const isEdit = Boolean(post)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (open) {
      form.reset(post ? toValues(post) : emptyValues())
    }
  }, [form, open, post])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload = {
        code: values.code,
        enabled: values.enabled,
        name: values.name,
        remark: toNullableText(values.remark),
        sortOrder: Number(values.sortOrder),
      }
      return post ? updatePost(post.id, payload) : createPost(payload)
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
      await queryClient.invalidateQueries({ queryKey: ['system-posts'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑岗位' : '新增岗位'}</DialogTitle>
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
                    <FormLabel>岗位名称</FormLabel>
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
                    <FormLabel>岗位编码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder='如 operation_director'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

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
