import { useMutation, useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createAiProvider, updateAiProvider } from '@/api/modules/ai'
import { useExitPresence } from '@/hooks/use-exit-presence'
import type { AiProvider, AiProviderInput } from '@/types/ai'
import { resolveErrorMessage, toOptionalNumber } from '@/features/ai-config/lib/format'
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

function createSchema(isEdit: boolean) {
  return z.object({
    apiKey: isEdit
      ? z.string().trim()
      : z.string().trim().min(1, '请输入 API Key'),
    baseUrl: z
      .string()
      .trim()
      .min(1, '请输入 API 地址')
      .regex(/^https?:\/\/.+/i, '请输入合法的 HTTP(S) 地址'),
    code: z
      .string()
      .trim()
      .max(60, '编码不能超过 60 个字符')
      .refine(
        (value) => !value || /^[a-z][a-z0-9_-]*$/.test(value),
        '编码需以小写字母开头，仅含小写字母、数字、下划线或连字符'
      ),
    description: z.string().trim().max(500, '描述不能超过 500 个字符'),
    enabled: z.boolean(),
    name: z
      .string()
      .trim()
      .min(1, '请输入服务商名称')
      .max(120, '名称不能超过 120 个字符'),
    priority: z.string().trim().refine(
      (value) =>
        !value || (/^\d+$/.test(value) && Number(value) >= 0 && Number(value) <= 9999),
      '优先级应为 0-9999 的整数'
    ),
    timeoutMs: z.string().trim().refine(
      (value) =>
        !value ||
        (/^\d+$/.test(value) &&
          Number(value) >= 1000 &&
          Number(value) <= 300000),
      '响应等待时间应为 1000-300000 毫秒'
    ),
  })
}

type Values = z.infer<ReturnType<typeof createSchema>>

function emptyValues(): Values {
  return {
    apiKey: '',
    baseUrl: '',
    code: '',
    description: '',
    enabled: true,
    name: '',
    priority: '',
    timeoutMs: '',
  }
}

function toValues(provider: AiProvider): Values {
  return {
    apiKey: '',
    baseUrl: provider.baseUrl,
    code: provider.code ?? '',
    description: provider.description ?? '',
    enabled: provider.enabled,
    name: provider.name,
    priority: provider.priority == null ? '' : String(provider.priority),
    timeoutMs: provider.timeoutMs == null ? '' : String(provider.timeoutMs),
  }
}

export interface ProviderFormDialogProps {
  open: boolean
  provider: AiProvider | null
  onOpenChange: (open: boolean) => void
}

export function ProviderFormDialog({
  open,
  provider,
  onOpenChange,
}: ProviderFormDialogProps) {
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
          <ProviderFormBody
            key={provider?.id ?? 'new'}
            provider={provider}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ProviderFormBody({
  provider,
  onOpenChange,
}: {
  provider: AiProvider | null
  onOpenChange: (open: boolean) => void
}) {
  const isEdit = Boolean(provider)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: provider ? toValues(provider) : emptyValues(),
    resolver: zodResolver(createSchema(isEdit)),
  })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const payload: AiProviderInput = {
        baseUrl: values.baseUrl.trim(),
        code: values.code || undefined,
        description: values.description || undefined,
        enabled: values.enabled,
        name: values.name.trim(),
        priority: toOptionalNumber(values.priority),
        timeoutMs: toOptionalNumber(values.timeoutMs),
      }
      // 留空表示保留原密钥，绝不回显明文
      if (values.apiKey) {
        payload.apiKey = values.apiKey
      }
      return provider
        ? updateAiProvider(provider.id, payload)
        : createAiProvider(payload)
    },
    onError: (error) => toast.error(resolveErrorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-providers'] })
    },
  })

  const submit = form.handleSubmit((values) => mutation.mutate(values))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑服务商' : '新增服务商'}</DialogTitle>
        <DialogDescription>
          API Key 仅用于系统发起 AI 请求，保存后不可回显；编辑时留空表示保留原密钥。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='ai-provider-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>服务商名称</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        maxLength={120}
                        placeholder='例如：DeepSeek'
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
                    <FormLabel>服务商编码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        disabled={isEdit}
                        placeholder='deepseek'
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>选填，保存后不可修改</FormDescription>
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
                    <Textarea
                      className='min-h-16'
                      maxLength={500}
                      placeholder='选填：说明服务商用途或接入方'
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
              name='baseUrl'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>API 地址</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete='off'
                      placeholder='https://api.deepseek.com/v1'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='apiKey'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {isEdit ? 'API Key（留空保留原密钥）' : 'API Key'}
                  </FormLabel>
                  <FormControl>
                    <Input
                      autoComplete='new-password'
                      placeholder={isEdit ? '如需更换请输入新的 API Key' : 'sk-...'}
                      type='password'
                      {...field}
                    />
                  </FormControl>
                  {isEdit && provider?.apiKeyMasked ? (
                    <FormDescription>
                      当前已配置：{provider.apiKeyMasked}
                    </FormDescription>
                  ) : null}
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='timeoutMs'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>响应等待时间</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' placeholder='例如 60000' {...field} />
                    </FormControl>
                    <FormDescription>
                      毫秒，1000-300000；留空使用系统默认值
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='priority'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>优先级</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' placeholder='0-9999' {...field} />
                    </FormControl>
                    <FormDescription>数值越小越优先使用</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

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
