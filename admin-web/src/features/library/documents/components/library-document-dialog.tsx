import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  PUBLIC_LIBRARY_COVER_MAX_BYTES,
  PUBLIC_LIBRARY_FILE_MAX_BYTES,
  publicLibraryFileKindLabel,
  type PublicLibraryCategory,
  type PublicLibraryDocument,
} from '@/types/public-library'
import { FileText, ImageIcon, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  createLibraryDocument,
  publishLibraryDocument,
  unpublishLibraryDocument,
  updateLibraryDocument,
} from '@/api/modules/public-library'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { formatLibraryFileSize } from '@/lib/public-library'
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
import { Textarea } from '@/components/ui/textarea'
import { FileUpload, type UploadedFile } from '@/components/upload'

const schema = z.object({
  categoryId: z.string(),
  publishNow: z.boolean(),
  region: z.string().trim().max(80, '地区不能超过 80 个字符'),
  sortOrder: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, '排序值需为 0–9999 的整数'),
  summary: z.string().trim().max(2000, '简介不能超过 2000 个字符'),
  title: z
    .string()
    .trim()
    .min(1, '请输入资料标题')
    .max(255, '标题不能超过 255 个字符'),
  year: z
    .string()
    .trim()
    .regex(/^(\d{4})?$/, '年份需为 4 位数字')
    .refine(
      (value) => !value || (Number(value) >= 1900 && Number(value) <= 2100),
      '年份需在 1900–2100 之间'
    ),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return {
    categoryId: '',
    publishNow: false,
    region: '',
    sortOrder: '0',
    summary: '',
    title: '',
    year: '',
  }
}

