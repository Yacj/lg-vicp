import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  createReportTemplate,
  updateReportTemplate,
} from '@/api/modules/report-center'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { EvidenceLevel } from '@/types/professional'
import {
  reportSectionKeys,
  type ReportSectionKey,
  type ReportTemplate,
  type ReportTemplateInput,
} from '@/types/report-center'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { reportSectionLabel } from '@/lib/report'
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

interface SectionDraft {
  content: string
  enabled: boolean
  key: ReportSectionKey
  order: number
  sourceType: 'DATA' | 'TEXT'
  title: string
}

interface Draft {
  changeNote: string
  code: string
  description: string
  evidenceLevel: '' | EvidenceLevel
  evidenceRef: string
  evidenceSource: string
  name: string
  sections: SectionDraft[]
}

const EVIDENCE_OPTIONS = [
  { label: '未标注', value: 'none' },
  { description: '国家标准、行业标准、地方标准及法规条文', label: 'A · 标准规范', value: 'A' },
  { description: '第三方检测报告、型式检验、认证证书、标准图集', label: 'B · 检测认证', value: 'B' },
  { description: '产品样本、企业技术手册、经验值', label: 'C · 厂商资料', value: 'C' },
]

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function defaultSections(): SectionDraft[] {
  return reportSectionKeys.map((key, index) => ({
    content: '',
    enabled: true,
    key,
    order: index + 1,
    sourceType: 'DATA',
    title: reportSectionLabel(key),
  }))
}

function toDraft(template: ReportTemplate): Draft {
  return {
    changeNote: '',
    code: template.code,
    description: template.description ?? '',
    evidenceLevel: (template.evidenceLevel ?? '') as '' | EvidenceLevel,
    evidenceRef: template.evidenceRef ?? '',
    evidenceSource: template.evidenceSource ?? '',
    name: template.name,
    sections: template.sections.map((section) => ({
      content: section.content ?? '',
      enabled: section.enabled,
      key: section.key,
      order: section.order,
      sourceType: section.sourceType,
      title: section.title,
    })),
  }
}

function emptyDraft(): Draft {
  return {
    changeNote: '',
    code: '',
    description: '',
    evidenceLevel: '',
    evidenceRef: '',
    evidenceSource: '',
    name: '',
    sections: defaultSections(),
  }
}

