import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { PublicLibraryCategory } from '@/types/public-library'
import { Loader2 } from 'lucide-react'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { toast } from 'sonner'
import {
  createLibraryCategory,
  updateLibraryCategory,
} from '@/api/modules/public-library'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormDescription,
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
    .min(1, '请输入分类编码')
    .max(80, '分类编码不能超过 80 个字符'),
  description: z.string().trim().max(2000, '说明不能超过 2000 个字符'),
  enabled: z.boolean(),
  name: z
    .string()
    .trim()
    .min(1, '请输入分类名称')
    .max(120, '分类名称不能超过 120 个字符'),
  sortOrder: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, '排序值需为 0–9999 的整数'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { code: '', description: '', enabled: true, name: '', sortOrder: '0' }
}

function toValues(category: PublicLibraryCategory): Values {
  return {
    code: category.code,
    description: category.description ?? '',
    enabled: category.enabled,
    name: category.name,
    sortOrder: String(category.sortOrder),
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface LibraryCategoryDialogProps {
  category: PublicLibraryCategory | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void | Promise<void>
}

/**
 * 文库分类新增 / 编辑弹窗。表单体在打开或切换条目时重新挂载，输入值从初始态开始。
 */
export function LibraryCategoryDialog({
  category,
  open,
  onOpenChange,
  onSaved,
}: LibraryCategoryDialogProps) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='sm:max-w-md'>
        {present ? (
          <LibraryCategoryDialogBody
            category={category}
            key={category?.id ?? 'new'}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function LibraryCategoryDialogBody({
  category,
  onOpenChange,
  onSaved,
}: Omit<LibraryCategoryDialogProps, 'open'>) {
  const isEdit = Boolean(category)
  const [submitting, setSubmitting] = useState(false)

  const form = useForm<Values>({
    defaultValues: category ? toValues(category) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const input = {
        code: values.code.trim(),
        description: values.description.trim() || null,
        enabled: values.enabled,
        name: values.name.trim(),
        sortOrder: Number(values.sortOrder),
      }
      return category
        ? updateLibraryCategory(category.id, input)
        : createLibraryCategory(input)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      setSubmitting(false)
      toast.success(isEdit ? '分类已保存' : '分类已新增')
      onOpenChange(false)
      await onSaved()
    },
  })

  const submit = form.handleSubmit((values) => {
    setSubmitting(true)
    mutation.mutate(values)
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEdit ? '编辑分类' : '新增分类'}</DialogTitle>
        <DialogDescription>
          分类编码用于数据对账，建议使用英文短标识（如
          code-guide），保存后可修改。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form className='grid gap-4' onSubmit={submit}>
          <div className='grid gap-4 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='name'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>分类名称</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={120}
                      placeholder='如：标准规范'
                      {...field}
                    />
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
                  <FormLabel>分类编码</FormLabel>
                  <FormControl>
                    <Input
                      className='font-mono'
                      maxLength={80}
                      placeholder='standard'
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
            name='description'
            render={({ field }) => (
              <FormItem>
                <FormLabel>说明</FormLabel>
                <FormControl>
                  <Textarea
                    className='min-h-20'
                    maxLength={2000}
                    placeholder='选填，用于运营侧理解分类边界'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className='grid gap-4 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='sortOrder'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>排序</FormLabel>
                  <FormControl>
                    <Input inputMode='numeric' maxLength={4} {...field} />
                  </FormControl>
                  <FormDescription>值越小越靠前</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>启用</FormLabel>
                  <div className='flex h-8 items-center gap-2'>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <span className='text-sm text-muted-foreground'>
                      {field.value ? 'C 端可见' : 'C 端隐藏'}
                    </span>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </form>
      </Form>

      <DialogFooter>
        <Button
          disabled={mutation.isPending}
          variant='outline'
          onClick={() => onOpenChange(false)}
        >
          取消
        </Button>
        <Button disabled={submitting || mutation.isPending} onClick={submit}>
          {mutation.isPending ? <Loader2 className='animate-spin' /> : null}
          {isEdit ? '保存' : '新增'}
        </Button>
      </DialogFooter>
    </>
  )
}
