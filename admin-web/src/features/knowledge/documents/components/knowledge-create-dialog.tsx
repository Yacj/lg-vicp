import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createKnowledgeWithFile } from '@/api/modules/knowledge'
import { knowledgeDocTypes, type KnowledgeDocType } from '@/types/knowledge'
import { knowledgeDocTypeLabel } from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { FileUpload, type UploadedFile } from '@/components/upload'
import { useKnowledgeCategories } from '../../hooks/use-knowledge-categories'

const ACCEPT = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]

interface FormValues {
  title: string
  docType: KnowledgeDocType
  categoryId: string
  docNumber: string
  sourceOrg: string
  issueDate: string
  effectiveDate: string
}

function emptyValues(): FormValues {
  return {
    categoryId: '',
    docNumber: '',
    docType: 'SPECIFICATION',
    effectiveDate: '',
    issueDate: '',
    sourceOrg: '',
    title: '',
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '新建知识库失败，请稍后重试'
}

export interface KnowledgeCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (documentId: string) => void
}

/**
 * 新建知识库：先直传文件再调 `create-with-file`。
 * 后端会立即入解析队列，所以创建成功即可跳详情看进度，不需要再点「解析」。
 */
export function KnowledgeCreateDialog({
  open,
  onOpenChange,
  onCreated,
}: KnowledgeCreateDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        {/* key 隔离每次打开的状态，避免用 effect 重置表单 */}
        <CreateForm
          key={open ? 'open' : 'closed'}
          onCancel={() => onOpenChange(false)}
          onCreated={onCreated}
        />
      </DialogContent>
    </Dialog>
  )
}

function CreateForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void
  onCreated: (documentId: string) => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState<FormValues>(emptyValues)
  const [files, setFiles] = useState<UploadedFile[]>([])
  const categoriesQuery = useKnowledgeCategories()

  const categories = categoriesQuery.data?.items ?? []

  const uploading = files.some(
    (file) => file.phase !== 'success' && file.phase !== 'failed'
  )

  const mutation = useMutation({
    mutationFn: async () => {
      const fileId = files[0]?.fileId
      if (!fileId) {
        throw new Error('请选择原始文件')
      }
      return createKnowledgeWithFile({
        categoryId: values.categoryId || null,
        docNumber: values.docNumber.trim() || null,
        docType: values.docType,
        effectiveDate: values.effectiveDate || null,
        issueDate: values.issueDate || null,
        originalFileId: fileId,
        sourceOrg: values.sourceOrg.trim() || null,
        title: values.title.trim(),
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success('已创建知识库，正在解析')
      await queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] })
      onCreated(result.documentId)
    },
  })

  const canSubmit =
    values.title.trim().length > 0 &&
    Boolean(files[0]?.fileId) &&
    !mutation.isPending &&
    !uploading

  return (
    <>
      <DialogHeader>
        <DialogTitle>新建知识库</DialogTitle>
        <DialogDescription>
          上传图集、标准或产品资料，系统会自动解析并生成可检索内容。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-1.5'>
          <Label htmlFor='knowledge-title'>名称</Label>
          <Input
            id='knowledge-title'
            placeholder='例如：岩棉板外墙外保温系统构造图集'
            value={values.title}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, title: event.target.value }))
            }
          />
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label>类型</Label>
            <Select
              items={knowledgeDocTypes.map((value) => ({
                label: knowledgeDocTypeLabel(value),
                value,
              }))}
              value={values.docType}
              onValueChange={(value) =>
                setValues((prev) => ({
                  ...prev,
                  docType: (value ?? 'SPECIFICATION') as KnowledgeDocType,
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {knowledgeDocTypes.map((value) => (
                  <SelectItem key={value} value={value}>
                    {knowledgeDocTypeLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-1.5'>
            <Label>资料分类</Label>
            <Select
              items={[
                { label: '不归类', value: 'none' },
                ...categories.map((item) => ({
                  label: item.name,
                  value: item.id,
                })),
              ]}
              value={values.categoryId || 'none'}
              onValueChange={(value) =>
                setValues((prev) => ({
                  ...prev,
                  categoryId: value === 'none' ? '' : (value ?? ''),
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='none'>不归类</SelectItem>
                {categories.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className='grid gap-1.5'>
          <Label>原始文件</Label>
          <FileUpload
            accept={ACCEPT}
            disabled={mutation.isPending}
            labels={{ select: '选择原始文件' }}
            maxFiles={1}
            multiple={false}
            pollStatus={false}
            purpose='KNOWLEDGE_SOURCE'
            title='原始文件'
            value={files}
            variant='button'
            onChange={setFiles}
            onError={(file) => toast.error(file.error ?? '文件上传失败')}
          />
          <p className='text-xs text-muted-foreground'>
            支持 PDF、DOCX；扫描件没有文字层时会提示补充可搜索文件。
          </p>
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='knowledge-doc-number'>标准编号</Label>
            <Input
              id='knowledge-doc-number'
              placeholder='例如：GB/T 25975-2018'
              value={values.docNumber}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  docNumber: event.target.value,
                }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='knowledge-source-org'>来源机构</Label>
            <Input
              id='knowledge-source-org'
              placeholder='例如：住房和城乡建设部'
              value={values.sourceOrg}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  sourceOrg: event.target.value,
                }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='knowledge-issue-date'>发布日期</Label>
            <Input
              id='knowledge-issue-date'
              type='date'
              value={values.issueDate}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  issueDate: event.target.value,
                }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='knowledge-effective-date'>生效日期</Label>
            <Input
              id='knowledge-effective-date'
              type='date'
              value={values.effectiveDate}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  effectiveDate: event.target.value,
                }))
              }
            />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button
          disabled={!canSubmit}
          onClick={() => {
            if (uploading) {
              toast.warning('文件正在上传，请稍候')
              return
            }
            mutation.mutate()
          }}
        >
          {mutation.isPending ? (
            <>
              <Loader2 className='animate-spin' />
              正在创建…
            </>
          ) : (
            '创建并解析'
          )}
        </Button>
      </DialogFooter>
    </>
  )
}
