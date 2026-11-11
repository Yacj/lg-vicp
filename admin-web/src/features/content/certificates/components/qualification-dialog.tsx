import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import {
  COMPANY_QUALIFICATION_MAX_BYTES,
  type CompanyQualification,
} from '@/types/company'
import { BusinessError, HttpRequestError } from '@/types/error'
import { ExternalLink, FileText, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  createCompanyQualification,
  updateCompanyQualification,
} from '@/api/modules/company'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { companyAttachmentLabel } from '@/lib/company'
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
import { FileUpload, type UploadedFile } from '@/components/upload'

const schema = z.object({
  certificateNo: z.string().trim().max(120, '证书编号不能超过 120 个字符'),
  expireDate: z
    .string()
    .trim()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, '有效期格式应为 YYYY-MM-DD'),
  name: z
    .string()
    .trim()
    .min(1, '请输入资质名称')
    .max(160, '资质名称不能超过 160 个字符'),
  sortOrder: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, '排序值需为 0–9999 的整数'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { certificateNo: '', expireDate: '', name: '', sortOrder: '0' }
}

function toValues(item: CompanyQualification): Values {
  return {
    certificateNo: item.certificateNo ?? '',
    expireDate: item.expireDate ?? '',
    name: item.name,
    sortOrder: String(item.sortOrder),
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface QualificationDialogProps {
  item: CompanyQualification | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void | Promise<void>
}

/**
 * 资质新增 / 编辑弹窗。
 *
 * 附件必填：新增时上传后取 fileId；编辑时不重新上传就沿用原文件，
 * 后端只保存 fileId，不会复制对象存储字段。
 * 表单体在每次打开或切换条目时重新挂载，上传队列与输入值都从初始态开始。
 */
export function QualificationDialog({
  item,
  open,
  onOpenChange,
  onSaved,
}: QualificationDialogProps) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='sm:max-w-lg'>
        {present ? (
          <QualificationDialogBody
            item={item}
            key={item?.id ?? 'new'}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function QualificationDialogBody({
  item,
  onOpenChange,
  onSaved,
}: Omit<QualificationDialogProps, 'open'>) {
  const isEdit = Boolean(item)
  const [files, setFiles] = useState<UploadedFile[]>([])

  const form = useForm<Values>({
    defaultValues: item ? toValues(item) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const uploading = files.some(
    (file) => file.phase !== 'success' && file.phase !== 'failed'
  )

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const fileId = files[0]?.fileId ?? item?.fileId ?? ''
      if (!fileId) {
        throw new Error('请上传资质附件')
      }
      const input = {
        certificateNo: values.certificateNo.trim() || null,
        expireDate: values.expireDate.trim() || null,
        fileId,
        name: values.name.trim(),
        sortOrder: Number(values.sortOrder),
      }
      return item
        ? updateCompanyQualification(item.id, input)
        : createCompanyQualification(input)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success(isEdit ? '资质已保存' : '资质已添加')
      onOpenChange(false)
      await onSaved()
    },
  })

  const submit = form.handleSubmit((values) => {
    if (!files[0]?.fileId && !item?.fileId) {
      toast.error('请上传资质附件')
      return
    }
    if (uploading) {
      toast.warning('附件正在上传，请稍候')
      return
    }
    mutation.mutate(values)
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEdit ? '编辑资质' : '新增资质'}</DialogTitle>
        <DialogDescription>
          附件支持 PDF、PNG、JPG、SVG，单个不超过
          20MB；证书编号与有效期仅用于人工核对。
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form className='grid gap-4' onSubmit={submit}>
          <FormField
            control={form.control}
            name='name'
            render={({ field }) => (
              <FormItem>
                <FormLabel>资质名称</FormLabel>
                <FormControl>
                  <Input
                    maxLength={160}
                    placeholder='如：建筑装修装饰工程专业承包一级'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className='grid gap-1.5'>
            <FormLabel>资质附件</FormLabel>
            {isEdit && item?.fileId && files.length === 0 ? (
              <div className='flex items-center justify-between gap-3 rounded-md border border-input bg-fill px-3 py-2'>
                <div className='flex min-w-0 items-center gap-2'>
                  <FileText className='size-4 shrink-0 text-muted-foreground' />
                  <div className='min-w-0'>
                    <p className='truncate text-sm text-foreground'>
                      {item.name}（{companyAttachmentLabel(item.mimeType)}）
                    </p>
                    <p className='text-xs text-muted-foreground'>
                      当前附件，重新上传将替换
                    </p>
                  </div>
                </div>
                {item.previewUrl ? (
                  <Button
                    size='sm'
                    type='button'
                    variant='outline'
                    onClick={() =>
                      window.open(
                        item.previewUrl ?? '',
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                  >
                    <ExternalLink />
                    预览
                  </Button>
                ) : null}
              </div>
            ) : null}
            <FileUpload
              accept={[
                'application/pdf',
                'image/png',
                'image/jpeg',
                'image/svg+xml',
              ]}
              labels={{ select: isEdit ? '替换附件' : '上传附件' }}
              maxFiles={1}
              maxSize={COMPANY_QUALIFICATION_MAX_BYTES}
              multiple={false}
              pollStatus={false}
              title='资质附件'
              value={files}
              variant='button'
              onChange={setFiles}
              onError={(file) => toast.error(file.error ?? '附件上传失败')}
            />
            <FormDescription>
              上传完成后 fileId 会随表单一并提交，未上传成功前无法保存。
            </FormDescription>
          </div>

          <div className='grid gap-4 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='certificateNo'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>证书编号</FormLabel>
                  <FormControl>
                    <Input maxLength={120} placeholder='选填' {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='expireDate'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>有效期</FormLabel>
                  <FormControl>
                    <Input type='date' {...field} />
                  </FormControl>
                  <FormDescription>留空表示长期有效</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name='sortOrder'
            render={({ field }) => (
              <FormItem className='sm:max-w-40'>
                <FormLabel>排序</FormLabel>
                <FormControl>
                  <Input
                    inputMode='numeric'
                    maxLength={4}
                    placeholder='0'
                    {...field}
                  />
                </FormControl>
                <FormDescription>值越小越靠前</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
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
        <Button disabled={mutation.isPending || uploading} onClick={submit}>
          {mutation.isPending ? <Loader2 className='animate-spin' /> : null}
          {isEdit ? '保存' : '添加'}
        </Button>
      </DialogFooter>
    </>
  )
}
