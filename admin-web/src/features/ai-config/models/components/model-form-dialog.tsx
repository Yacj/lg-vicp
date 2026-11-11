import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createAiModel, updateAiModel } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type { AiModel, AiModelInput, AiProvider, AiReasoningLevel } from '@/types/ai'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import {
  AI_REASONING_LEVEL_META,
  AI_REASONING_LEVEL_OPTIONS,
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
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
  description: z.string().trim().max(500, '描述不能超过 500 个字符'),
  displayName: z
    .string()
    .trim()
    .min(1, '请输入模型显示名')
    .max(120, '显示名不能超过 120 个字符'),
  enabled: z.boolean(),
  isDefault: z.boolean(),
  modelId: z
    .string()
    .trim()
    .min(1, '请输入模型标识')
    .max(160, '模型标识不能超过 160 个字符'),
  providerId: z.string().trim().min(1, '请选择服务商'),
  reasoningLevel: z.enum(['LOW', 'HIGH', 'MAX']),
  supportsVision: z.boolean(),
})

type Values = z.infer<typeof schema>

function emptyValues(providerId: string): Values {
  return {
    description: '',
    displayName: '',
    enabled: false,
    isDefault: false,
    modelId: '',
    providerId,
    reasoningLevel: 'HIGH',
    supportsVision: false,
  }
}

function toValues(model: AiModel): Values {
  return {
    description: model.description ?? '',
    displayName: model.displayName || model.name || '',
    enabled: model.enabled,
    isDefault: model.isDefault,
    modelId: model.modelId,
    providerId: model.providerId,
    reasoningLevel:
      model.reasoningLevel === 'LOW' || model.reasoningLevel === 'MAX'
        ? model.reasoningLevel
        : 'HIGH',
    supportsVision: model.supportsVision,
  }
}

export interface ModelFormDialogProps {
  model: AiModel | null
  open: boolean
  providers: readonly AiProvider[]
  onOpenChange: (open: boolean) => void
}

export function ModelFormDialog({
  model,
  open,
  providers,
  onOpenChange,
}: ModelFormDialogProps) {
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
          <ModelFormBody
            key={model?.id ?? 'new'}
            model={model}
            providers={providers}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ModelFormBody({
  model,
  providers,
  onOpenChange,
}: {
  model: AiModel | null
  providers: readonly AiProvider[]
  onOpenChange: (open: boolean) => void
}) {
  const isEdit = Boolean(model)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: model ? toValues(model) : emptyValues(providers[0]?.id ?? ''),
    resolver: zodResolver(schema),
  })

  const providerId = useWatch({ control: form.control, name: 'providerId' })
  const selectedProvider = providers.find((item) => item.id === providerId)
  const isDefault = useWatch({ control: form.control, name: 'isDefault' })
  const enabled = useWatch({ control: form.control, name: 'enabled' })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload: AiModelInput = {
        description: values.description || undefined,
        displayName: values.displayName.trim(),
        enabled: values.enabled,
        isDefault: values.isDefault,
        modelId: values.modelId.trim(),
        providerId: values.providerId,
        reasoningLevel: values.reasoningLevel,
        supportsVision: values.supportsVision,
      }
      return model
        ? updateAiModel(model.id, payload)
        : createAiModel(payload)
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-models'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑模型' : '新增模型'}</DialogTitle>
        <DialogDescription>
          模型身份（服务商 / 模型标识 / 视觉 / 推理强度）变更后需要重新做准入检测。
          回答风格请前往「业务提示词」维护。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-model-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='displayName'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>显示名</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        maxLength={120}
                        placeholder='例如：DeepSeek Chat'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='providerId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>服务商</FormLabel>
                    <Select
                      items={providers.map((item) => ({
                        label: item.name,
                        value: item.id,
                      }))}
                      value={field.value || null}
                      onValueChange={(value) => field.onChange(value ?? '')}
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue placeholder='请选择服务商' />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {providers.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name='modelId'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>模型标识</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete='off'
                      maxLength={160}
                      placeholder='例如：deepseek-chat'
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {selectedProvider
                      ? `接口地址：${selectedProvider.baseUrl}`
                      : '选择服务商后显示接口地址'}
                  </FormDescription>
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
                    <Textarea
                      className='min-h-16'
                      maxLength={500}
                      placeholder='选填：说明模型定位或适用场景'
                      rows={2}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='reasoningLevel'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>推理强度</FormLabel>
                  <FormControl>
                    <RadioGroup
                      className='gap-2'
                      value={field.value}
                      onValueChange={(value) =>
                        field.onChange(value as AiReasoningLevel)
                      }
                    >
                      {AI_REASONING_LEVEL_OPTIONS.map((option) => (
                        <label
                          className='flex cursor-pointer items-start gap-2 rounded-md border border-input px-3 py-2'
                          key={option.value}
                        >
                          <RadioGroupItem className='mt-0.5' value={option.value} />
                          <span className='min-w-0'>
                            <span className='block text-sm text-foreground'>
                              {option.label}
                            </span>
                            <span className='block text-xs text-muted-foreground'>
                              {AI_REASONING_LEVEL_META[option.value].hint}
                            </span>
                          </span>
                        </label>
                      ))}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='supportsVision'
              render={({ field }) => (
                <FormItem className='flex items-center justify-between rounded-md border border-input px-3 py-2'>
                  <div className='min-w-0'>
                    <FormLabel className='m-0'>支持图片输入</FormLabel>
                    <FormDescription>开启后允许该模型接收图片附件</FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <div className='grid gap-2 rounded-md border border-input px-3 py-2'>
              <FormField
                control={form.control}
                name='enabled'
                render={({ field }) => (
                  <FormItem className='flex items-center justify-between'>
                    <div className='min-w-0'>
                      <FormLabel className='m-0'>启用</FormLabel>
                      <FormDescription>
                        未启用的模型不会参与场景调度
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={(checked) => {
                          field.onChange(checked)
                          if (!checked) {
                            form.setValue('isDefault', false)
                          }
                        }}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='isDefault'
                render={({ field }) => (
                  <FormItem className='flex items-center justify-between border-t border-split pt-2'>
                    <div className='min-w-0'>
                      <FormLabel className='m-0'>设为默认模型</FormLabel>
                      <FormDescription>
                        {enabled
                          ? '默认模型用于未单独绑定的场景'
                          : '请先启用该模型再设为默认'}
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        disabled={!enabled}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
              {isDefault && !enabled ? (
                <p className='text-xs text-warning'>默认模型必须处于启用状态</p>
              ) : null}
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
