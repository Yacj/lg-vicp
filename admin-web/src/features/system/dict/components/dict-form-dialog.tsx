import { useEffect } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createDictionary, updateDictionary } from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDictionary } from '@/types/system-org'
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
    .min(1, '请输入字典编码')
    .regex(
      /^[a-z][a-z0-9_.-]{1,79}$/,
      '编码应以小写字母开头，仅包含小写字母、数字、点、下划线或连字符'
    ),
  description: z.string().trim().max(1000, '描述不超过 1000 个字符'),
  enabled: z.boolean(),
  name: z
    .string()
    .trim()
    .min(1, '请输入字典名称')
    .max(120, '名称不超过 120 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { code: '', description: '', enabled: true, name: '' }
}

export interface DictFormDialogProps {
  dictionary: SystemDictionary | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function DictFormDialog({
  dictionary,
  open,
  onOpenChange,
}: DictFormDialogProps) {
  const isEdit = Boolean(dictionary)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (open) {
      form.reset(
        dictionary
          ? {
              code: dictionary.code,
              description: dictionary.description ?? '',
              enabled: dictionary.enabled,
              name: dictionary.name,
            }
          : emptyValues()
      )
    }
  }, [dictionary, form, open])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      if (dictionary) {
        return updateDictionary(dictionary.id, {
          description: toNullableText(values.description),
          enabled: values.enabled,
          name: values.name,
        })
      }
      return createDictionary({
        code: values.code,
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
      await queryClient.invalidateQueries({ queryKey: ['system-dictionaries'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑字典' : '新增字典'}</DialogTitle>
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
                    <FormLabel>字典名称</FormLabel>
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
                    <FormLabel>字典编码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        disabled={isEdit}
                        placeholder='system_status'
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
