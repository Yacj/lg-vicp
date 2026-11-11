import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { UserImportResult } from '@/types/system-user'
import { AlertTriangle, CheckCircle2, Download, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { importUsers } from '@/api/modules/users'
import { downloadCsv } from '@/lib/csv'
import { formatBytes } from '@/lib/format-bytes'
import { cn } from '@/lib/utils'
import { fileKindOf } from '@/components/upload/lib/file-kind'
import { UploadDropzone } from '@/components/upload/upload-dropzone'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'

const TEMPLATE = 'identifier,password,displayName,phone,email\n'

/** 与后端 `importBodySchema.csv.max(5_000_000)` 对齐 */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024

export interface UserImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * 读取 CSV 文本。
 * Excel 的「CSV UTF-8」会带 BOM，直接提交会让首列表头变成 "\uFEFFidentifier"；
 * Excel 默认的「CSV（逗号分隔）」又是 GBK，按 UTF-8 解码会乱码，所以这里提前拦下并给出可操作提示。
 */
async function readCsv(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    throw new Error('文件编码不是 UTF-8，请在 Excel 中另存为「CSV UTF-8」后再导入')
  }
  return text.replace(/^\uFEFF/, '')
}

function validateFile(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension !== 'csv') {
    return '仅支持 CSV 文件，请在 Excel 中「另存为 CSV UTF-8」后再导入'
  }
  if (file.size === 0) {
    return '文件内容为空'
  }
  if (file.size > MAX_IMPORT_BYTES) {
    return `文件不能超过 ${formatBytes(MAX_IMPORT_BYTES)}`
  }
  return null
}

export function UserImportDialog({
  open,
  onOpenChange,
}: UserImportDialogProps) {
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [dryRun, setDryRun] = useState(false)
  const [result, setResult] = useState<UserImportResult | null>(null)

  const mutation = useMutation({
    mutationFn: (csv: string) => importUsers({ csv, dryRun }),
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '导入失败，请检查文件格式'
      )
    },
    onSuccess: async (data) => {
      setResult(data)
      toast.success(data.message)
      if (!dryRun) {
        await queryClient.invalidateQueries({ queryKey: ['system-users'] })
      }
    },
  })

  const reset = () => {
    setFile(null)
    setFileError(null)
    setResult(null)
    if (inputRef.current) {
      inputRef.current.value = ''
    }
  }

  const accept = (next: File | null | undefined) => {
    setResult(null)
    if (!next) {
      return
    }
    const message = validateFile(next)
    if (message) {
      setFileError(message)
      setFile(null)
      return
    }
    setFileError(null)
    setFile(next)
  }

  const handleFiles = (files: File[]) => accept(files[0])

  const handleImport = async () => {
    if (!file) {
      return
    }
    try {
      mutation.mutate(await readCsv(file))
    } catch (error) {
      setFileError(error instanceof Error ? error.message : '文件读取失败')
    }
  }

  const kind = fileKindOf(file?.type ?? '', file?.name ?? '')
  const hasFailure = Boolean(result && result.failed > 0)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (mutation.isPending) {
          return
        }
        if (!next) {
          reset()
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>批量导入用户</DialogTitle>
          <DialogDescription>
            上传 CSV 表格批量创建账号，导入后会逐行校验并回报失败原因。
          </DialogDescription>
        </DialogHeader>

        <div className='grid gap-4'>
          {file ? (
            <div className='flex items-center gap-3 rounded-md border border-split bg-card p-2.5'>
              <div
                className={cn(
                  'grid size-10 shrink-0 place-items-center rounded-md border border-split',
                  kind.tileClass
                )}
              >
                <kind.Icon className='size-4' aria-hidden='true' />
              </div>
              <div className='min-w-0 flex-1'>
                <p className='truncate text-sm leading-5 text-foreground'>
                  {file.name}
                </p>
                <p className='text-xs leading-5 text-fg-tertiary'>
                  {formatBytes(file.size)} · {kind.label}
                </p>
              </div>
              {mutation.isPending ? (
                <Badge dot variant='info'>
                  {dryRun ? '校验中' : '导入中'}
                </Badge>
              ) : result ? (
                <Badge dot variant={hasFailure ? 'warning' : 'success'}>
                  {dryRun
                    ? hasFailure
                      ? '有问题'
                      : '校验通过'
                    : hasFailure
                      ? '部分失败'
                      : '已导入'}
                </Badge>
              ) : null}
              <Button
                type='button'
                variant='ghost'
                size='icon'
                aria-label='移除文件'
                disabled={mutation.isPending}
                onClick={reset}
              >
                <X />
              </Button>
            </div>
          ) : (
            <UploadDropzone
              title='点击或拖拽 CSV 文件到此处'
              description='仅支持 UTF-8 编码的 CSV，单文件不超过 5 MB'
              disabled={mutation.isPending}
              onOpen={() => inputRef.current?.click()}
              onFiles={handleFiles}
            />
          )}

          <input
            ref={inputRef}
            type='file'
            accept='.csv,text/csv'
            className='hidden'
            onChange={(event) => accept(event.target.files?.[0])}
          />

          {fileError ? (
            <Alert variant='destructive'>
              <AlertTriangle />
              <AlertTitle>无法导入该文件</AlertTitle>
              <AlertDescription>{fileError}</AlertDescription>
            </Alert>
          ) : null}

          {result ? (
            <Alert variant={hasFailure ? 'warning' : 'success'}>
              {hasFailure ? <AlertTriangle /> : <CheckCircle2 />}
              <AlertTitle>
                {dryRun ? '校验完成' : '导入完成'}：成功 {result.created} 条，失败{' '}
                {result.failed} 条
              </AlertTitle>
              {result.errors.length > 0 ? (
                <AlertDescription>
                  <ScrollArea className='mt-1 max-h-36 pe-2'>
                    <ul className='space-y-1'>
                      {result.errors.map((item) => (
                        <li key={`${item.row}-${item.message}`}>
                          第 {item.row} 行：{item.message}
                        </li>
                      ))}
                    </ul>
                  </ScrollArea>
                </AlertDescription>
              ) : (
                <AlertDescription>
                  {dryRun
                    ? '全部行校验通过，可以正式导入。'
                    : '全部行已成功写入。'}
                </AlertDescription>
              )}
            </Alert>
          ) : null}

          <div className='flex items-center gap-2'>
            <Checkbox
              id='user-import-dry-run'
              checked={dryRun}
              disabled={mutation.isPending}
              onCheckedChange={(checked) => setDryRun(checked === true)}
            />
            <Label
              htmlFor='user-import-dry-run'
              className='text-sm leading-5 font-normal text-muted-foreground'
            >
              仅校验，不写入数据
            </Label>
          </div>
        </div>

        <DialogFooter className='sm:justify-between'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='px-2'
            onClick={() => downloadCsv(TEMPLATE, '用户导入模板.csv')}
          >
            <Download />
            下载模板
          </Button>

          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={mutation.isPending}
              onClick={() => {
                reset()
                onOpenChange(false)
              }}
            >
              关闭
            </Button>
            <Button
              type='button'
              disabled={!file || mutation.isPending || Boolean(result)}
              onClick={() => void handleImport()}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className='animate-spin' />
                  {dryRun ? '校验中' : '导入中'}
                </>
              ) : dryRun ? (
                '开始校验'
              ) : (
                '开始导入'
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
