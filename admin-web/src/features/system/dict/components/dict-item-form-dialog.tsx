import { useEffect } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  createDictionaryItem,
  updateDictionaryItem,
} from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDictionaryItem } from '@/types/system-org'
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

function parseMetadataText(value: string): Record<string, unknown> | undefined {
  const normalized = value.trim()
  if (!normalized) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(normalized)
  } catch {
    throw new TypeError('元数据必须是有效的 JSON 对象')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new TypeError('元数据必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

function formatMetadataText(
  metadata: Record<string, unknown> | null
): string {
  return metadata ? JSON.stringify(metadata, null, 2) : ''
}

const schema = z.object({
  enabled: z.boolean(),
  label: z
    .string()
    .trim()
    .min(1, '请输入字典标签')
    .max(120, '标签不超过 120 个字符'),
  metadata: z.string().superRefine((value, ctx) => {
    try {
      parseMetadataText(value)
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : '元数据格式不正确',
      })
    }
  }),
  sortOrder: z.string().trim().regex(/^-?\d+$/, '排序值必须是整数'),
  value: z
    .string()
    .trim()
    .min(1, '请输入字典值')
    .max(120, '字典值不超过 120 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { enabled: true, label: '', metadata: '', sortOrder: '0', value: '' }
}

export interface DictItemFormDialogProps {
  dictionaryId: string
  item: SystemDictionaryItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function DictItemFormDialog({
  dictionaryId,
  item,
  open,
  onOpenChange,
}: DictItemFormDialogProps) {
  const isEdit = Boolean(item)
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
      item
        ? {
            enabled: item.enabled,
            label: item.label,
            metadata: formatMetadataText(item.metadata),
            sortOrder: String(item.sortOrder),
            value: item.value,
          }
        : emptyValues()
    )
  }, [form, item, open])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const metadata = parseMetadataText(values.metadata)
      const base = {
        enabled: values.enabled,
        label: values.label,
        sortOrder: Number(values.sortOrder),
        value: values.value,
      }
      if (item) {
        // 清空元数据时提交空对象，让后端把已有值清掉
        return updateDictionaryItem(dictionaryId, item.id, {
          ...base,
          metadata: metadata ?? {},
        })
      }
      return createDictionaryItem(dictionaryId, {
        ...base,
        ...(metadata ? { metadata } : {}),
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
      await queryClient.invalidateQueries({
        queryKey: ['system-dictionary-items', dictionaryId],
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
          <DialogTitle>{isEdit ? '编辑字典项' : '新增字典项'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='label'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>字典标签</FormLabel>
                    <FormControl>
                      <Input autoComplete='off' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='value'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>字典值</FormLabel>
                    <FormControl>
                      <Input autoComplete='off' {...field} />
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
              name='metadata'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>元数据</FormLabel>
                  <FormControl>
                    <Textarea
                      className='font-mono text-xs'
                      placeholder='选填，仅支持 JSON 对象，例如 {"color": "green"}'
                      rows={4}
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
                保存
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
