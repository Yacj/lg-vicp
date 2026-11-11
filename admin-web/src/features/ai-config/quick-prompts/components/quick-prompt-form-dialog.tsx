import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createAiQuickPrompt, updateAiQuickPrompt } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type {
  AiQuickPrompt,
  AiQuickPromptActionType,
  AiQuickPromptIcon,
  AiQuickPromptInput,
  AiQuickPromptPosition,
} from '@/types/ai'
import { resolveErrorMessage, toOptionalNumber } from '@/features/ai-config/lib/format'
import {
  AI_QUICK_PROMPT_ACTION_OPTIONS,
  AI_QUICK_PROMPT_ICON_OPTIONS,
  AI_QUICK_PROMPT_POSITION_OPTIONS,
  aiQuickPromptIconMark,
} from '@/features/ai-config/lib/labels'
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
  actionType: z.enum(['AUTO', 'KNOWLEDGE', 'PROJECT', 'THERMAL', 'REPORT']),
  content: z
    .string()
    .trim()
    .min(1, '请输入提问内容')
    .max(2000, '提问内容不能超过 2000 个字符'),
  description: z.string().trim().max(200, '描述不能超过 200 个字符'),
  enabled: z.boolean(),
  icon: z.enum(['book', 'project', 'material', 'standard', 'calc', 'compare', 'chat']),
  position: z.enum(['AI_HOME', 'PROJECT_AI']),
  sortOrder: z
    .string()
    .trim()
    .refine((value) => !value || /^-?\d+$/.test(value), '排序应为整数'),
  title: z
    .string()
    .trim()
    .min(1, '请输入标题')
    .max(80, '标题不能超过 80 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return {
    actionType: 'AUTO',
    content: '',
    description: '',
    enabled: true,
    icon: 'chat',
    position: 'AI_HOME',
    sortOrder: '0',
    title: '',
  }
}

function toValues(item: AiQuickPrompt): Values {
  return {
    actionType: item.actionType,
    content: item.content,
    description: item.description ?? '',
    enabled: item.enabled,
    icon: item.icon,
    position: item.position,
    sortOrder: String(item.sortOrder),
    title: item.title,
  }
}

export interface QuickPromptFormDialogProps {
  item: AiQuickPrompt | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function QuickPromptFormDialog({
  item,
  open,
  onOpenChange,
}: QuickPromptFormDialogProps) {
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
          <QuickPromptFormBody
            item={item}
            key={item?.id ?? 'new'}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function QuickPromptFormBody({
  item,
  onOpenChange,
}: {
  item: AiQuickPrompt | null
  onOpenChange: (open: boolean) => void
}) {
  const isEdit = Boolean(item)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: item ? toValues(item) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const previewTitle = useWatch({ control: form.control, name: 'title' })
  const previewContent = useWatch({ control: form.control, name: 'content' })
  const previewIcon = useWatch({ control: form.control, name: 'icon' })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload: AiQuickPromptInput = {
        actionType: values.actionType,
        content: values.content.trim(),
        description: values.description.trim() || null,
        enabled: values.enabled,
        icon: values.icon,
        position: values.position,
        sortOrder: toOptionalNumber(values.sortOrder),
        title: values.title.trim(),
      }
      return item
        ? updateAiQuickPrompt(item.id, payload)
        : createAiQuickPrompt(payload)
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-quick-prompts'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑快捷提问' : '新增快捷提问'}</DialogTitle>
        <DialogDescription>
          用户点击后会把「提问内容」原样发送，因此请写成用户会说的自然问题，而不是系统指令。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-quick-prompt-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <FormField
              control={form.control}
              name='title'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>标题</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={80}
                      placeholder='例如：查询图集'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='content'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>提问内容</FormLabel>
                  <FormControl>
                    <Textarea
                      className='min-h-24'
                      maxLength={2000}
                      placeholder='例如：帮我查一下和当前问题相关的图集做法，并告诉我出处。'
                      rows={4}
                      {...field}
                    />
                  </FormControl>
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
                    <Input maxLength={200} placeholder='选填' {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className='grid gap-4 sm:grid-cols-3'>
              <FormField
                control={form.control}
                name='position'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>展示位置</FormLabel>
                    <Select
                      items={AI_QUICK_PROMPT_POSITION_OPTIONS}
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange((value ?? 'AI_HOME') as AiQuickPromptPosition)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {AI_QUICK_PROMPT_POSITION_OPTIONS.map((option) => (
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
                name='icon'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>图标</FormLabel>
                    <Select
                      items={AI_QUICK_PROMPT_ICON_OPTIONS}
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange((value ?? 'chat') as AiQuickPromptIcon)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {AI_QUICK_PROMPT_ICON_OPTIONS.map((option) => (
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
                name='actionType'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>动作类型</FormLabel>
                    <Select
                      items={AI_QUICK_PROMPT_ACTION_OPTIONS}
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange((value ?? 'AUTO') as AiQuickPromptActionType)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {AI_QUICK_PROMPT_ACTION_OPTIONS.map((option) => (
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
            </div>

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='sortOrder'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>排序</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' placeholder='数值越小越靠前' {...field} />
                    </FormControl>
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

            <div className='grid gap-2 rounded-md border border-input bg-fill px-3 py-2'>
              <span className='text-xs text-muted-foreground'>C 端预览</span>
              <div className='flex items-start gap-2'>
                <span className='flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-xs font-semibold text-primary'>
                  {aiQuickPromptIconMark(previewIcon)}
                </span>
                <div className='min-w-0'>
                  <p className='truncate text-sm font-medium text-foreground'>
                    {previewTitle.trim() || '标题'}
                  </p>
                  <p className='line-clamp-2 text-xs text-muted-foreground'>
                    {previewContent.trim() || '提问内容会显示在标题下方'}
                  </p>
                </div>
              </div>
            </div>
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