function toValues(document: PublicLibraryDocument): Values {
  return {
    categoryId: document.categoryId ?? '',
    publishNow: document.status === 'PUBLISHED',
    region: document.region ?? '',
    sortOrder: String(document.sortOrder),
    summary: document.summary ?? '',
    title: document.title,
    year: document.year ? String(document.year) : '',
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export interface LibraryDocumentDialogProps {
  document: PublicLibraryDocument | null
  categories: readonly PublicLibraryCategory[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void | Promise<void>
}

/**
 * 文库资料新增 / 编辑弹窗。
 *
 * 文件与封面通过文件中心直传，保存时只提交 fileId / coverFileId；
 * 编辑已存在资料时允许不重新上传文件，旧文件保留以便追溯。
 */
export function LibraryDocumentDialog({
  categories,
  document,
  open,
  onOpenChange,
  onSaved,
}: LibraryDocumentDialogProps) {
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
          <LibraryDocumentDialogBody
            categories={categories}
            document={document}
            key={document?.id ?? 'new'}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function LibraryDocumentDialogBody({
  categories,
  document,
  onOpenChange,
  onSaved,
}: Omit<LibraryDocumentDialogProps, 'open'>) {
  const isEdit = Boolean(document)
  const [docFiles, setDocFiles] = useState<UploadedFile[]>([])
  const [coverFiles, setCoverFiles] = useState<UploadedFile[]>([])
  const [coverCleared, setCoverCleared] = useState(false)

  const form = useForm<Values>({
    defaultValues: document ? toValues(document) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const uploading = [...docFiles, ...coverFiles].some(
    (file) => file.phase !== 'success' && file.phase !== 'failed'
  )

  const mutation = useMutation({
    mutationFn: async (values: Values) => {
      const fileId = docFiles[0]?.fileId ?? document?.fileId
      if (!fileId) {
        throw new Error('请上传 PDF 或 DOCX 资料文件')
      }
      const coverFileId = coverCleared
        ? null
        : (coverFiles[0]?.fileId ?? document?.coverFileId ?? null)
      const payload = {
        categoryId: values.categoryId || null,
        coverFileId,
        fileId,
        region: values.region.trim() || null,
        sortOrder: Number(values.sortOrder),
        summary: values.summary.trim() || null,
        title: values.title.trim(),
        year: values.year ? Number(values.year) : null,
      }
      if (!document) {
        return createLibraryDocument({ ...payload, publishNow: values.publishNow })
      }
      const wasPublished = document.status === 'PUBLISHED'
      await updateLibraryDocument(document.id, payload)
      // 上架状态是独立接口，保存时按「保存方式」同步一次，避免编辑时无法切换
      if (values.publishNow !== wasPublished) {
        await (values.publishNow
          ? publishLibraryDocument(document.id)
          : unpublishLibraryDocument(document.id))
      }
      return null
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      const published = form.getValues('publishNow')
      toast.success(
        !isEdit
          ? published
            ? '资料已创建并上架'
            : '资料已保存为草稿'
          : published
            ? '资料已保存并上架'
            : '资料已保存为草稿'
      )
      onOpenChange(false)
      await onSaved()
    },
  })

  const submit = form.handleSubmit((values) => {
    if (!docFiles[0]?.fileId && !document?.fileId) {
      toast.error('请上传 PDF 或 DOCX 资料文件')
      return
    }
    if (uploading) {
      toast.warning('文件正在上传，请稍候')
      return
    }
    mutation.mutate(values)
  })

  const enabledCategories = categories.filter((item) => item.enabled)
  const currentCoverId = coverCleared ? null : (document?.coverFileId ?? null)

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑文库资料' : '新增文库资料'}</DialogTitle>
      </DialogHeader>

      <Form {...form}>
        <form
          className='min-h-0 flex-1 overflow-y-auto px-5 py-4'
          id='library-document-form'
          onSubmit={submit}
        >
          <div className='grid gap-4'>
            <FormField
              control={form.control}
              name='title'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>资料标题</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={255}
                      placeholder='如：VICP 外墙保温系统构造图集'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className='grid gap-4 sm:grid-cols-3'>
              <FormField
                control={form.control}
                name='categoryId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>分类</FormLabel>
                    <Select
                      items={[
                        { label: '不分类', value: 'none' },
                        ...enabledCategories.map((item) => ({
                          label: item.name,
                          value: item.id,
                        })),
                      ]}
                      value={field.value || 'none'}
                      onValueChange={(value) =>
                        field.onChange(value === 'none' ? '' : value)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value='none'>不分类</SelectItem>
                        {enabledCategories.map((item) => (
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
              {/* <FormField
                control={form.control}
                name='region'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>地区</FormLabel>
                    <FormControl>
                      <Input
                        maxLength={80}
                        placeholder='如：华北（可选）'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='year'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>年份</FormLabel>
                    <FormControl>
                      <Input
                        inputMode='numeric'
                        maxLength={4}
                        placeholder='可选'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              /> */}
            </div>
            <div className='grid gap-1.5'>
              <FormLabel>资料文件</FormLabel>
              {isEdit && document ? (
                <div className='flex items-center justify-between gap-3 rounded-md border border-input bg-fill px-3 py-2'>
                  <div className='flex min-w-0 items-center gap-2'>
                    <FileText className='size-4 shrink-0 text-muted-foreground' />
                    <div className='min-w-0'>
                      <p className='truncate text-sm text-foreground'>
                        {document.fileName}
                      </p>
                      <p className='text-xs text-muted-foreground'>
                        {publicLibraryFileKindLabel(document.mimeType)} ·{' '}
                        {formatLibraryFileSize(document.sizeBytes)} ·
                        重新上传将替换
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
              <FileUpload
                accept={[
                  'application/pdf',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                ]}
                disabled={mutation.isPending}
                labels={{ select: isEdit ? '替换资料文件' : '上传 PDF / DOCX' }}
                maxFiles={1}
                maxSize={PUBLIC_LIBRARY_FILE_MAX_BYTES}
                multiple={false}
                pollStatus={false}
                purpose='PUBLIC_LIBRARY'
                title='资料文件'
                value={docFiles}
                variant='button'
                onChange={setDocFiles}
                onError={(file) => toast.error(file.error ?? '资料上传失败')}
              />
              <FormDescription>
                仅支持 PDF / DOCX，单个不超过 100MB；
              </FormDescription>
            </div>

            {/* <div className='grid gap-1.5'>
              <FormLabel>封面（可选）</FormLabel>
              {currentCoverId && coverFiles.length === 0 ? (
                <div className='flex items-center justify-between gap-3 rounded-md border border-input bg-fill px-3 py-2'>
                  <div className='flex min-w-0 items-center gap-2'>
                    <ImageIcon className='size-4 shrink-0 text-muted-foreground' />
                    <p className='truncate text-sm text-foreground'>
                      已设置封面
                    </p>
                  </div>
                  <Button
                    size='sm'
                    type='button'
                    variant='ghost'
                    onClick={() => setCoverCleared(true)}
                  >
                    <X />
                    移除
                  </Button>
                </div>
              ) : null}
              <FileUpload
                accept={['image/png', 'image/jpeg']}
                disabled={mutation.isPending}
                labels={{ select: '上传封面' }}
                maxFiles={1}
                maxSize={PUBLIC_LIBRARY_COVER_MAX_BYTES}
                multiple={false}
                pollStatus={false}
                title='封面'
                value={coverFiles}
                variant='button'
                onChange={(files) => {
                  setCoverFiles(files)
                  if (files.length > 0) {
                    setCoverCleared(false)
                  }
                }}
                onError={(file) => toast.error(file.error ?? '封面上传失败')}
              />
              <FormDescription>
                支持 PNG / JPG，不超过 5MB；用于 C 端列表卡片展示。
              </FormDescription>
            </div> */}

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='sortOrder'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>排序</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' maxLength={4} {...field} />
                    </FormControl>
                    <FormDescription>值越小越靠前</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='publishNow'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>保存方式</FormLabel>
                    <FormControl>
                      <RadioGroup
                        className='flex flex-wrap items-center gap-x-6 gap-y-2 pt-1.5'
                        value={field.value ? 'publish' : 'draft'}
                        onValueChange={(value) =>
                          field.onChange(value === 'publish')
                        }
                      >
                        <label className='flex cursor-pointer items-center gap-2 text-sm text-foreground'>
                          <RadioGroupItem value='draft' />
                          保存为草稿
                        </label>
                        <label className='flex cursor-pointer items-center gap-2 text-sm text-foreground'>
                          <RadioGroupItem value='publish' />
                          保存并上架
                        </label>
                      </RadioGroup>
                    </FormControl>
                    <FormDescription>
                      {field.value
                        ? '保存后立即出现在 C 端文库，可被浏览与下载。'
                        : '仅 B 端可见，可在列表里随时上架。'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='summary'
                render={({ field }) => (
                  <FormItem className='sm:col-span-2'>
                    <FormLabel>简介</FormLabel>
                    <div className='relative w-full'>
                      <FormControl>
                        <Textarea
                          className='min-h-20 w-full pb-6'
                          maxLength={2000}
                          {...field}
                        />
                      </FormControl>
                      <span className='pointer-events-none absolute end-2.5 bottom-1.5 text-xs text-muted-foreground tabular-nums'>
                        {field.value.length} / 2000
                      </span>
                    </div>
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
        <Button disabled={mutation.isPending || uploading} onClick={submit}>
          {mutation.isPending ? <Loader2 className='animate-spin' /> : null}
          保存
        </Button>
      </DialogFooter>
    </>
  )
}
