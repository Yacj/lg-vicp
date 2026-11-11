import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createAiContentFilter, updateAiContentFilter } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type { AiContentFilter, AiContentFilterInput } from '@/types/ai'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  AI_SCENE_META,
  AI_SCENE_OPTIONS,
} from '@/features/ai-config/lib/labels'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const schema = z
  .object({
    enabled: z.boolean(),
    hitMessage: z.string().trim().max(200, '命中提示不能超过 200 个字符'),
    keyword: z
      .string()
      .trim()
      .min(1, '请输入关键词')
      .max(100, '关键词不能超过 100 个字符'),
    matchType: z.enum(['CONTAINS', 'REGEX']),
    sceneCodes: z.array(z.string()),
  })
  .superRefine((values, ctx) => {
    if (values.matchType !== 'REGEX') {
      return
    }
    try {
      // 仅校验表达式合法性，不做实际匹配
      RegExp(values.keyword, 'iu')
    } catch {
      ctx.addIssue({
        code: 'custom',
        message: '正则表达式格式不正确',
        path: ['keyword'],
      })
    }
  })

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return {
    enabled: true,
    hitMessage: '',
    keyword: '',
    matchType: 'CONTAINS',
    sceneCodes: [],
  }
}

function toValues(item: AiContentFilter): Values {
  return {
    enabled: item.enabled,
    hitMessage: item.hitMessage ?? '',
    keyword: item.keyword,
    matchType: item.matchType,
    sceneCodes: item.sceneCodes ?? [],
  }
}

export interface ContentFilterFormDialogProps {
  item: AiContentFilter | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ContentFilterFormDialog({
  item,
  open,
  onOpenChange,
}: ContentFilterFormDialogProps) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-xl'>
        {present ? (
          <ContentFilterFormBody
            item={item}
            key={item?.id ?? 'new'}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ContentFilterFormBody({
  item,
  onOpenChange,
}: {
  item: AiContentFilter | null
  onOpenChange: (open: boolean) => void
}) {
  const isEdit = Boolean(item)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: item ? toValues(item) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const matchType = useWatch({ control: form.control, name: 'matchType' })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload: AiContentFilterInput = {
        enabled: values.enabled,
        hitMessage: values.hitMessage.trim() || undefined,
        keyword: values.keyword.trim(),
        matchType: values.matchType,
        sceneCodes: values.sceneCodes,
      }
      return item
        ? updateAiContentFilter(item.id, payload)
        : createAiContentFilter(payload)
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-content-filters'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑围栏词条' : '新增围栏词条'}</DialogTitle>
        <DialogDescription>
          命中后用户消息会被拦截，不发送给模型并记录审计。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-content-filter-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <FormField
              control={form.control}
              name='keyword'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>关键词</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={100}
                      placeholder={
                        matchType === 'REGEX'
                          ? '填写正则表达式，例如 \\d{11}'
                          : '需要拦截的敏感词'
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='matchType'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>匹配方式</FormLabel>
                  <FormControl>
                    <RadioGroup
                      className='flex flex-wrap items-center gap-x-6 gap-y-2 pt-1.5'
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <label className='flex cursor-pointer items-center gap-2 text-sm text-foreground'>
                        <RadioGroupItem value='CONTAINS' />
                        包含匹配
                      </label>
                      <label className='flex cursor-pointer items-center gap-2 text-sm text-foreground'>
                        <RadioGroupItem value='REGEX' />
                        正则匹配
                      </label>
                    </RadioGroup>
                  </FormControl>
                  <FormDescription>
                    包含匹配：消息包含关键词即命中；正则匹配：消息满足表达式即命中
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='sceneCodes'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>生效场景</FormLabel>
                  <FormDescription>
                    留空表示所有场景生效；多选后仅所选场景命中该词条
                  </FormDescription>
                  <div className='grid gap-2 sm:grid-cols-2'>
                    {AI_SCENE_OPTIONS.map((option) => {
                      const checked = field.value.includes(option.value)
                      return (
                        <label
                          className='flex cursor-pointer items-center gap-2 text-sm text-foreground'
                          key={option.value}
                          title={AI_SCENE_META[option.value].description}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) =>
                              field.onChange(
                                next
                                  ? [...field.value, option.value]
                                  : field.value.filter(
                                      (value) => value !== option.value
                                    )
                              )
                            }
                          />
                          {option.label}
                        </label>
                      )
                    })}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='hitMessage'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>命中提示</FormLabel>
                  <FormControl>
                    <Textarea
                      className='min-h-16'
                      maxLength={200}
                      placeholder='选填：例如「内容包含敏感词，请调整后重试」'
                      rows={2}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>留空使用系统默认提示</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <FormItem className='flex items-center justify-between rounded-md border border-input px-3 py-2'>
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
        </form>
      </Form>

      <DialogFooter className='border-t border-split px-5 py-3'>
        <Button
          disabled={mutation.isPending}
          variant='outline'
          onClick={() => onOpenChange(false)}
        >
          取消
        </Button>
        <Button disabled={mutation.isPending} onClick={submit}>
          {mutation.isPending ? <Loader2 className='animate-spin' /> : null}
          保存
        </Button>
      </DialogFooter>
    </>
  )
}
