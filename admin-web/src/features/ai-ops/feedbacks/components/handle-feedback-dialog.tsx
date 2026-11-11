import { z } from 'zod'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AiFeedbackItem } from '@/types/ai'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { handleAiFeedback } from '@/api/modules/ai'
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
import { Textarea } from '@/components/ui/textarea'

const NOTE_MAX_LENGTH = 1000

const schema = z.object({
  handlingNote: z
    .string()
    .trim()
    .max(NOTE_MAX_LENGTH, `处理备注不超过 ${NOTE_MAX_LENGTH} 个字符`),
})

type Values = z.infer<typeof schema>

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface HandleFeedbackDialogProps {
  feedback: AiFeedbackItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * 标记反馈已处理。
 * 弹窗由调用方以 `key` 重新挂载，因此无需在 effect 里同步表单初值。
 */
export function HandleFeedbackDialog({
  feedback,
  open,
  onOpenChange,
}: HandleFeedbackDialogProps) {
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: { handlingNote: '' },
    resolver: zodResolver(schema),
  })

  const handlingNote = useWatch({ control: form.control, name: 'handlingNote' })

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      if (!feedback) {
        throw new Error('缺少反馈记录')
      }
      const note = values.handlingNote.trim()
      return handleAiFeedback(feedback.feedback.id, {
        ...(feedback.feedback.reasonCode
          ? { reasonCode: feedback.feedback.reasonCode }
          : {}),
        ...(note ? { handlingNote: note } : {}),
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['ai-ops-feedbacks'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>处理反馈</DialogTitle>
          <DialogDescription>
            记录处理结论或后续动作；提交后该反馈标记为已处理。
          </DialogDescription>
        </DialogHeader>

        {feedback ? (
          <div className='rounded-md border border-split bg-fill/40 px-3 py-2 text-sm leading-6 text-foreground'>
            <p className='line-clamp-3 break-words'>
              {feedback.feedback.content || '（用户未填写文字反馈）'}
            </p>
            <p className='mt-1 text-xs leading-5 text-muted-foreground'>
              用户 {feedback.user.displayName}
              {feedback.user.phone ? ` · ${feedback.user.phone}` : ''}
            </p>
          </div>
        ) : null}

        <Form {...form}>
          <form
            className='grid gap-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <FormField
              control={form.control}
              name='handlingNote'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>处理备注</FormLabel>
                  <FormControl>
                    <Textarea
                      maxLength={NOTE_MAX_LENGTH}
                      placeholder='例如：已核对模型输出，确认属于业务规则问题，转交产品跟进'
                      rows={4}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {(handlingNote ?? '').length}/{NOTE_MAX_LENGTH} 字符，选填
                  </FormDescription>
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
                确认处理
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
