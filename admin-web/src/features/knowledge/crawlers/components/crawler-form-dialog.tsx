import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createKnowledgeCrawlerSource,
  updateKnowledgeCrawlerSource,
} from '@/api/modules/knowledge'
import { knowledgeDocTypes, type KnowledgeCrawlerSource, type KnowledgeDocType } from '@/types/knowledge'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

interface Values {
  name: string
  baseUrl: string
  downloadUrlPattern: string
  docType: KnowledgeDocType
  enabled: boolean
  operatorRemark: string
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '保存失败，请稍后重试'
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export interface CrawlerFormDialogProps {
  source: KnowledgeCrawlerSource | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CrawlerFormDialog({
  source,
  open,
  onOpenChange,
}: CrawlerFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        <CrawlerForm
          key={`${source?.id ?? 'new'}-${open}`}
          source={source}
          onCancel={() => onOpenChange(false)}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function CrawlerForm({
  source,
  onCancel,
  onSaved,
}: {
  source: KnowledgeCrawlerSource | null
  onCancel: () => void
  onSaved: () => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState<Values>(() => ({
    baseUrl: source?.baseUrl ?? '',
    docType: source?.docType ?? 'STANDARD',
    downloadUrlPattern: source?.downloadUrlPattern ?? '',
    enabled: source?.enabled ?? true,
    name: source?.name ?? '',
    operatorRemark: source?.operatorRemark ?? '',
  }))

  const urlInvalid = values.baseUrl.trim() ? !isHttpUrl(values.baseUrl.trim()) : false

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        baseUrl: values.baseUrl.trim(),
        docType: values.docType,
        downloadUrlPattern: values.downloadUrlPattern.trim(),
        enabled: values.enabled,
        name: values.name.trim(),
        operatorRemark: values.operatorRemark.trim() || null,
      }
      return source
        ? updateKnowledgeCrawlerSource(source.id, payload)
        : createKnowledgeCrawlerSource(payload)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success(source ? '采集源已更新' : '采集源已创建')
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-crawler-sources'],
      })
      onSaved()
    },
  })

  const canSubmit =
    values.name.trim().length > 0 &&
    isHttpUrl(values.baseUrl.trim()) &&
    values.downloadUrlPattern.trim().length > 0 &&
    !mutation.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>{source ? '编辑采集源' : '新增采集源'}</DialogTitle>
        <DialogDescription>
          只允许 HTTP(S) 地址；下载规则用于从列表页解析文件链接。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-1.5'>
          <Label htmlFor='crawler-name'>名称</Label>
          <Input
            id='crawler-name'
            placeholder='例如：住建部标准公告'
            value={values.name}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, name: event.target.value }))
            }
          />
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='crawler-base'>站点地址</Label>
          <Input
            id='crawler-base'
            className='font-mono'
            placeholder='https://www.example.gov.cn/'
            value={values.baseUrl}
            onChange={(event) =>
              setValues((prev) => ({ ...prev, baseUrl: event.target.value }))
            }
          />
          {urlInvalid && (
            <span className='text-xs text-destructive'>
              需要以 http:// 或 https:// 开头的完整地址
            </span>
          )}
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='crawler-pattern'>下载链接规则</Label>
          <Input
            id='crawler-pattern'
            className='font-mono'
            placeholder='例如：a[href$=".pdf"]'
            value={values.downloadUrlPattern}
            onChange={(event) =>
              setValues((prev) => ({
                ...prev,
                downloadUrlPattern: event.target.value,
              }))
            }
          />
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label>资料类型</Label>
            <Select
              items={knowledgeDocTypes.map((value) => ({
                label: knowledgeDocTypeLabel(value),
                value,
              }))}
              value={values.docType}
              onValueChange={(value) =>
                setValues((prev) => ({
                  ...prev,
                  docType: (value ?? 'STANDARD') as KnowledgeDocType,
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
          <div className='flex items-center justify-between self-end rounded-md border px-3 py-2'>
            <Label className='m-0' htmlFor='crawler-enabled'>
              启用
            </Label>
            <Switch
              checked={values.enabled}
              id='crawler-enabled'
              onCheckedChange={(enabled) =>
                setValues((prev) => ({ ...prev, enabled }))
              }
            />
          </div>
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='crawler-remark'>运营备注</Label>
          <Textarea
            id='crawler-remark'
            placeholder='记录站点变更、频控要求等'
            rows={3}
            value={values.operatorRemark}
            onChange={(event) =>
              setValues((prev) => ({
                ...prev,
                operatorRemark: event.target.value,
              }))
            }
          />
        </div>
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button disabled={!canSubmit} onClick={() => mutation.mutate()}>
          保存
        </Button>
      </DialogFooter>
    </>
  )
}
