import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createAiPrompt } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type { AiScene } from '@/types/ai'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  AI_SCENE_META,
  AI_SCENE_OPTIONS,
  AI_SCENE_VALUES,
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
  FormDescription,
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

const schema = z.object({
  changeNote: z.string().trim().max(200, '变更说明不能超过 200 个字符'),
  description: z.string().trim().max(500, '描述不能超过 500 个字符'),
  name: z
    .string()
    .trim()
    .min(1, '请输入提示词名称')
    .max(120, '名称不能超过 120 个字符'),
  scene: z.enum(AI_SCENE_VALUES as [AiScene, ...AiScene[]]),
  systemPrompt: z
    .string()
    .trim()
    .min(10, '系统指令至少需要 10 个字符')
    .max(20000, '系统指令不能超过 20000 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(scene: AiScene): Values {
  return {
    changeNote: '',
    description: '',
    name: '',
    scene,
    systemPrompt: '',
  }
}

export interface PromptCreateDialogProps {
  defaultScene: AiScene
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function PromptCreateDialog({
  defaultScene,
  open,
  onOpenChange,
}: PromptCreateDialogProps) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl'>
        {present ? (
          <PromptCreateBody
            defaultScene={defaultScene}
            key={defaultScene}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function PromptCreateBody({
  defaultScene,
  onOpenChange,
}: {
  defaultScene: AiScene
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyValues(defaultScene),
    resolver: zodResolver(schema),
  })

  const mutation = useMutation({
    mutationFn: (values: Values) =>
      createAiPrompt({
        changeNote: values.changeNote || undefined,
        description: values.description || undefined,
        name: values.name.trim(),
        scene: values.scene,
        systemPrompt: values.systemPrompt.trim(),
      }),
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-prompts'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>新建提示词草稿</DialogTitle>
        <DialogDescription>
          新建后以草稿形式保存，只有发布后才会被对应场景使用。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-prompt-create-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>名称</FormLabel>
                    <FormControl>
                      <Input
                        maxLength={120}
                        placeholder='例如：通用问答基础指令'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='scene'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>场景</FormLabel>
                    <Select
                      items={AI_SCENE_OPTIONS}
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange((value ?? defaultScene) as AiScene)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {AI_SCENE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {AI_SCENE_META[field.value].description}
                    </FormDescription>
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
                    <Input maxLength={500} placeholder='选填' {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='systemPrompt'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>系统指令</FormLabel>
                  <FormControl>
                    <Textarea
                      className='min-h-64 font-mono text-sm leading-6'
                      maxLength={20000}
                      placeholder='输入该场景的系统级指令，至少 10 个字符'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='changeNote'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>变更说明</FormLabel>
                  <FormControl>
                    <Input maxLength={200} placeholder='选填：说明本次调整内容' {...field} />
                  </FormControl>
                  <FormMessage />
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
          创建草稿
        </Button>
      </DialogFooter>
    </>
  )
}
