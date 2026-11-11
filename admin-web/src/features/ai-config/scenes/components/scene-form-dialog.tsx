import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { upsertAiSceneBinding } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type {
  AiModel,
  AiPromptTemplate,
  AiSceneBinding,
  AiSceneBindingInput,
} from '@/types/ai'
import { resolveErrorMessage, toOptionalNumber } from '@/features/ai-config/lib/format'
import {
  aiSceneDescription,
  aiSceneLabel,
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const NONE = '__none__'

const schema = z.object({
  allowFileUpload: z.boolean(),
  allowKnowledgeSearch: z.boolean(),
  allowReasoning: z.boolean(),
  allowTools: z.boolean(),
  description: z.string().trim().max(500, '说明不能超过 500 个字符'),
  enabled: z.boolean(),
  fallbackModelId: z.string(),
  maxOutputTokens: z.string().trim().refine(
    (value) => !value || (/^\d+$/.test(value) && Number(value) > 0),
    '单次回答长度应为大于 0 的整数'
  ),
  name: z.string().trim().max(120, '名称不能超过 120 个字符'),
  primaryModelId: z.string().trim().min(1, '请选择主模型'),
  promptTemplateId: z.string(),
  reasoningModelId: z.string(),
  requireProject: z.boolean(),
  sort: z
    .string()
    .trim()
    .refine((value) => !value || /^-?\d+$/.test(value), '排序应为整数'),
  temperature: z.string().trim().refine(
    (value) => !value || (Number(value) >= 0 && Number(value) <= 2),
    '回答风格取值应在 0 到 2 之间'
  ),
})

type Values = z.infer<typeof schema>

function toValues(binding: AiSceneBinding): Values {
  return {
    allowFileUpload: binding.allowFileUpload,
    allowKnowledgeSearch: binding.allowKnowledgeSearch,
    allowReasoning: binding.allowReasoning,
    allowTools: binding.allowTools,
    description: binding.description ?? '',
    enabled: binding.enabled,
    fallbackModelId: binding.fallbackModelId ?? '',
    maxOutputTokens:
      binding.maxOutputTokens == null ? '' : String(binding.maxOutputTokens),
    name: binding.name,
    primaryModelId: binding.primaryModelId ?? binding.defaultModelId ?? '',
    promptTemplateId: binding.promptTemplateId ?? binding.promptId ?? '',
    reasoningModelId: binding.reasoningModelId ?? '',
    requireProject: binding.requireProject,
    sort: binding.sort == null ? '' : String(binding.sort),
    temperature: binding.temperature == null ? '' : String(binding.temperature),
  }
}

export interface SceneFormDialogProps {
  binding: AiSceneBinding | null
  models: readonly AiModel[]
  open: boolean
  prompts: readonly AiPromptTemplate[]
  onOpenChange: (open: boolean) => void
}

export function SceneFormDialog({
  binding,
  models,
  open,
  prompts,
  onOpenChange,
}: SceneFormDialogProps) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl'>
        {present && binding ? (
          <SceneFormBody
            key={binding.id}
            binding={binding}
            models={models}
            prompts={prompts}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function SceneFormBody({
  binding,
  models,
  prompts,
  onOpenChange,
}: {
  binding: AiSceneBinding
  models: readonly AiModel[]
  prompts: readonly AiPromptTemplate[]
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: toValues(binding),
    resolver: zodResolver(schema),
  })

  const modelItems = [
    { label: '不指定', value: NONE },
    ...models.map((item) => ({
      label: `${item.displayName}${item.enabled ? '' : '（停用）'}`,
      value: item.id,
    })),
  ]
  const promptItems = [
    { label: '不绑定', value: NONE },
    ...prompts.map((item) => ({
      label: `${item.name}${item.version ? ` · v${item.version}` : ''}`,
      value: item.id,
    })),
  ]

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload: AiSceneBindingInput = {
        allowFileUpload: values.allowFileUpload,
        allowKnowledgeSearch: values.allowKnowledgeSearch,
        allowReasoning: values.allowReasoning,
        allowTools: values.allowTools,
        description: values.description.trim() || undefined,
        enabled: values.enabled,
        fallbackModelId: values.fallbackModelId || null,
        maxOutputTokens: toOptionalNumber(values.maxOutputTokens) ?? null,
        name: values.name.trim() || undefined,
        primaryModelId: values.primaryModelId,
        promptTemplateId: values.promptTemplateId || null,
        reasoningModelId: values.reasoningModelId || null,
        requireProject: values.requireProject,
        scene: binding.scene,
        sort: toOptionalNumber(values.sort),
        temperature: toOptionalNumber(values.temperature) ?? null,
      }
      return upsertAiSceneBinding(payload)
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-scene-bindings'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>配置「{aiSceneLabel(binding.scene)}」</DialogTitle>
        <DialogDescription>{aiSceneDescription(binding.scene)}</DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-scene-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>场景名称</FormLabel>
                    <FormControl>
                      <Input maxLength={120} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='enabled'
                render={({ field }) => (
                  <FormItem className='flex h-full items-center justify-between rounded-md border border-input px-3 py-2'>
                    <FormLabel className='m-0'>启用该场景</FormLabel>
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
              name='description'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>说明</FormLabel>
                  <FormControl>
                    <Textarea
                      className='min-h-16'
                      maxLength={500}
                      placeholder='选填：说明该能力的用途'
                      rows={2}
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
                name='primaryModelId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>主模型</FormLabel>
                    <Select
                      items={modelItems}
                      value={field.value || null}
                      onValueChange={(value) => field.onChange(value ?? '')}
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue placeholder='选择主模型' />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {modelItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>该场景默认使用的模型</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='reasoningModelId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>推理模型</FormLabel>
                    <Select
                      items={modelItems}
                      value={field.value || NONE}
                      onValueChange={(value) =>
                        field.onChange(value === NONE ? '' : (value ?? ''))
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {modelItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>深度思考时使用，留空回退主模型</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='fallbackModelId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>兜底模型</FormLabel>
                    <Select
                      items={modelItems}
                      value={field.value || NONE}
                      onValueChange={(value) =>
                        field.onChange(value === NONE ? '' : (value ?? ''))
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {modelItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>主模型不可用时切换</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='promptTemplateId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>提示词模板</FormLabel>
                    <Select
                      items={promptItems}
                      value={field.value || NONE}
                      onValueChange={(value) =>
                        field.onChange(value === NONE ? '' : (value ?? ''))
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {promptItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormDescription>建议绑定已发布的同场景模板</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className='grid gap-2 rounded-md border border-input p-3'>
              <p className='text-sm font-medium text-foreground'>能力开关</p>
              {(
                [
                  { name: 'allowReasoning', label: '允许深度思考' },
                  { name: 'requireProject', label: '必须关联项目才能提问' },
                  { name: 'allowFileUpload', label: '允许上传文件' },
                  { name: 'allowKnowledgeSearch', label: '允许知识库检索' },
                  { name: 'allowTools', label: '允许工具调用' },
                ] as const
              ).map((item) => (
                <FormField
                  control={form.control}
                  key={item.name}
                  name={item.name}
                  render={({ field }) => (
                    <FormItem className='flex items-center justify-between'>
                      <FormLabel className='m-0 font-normal'>{item.label}</FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              ))}
            </div>

            <div className='grid gap-4 sm:grid-cols-3'>
              <FormField
                control={form.control}
                name='temperature'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>temperature</FormLabel>
                    <FormControl>
                      <Input inputMode='decimal' placeholder='0-2，留空用默认' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='maxOutputTokens'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>单次回答长度</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' placeholder='例如 8192' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='sort'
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
