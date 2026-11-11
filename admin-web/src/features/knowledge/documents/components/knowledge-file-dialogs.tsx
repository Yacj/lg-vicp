import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { replaceKnowledgeDocumentFile } from '@/api/modules/knowledge'
import {
  completeFileUpload,
  createUploadIntent,
  putObjectWithProgress,
} from '@/api/modules/files'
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

const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

async function uploadFile(file: File): Promise<string> {
  const intent = await createUploadIntent({
    fileName: file.name,
    mimeType: file.type as never,
    purpose: 'KNOWLEDGE_SOURCE',
    sizeBytes: file.size,
  })
  if (intent.mode === 'REUSE') {
    return intent.fileId
  }
  await putObjectWithProgress({
    blob: file,
    headers: intent.headers,
    url: intent.uploadUrl,
  })
  await completeFileUpload(intent.fileId)
  return intent.fileId
}

/* ===== 更换文件 ===== */

export function KnowledgeReplaceFileDialog({
  open,
  documentId,
  onOpenChange,
  onReplaced,
}: {
  open: boolean
  documentId: string
  onOpenChange: (open: boolean) => void
  onReplaced: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <ReplaceFileForm
          key={open ? 'open' : 'closed'}
          documentId={documentId}
          onCancel={() => onOpenChange(false)}
          onReplaced={onReplaced}
        />
      </DialogContent>
    </Dialog>
  )
}

function ReplaceFileForm({
  documentId,
  onCancel,
  onReplaced,
}: {
  documentId: string
  onCancel: () => void
  onReplaced: () => void
}) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [note, setNote] = useState('')

  const mutation = useMutation({
    mutationFn: async () => {
      if (!file) {
        throw new Error('请选择文件')
      }
      const fileId = await uploadFile(file)
      return replaceKnowledgeDocumentFile(documentId, {
        changeNote: note.trim() || undefined,
        originalFileId: fileId,
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已更换文件，正在重新解析')
      await queryClient.invalidateQueries({ queryKey: ['knowledge-document'] })
      await queryClient.invalidateQueries({ queryKey: ['knowledge-workspace'] })
      onReplaced()
    },
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>更换文件</DialogTitle>
        <DialogDescription>
          替换后会重新解析并生成新的页面；旧的识别结果不会覆盖已发布内容。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-1.5'>
          <Label htmlFor='replace-file'>新文件</Label>
          <Input
            accept={ACCEPT}
            id='replace-file'
            type='file'
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='replace-note'>修改说明</Label>
          <Input
            id='replace-note'
            placeholder='例如：补充带文字层的版本'
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button
          disabled={!file || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? '正在上传…' : '更换并重新解析'}
        </Button>
      </DialogFooter>
    </>
  )
}

/* ===== 编辑基本信息 ===== */

export interface EditDocumentValues {
  title: string
  docType: KnowledgeDocType
  categoryId: string
  docNumber: string
  sourceOrg: string
  issueDate: string
  effectiveDate: string
}

export function KnowledgeEditDocumentDialog({
  open,
  document,
  categories,
  isSaving,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  document: {
    title: string
    docType: KnowledgeDocType
    categoryId: string | null
    docNumber: string | null
    sourceOrg: string | null
    issueDate: string | null
    effectiveDate: string | null
  }
  categories: readonly { id: string; name: string }[]
  isSaving: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (values: EditDocumentValues) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        <EditDocumentForm
          key={open ? 'open' : 'closed'}
          categories={categories}
          document={document}
          isSaving={isSaving}
          onCancel={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  )
}

function EditDocumentForm({
  document,
  categories,
  isSaving,
  onCancel,
  onSubmit,
}: {
  document: {
    title: string
    docType: KnowledgeDocType
    categoryId: string | null
    docNumber: string | null
    sourceOrg: string | null
    issueDate: string | null
    effectiveDate: string | null
  }
  categories: readonly { id: string; name: string }[]
  isSaving: boolean
  onCancel: () => void
  onSubmit: (values: EditDocumentValues) => void
}) {
  const [values, setValues] = useState<EditDocumentValues>(() => ({
    categoryId: document.categoryId ?? '',
    docNumber: document.docNumber ?? '',
    docType: document.docType,
    effectiveDate: document.effectiveDate?.slice(0, 10) ?? '',
    issueDate: document.issueDate?.slice(0, 10) ?? '',
    sourceOrg: document.sourceOrg ?? '',
    title: document.title,
  }))

  return (
    <>
      <DialogHeader>
        <DialogTitle>编辑基本信息</DialogTitle>
        <DialogDescription>
          只改资料元信息；内容修改请用「修改内容」派生草稿。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-1.5'>
          <Label htmlFor='edit-title'>名称</Label>
          <Input
            id='edit-title'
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
          <div className='grid gap-1.5'>
            <Label htmlFor='edit-doc-number'>标准编号</Label>
            <Input
              id='edit-doc-number'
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
            <Label htmlFor='edit-source'>来源机构</Label>
            <Input
              id='edit-source'
              value={values.sourceOrg}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, sourceOrg: event.target.value }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='edit-issue'>发布日期</Label>
            <Input
              id='edit-issue'
              type='date'
              value={values.issueDate}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, issueDate: event.target.value }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='edit-effective'>生效日期</Label>
            <Input
              id='edit-effective'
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
          disabled={!values.title.trim() || isSaving}
          onClick={() => onSubmit(values)}
        >
          保存
        </Button>
      </DialogFooter>
    </>
  )
}

/* ===== 修改内容（派生草稿） ===== */

export function KnowledgeCloneDialog({
  open,
  sourceVersion,
  isSaving,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  sourceVersion: { version: number } | null
  isSaving: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (changeNote: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <CloneForm
          key={open ? 'open' : 'closed'}
          isSaving={isSaving}
          sourceVersion={sourceVersion}
          onCancel={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  )
}

function CloneForm({
  sourceVersion,
  isSaving,
  onCancel,
  onSubmit,
}: {
  sourceVersion: { version: number } | null
  isSaving: boolean
  onCancel: () => void
  onSubmit: (changeNote: string) => void
}) {
  const [note, setNote] = useState('')

  return (
    <>
      <DialogHeader>
        <DialogTitle>修改内容</DialogTitle>
        <DialogDescription>
          从 V{sourceVersion?.version ?? '—'} 派生一份新草稿，页面、识别结果与章节树都会继承；
          索引需要在新版本里重新生成。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-1.5'>
        <Label htmlFor='clone-note'>修改说明</Label>
        <Input
          id='clone-note'
          placeholder='例如：修正第 12 页导热系数'
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button disabled={isSaving} onClick={() => onSubmit(note)}>
          派生草稿
        </Button>
      </DialogFooter>
    </>
  )
}