export function ReportTemplateDialog({
  open,
  template,
  onOpenChange,
}: {
  open: boolean
  template: ReportTemplate | null
  onOpenChange: (open: boolean) => void
}) {
  // 关闭动画期间保留表单主体，避免内容先抽走、容器塌成空壳再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-3xl'>
        {present ? (
          <ReportTemplateDialogBody
            key={template?.id ?? 'new'}
            template={template}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ReportTemplateDialogBody({
  template,
  onOpenChange,
}: {
  template: ReportTemplate | null
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() =>
    template ? toDraft(template) : emptyDraft()
  )

  const isEdit = Boolean(template)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }))

  const setSection = (index: number, patch: Partial<SectionDraft>) =>
    setDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((section, current) =>
        current === index ? { ...section, ...patch } : section
      ),
    }))

  const mutation = useMutation({
    mutationFn: () => {
      const code = draft.code.trim()
      const name = draft.name.trim()
      if (!code || !name) {
        throw new Error('模板编码与名称必填')
      }
      if (draft.sections.length === 0) {
        throw new Error('至少保留一个章节')
      }
      const textMissing = draft.sections.some(
        (section) => section.sourceType === 'TEXT' && !section.content.trim()
      )
      if (textMissing) {
        throw new Error('文案章节需要填写正文')
      }
      const input: ReportTemplateInput = {
        code,
        name,
        sections: draft.sections.map((section, index) => ({
          enabled: section.enabled,
          key: section.key,
          order: index + 1,
          sourceType: section.sourceType,
          title: section.title.trim() || reportSectionLabel(section.key),
          ...(section.sourceType === 'TEXT'
            ? { content: section.content.trim() }
            : {}),
        })),
        ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
        ...(draft.changeNote.trim() ? { changeNote: draft.changeNote.trim() } : {}),
        ...(draft.evidenceSource.trim()
          ? { evidenceSource: draft.evidenceSource.trim() }
          : {}),
        ...(draft.evidenceRef.trim() ? { evidenceRef: draft.evidenceRef.trim() } : {}),
        ...(draft.evidenceLevel ? { evidenceLevel: draft.evidenceLevel } : {}),
      }
      return template
        ? updateReportTemplate(template.id, input)
        : createReportTemplate(input)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success(isEdit ? '模板草稿已更新' : '模板草稿已创建')
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['report-templates'] })
    },
  })

  const usedKeys = new Set(draft.sections.map((section) => section.key))
  const nextKey = reportSectionKeys.find((key) => !usedKeys.has(key))

  return (
    <>
      <DialogHeader className='border-b border-split px-5 py-3'>
        <DialogTitle>{isEdit ? '编辑模板草稿' : '新增报告模板'}</DialogTitle>
        <DialogDescription>
          章节顺序按列表从上到下输出；锁定章节键后仅能调整标题、取值方式与启用状态。
        </DialogDescription>
      </DialogHeader>

      <div className='min-h-0 flex-1 overflow-y-auto px-5 py-4'>
        <div className='grid gap-4'>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='tpl-code'>
                模板编码 <span className='text-destructive'>*</span>
              </Label>
              <Input
                disabled={isEdit}
                id='tpl-code'
                maxLength={60}
                placeholder='如 STD-RPT-001'
                value={draft.code}
                onChange={(event) => set('code', event.target.value)}
              />
              {isEdit ? (
                <p className='text-xs text-muted-foreground'>编码创建后不可修改。</p>
              ) : null}
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='tpl-name'>
                模板名称 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id='tpl-name'
                maxLength={120}
                placeholder='如 标准技术方案报告模板'
                value={draft.name}
                onChange={(event) => set('name', event.target.value)}
              />
            </div>
          </div>

          <div className='grid gap-1.5'>
            <Label htmlFor='tpl-desc'>描述</Label>
            <Textarea
              id='tpl-desc'
              maxLength={500}
              placeholder='选填，说明该模板适用的报告场景'
              rows={2}
              value={draft.description}
              onChange={(event) => set('description', event.target.value)}
            />
          </div>

          <div className='grid gap-2'>
            <div className='flex items-center justify-between gap-2'>
              <Label>
                章节配置 <span className='text-destructive'>*</span>
              </Label>
              <Button
                disabled={!nextKey}
                size='sm'
                variant='outline'
                onClick={() => {
                  if (!nextKey) {
                    return
                  }
                  setDraft((prev) => ({
                    ...prev,
                    sections: [
                      ...prev.sections,
                      {
                        content: '',
                        enabled: true,
                        key: nextKey,
                        order: prev.sections.length + 1,
                        sourceType: 'DATA',
                        title: reportSectionLabel(nextKey),
                      },
                    ],
                  }))
                }}
              >
                <Plus />
                添加章节
              </Button>
            </div>

            <div className='grid gap-2'>
              {draft.sections.map((section, index) => (
                <div
                  key={`${section.key}-${index}`}
                  className='grid gap-2 rounded-md border border-input px-3 py-2'
                >
                  <div className='flex flex-wrap items-center gap-2'>
                    <Select
                      items={reportSectionKeys.map((key) => ({
                        label: reportSectionLabel(key),
                        value: key,
                      }))}
                      value={section.key}
                      onValueChange={(value) =>
                        setSection(index, {
                          key: (value ?? section.key) as ReportSectionKey,
                          title: reportSectionLabel(value ?? section.key),
                        })
                      }
                    >
                      <SelectTrigger className='w-36' disabled={isEdit}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {reportSectionKeys.map((key) => (
                          <SelectItem key={key} value={key}>
                            {reportSectionLabel(key)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      className='min-w-40 flex-1'
                      maxLength={60}
                      placeholder='章节标题'
                      value={section.title}
                      onChange={(event) =>
                        setSection(index, { title: event.target.value })
                      }
                    />
                    <Select
                      items={[
                        { label: '数据章节', value: 'DATA' },
                        { label: '文案章节', value: 'TEXT' },
                      ]}
                      value={section.sourceType}
                      onValueChange={(value) =>
                        setSection(index, {
                          sourceType: (value ?? 'DATA') as 'DATA' | 'TEXT',
                        })
                      }
                    >
                      <SelectTrigger className='w-32'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value='DATA'>数据章节</SelectItem>
                        <SelectItem value='TEXT'>文案章节</SelectItem>
                      </SelectContent>
                    </Select>
                    <label className='flex items-center gap-1.5 text-xs text-muted-foreground'>
                      <Switch
                        checked={section.enabled}
                        onCheckedChange={(checked) =>
                          setSection(index, { enabled: checked })
                        }
                      />
                      启用
                    </label>
                    <Button
                      size='icon'
                      variant='ghost'
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          sections: prev.sections.filter(
                            (_, current) => current !== index
                          ),
                        }))
                      }
                    >
                      <Trash2 />
                      <span className='sr-only'>移除章节</span>
                    </Button>
                  </div>
                  {section.sourceType === 'TEXT' ? (
                    <Textarea
                      maxLength={2000}
                      placeholder='文案章节正文（报告中原样输出）'
                      rows={2}
                      value={section.content}
                      onChange={(event) =>
                        setSection(index, { content: event.target.value })
                      }
                    />
                  ) : null}
                </div>
              ))}
              {draft.sections.length === 0 ? (
                <p className='rounded-md border border-dashed border-input px-3 py-4 text-center text-sm text-muted-foreground'>
                  还没有章节，点击「添加章节」补充。
                </p>
              ) : null}
            </div>
          </div>

          <div className='grid gap-4 sm:grid-cols-3'>
            <div className='grid gap-1.5'>
              <Label htmlFor='tpl-evidence-source'>依据来源</Label>
              <Input
                id='tpl-evidence-source'
                maxLength={200}
                placeholder='选填'
                value={draft.evidenceSource}
                onChange={(event) => set('evidenceSource', event.target.value)}
              />
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='tpl-evidence-ref'>来源位置</Label>
              <Input
                id='tpl-evidence-ref'
                maxLength={200}
                placeholder='章节 / 条款 / 页码'
                value={draft.evidenceRef}
                onChange={(event) => set('evidenceRef', event.target.value)}
              />
            </div>
            <div className='grid gap-1.5'>
              <Label>证据等级</Label>
              <Select
                items={EVIDENCE_OPTIONS}
                value={draft.evidenceLevel || 'none'}
                onValueChange={(value) =>
                  set(
                    'evidenceLevel',
                    (value ?? 'none') === 'none' ? '' : (value as EvidenceLevel)
                  )
                }
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EVIDENCE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className='grid gap-1.5'>
            <Label htmlFor='tpl-change-note'>变更说明</Label>
            <Textarea
              id='tpl-change-note'
              maxLength={500}
              placeholder='本次变更说明，提交审核时展示'
              rows={2}
              value={draft.changeNote}
              onChange={(event) => set('changeNote', event.target.value)}
            />
          </div>
        </div>
      </div>

      <DialogFooter className='border-t border-split px-5 py-3'>
        <Button
          disabled={mutation.isPending}
          variant='outline'
          onClick={() => onOpenChange(false)}
        >
          取消
        </Button>
        <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? <Loader2 className='animate-spin' /> : null}
          保存草稿
        </Button>
      </DialogFooter>
    </>
  )
}
