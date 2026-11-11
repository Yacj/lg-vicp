import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Loader2, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchReportSettings,
  fetchReportTypes,
  updateReportSettings,
} from '@/api/modules/reports'
import { fetchFileDownloadUrl } from '@/api/modules/files'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  ReportExportFormat,
  ReportSettings,
  ReportSettingsUpdate,
} from '@/types/report'
import { usePermissions } from '@/hooks/use-permissions'
import {
  REPORT_EXPORT_FORMAT_LABELS,
  getReportTypeLabel,
  REPORT_SETTINGS_COVER_FALLBACK,
  REPORT_SETTINGS_PREVIEW_NOTICE,
  REPORT_SETTINGS_SECTION_HIDDEN_HINT,
} from '@/lib/report'
import { useReportNavigate } from '@/features/reports/lib/navigation'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/**
 * 报告设置：全局默认报告类型、封面与页眉页脚、免责声明、导出格式。
 * 企业 Logo 只读，来源为「企业信息」，此处不提供上传。
 */
export function ReportSettingsPage() {
  const queryClient = useQueryClient()
  const navigate = useReportNavigate()
  const { can } = usePermissions()
  const canEdit = can(['system:report:settings'])

  const settingsQuery = useQuery({
    queryFn: ({ signal }) => fetchReportSettings(signal),
    queryKey: ['report-settings'],
  })

  const typesQuery = useQuery({
    queryFn: ({ signal }) => fetchReportTypes(signal),
    queryKey: ['report-types'],
    staleTime: 5 * 60_000,
  })

  const logoQuery = useQuery({
    enabled: Boolean(settingsQuery.data?.companyLogoFileId),
    queryFn: () =>
      fetchFileDownloadUrl(settingsQuery.data?.companyLogoFileId ?? ''),
    queryKey: ['report-settings-logo', settingsQuery.data?.companyLogoFileId],
    retry: false,
  })

  return (
    <Page>
      <PageHeader
        title='报告设置'
        actions={
          <Button
            variant='outline'
            onClick={() => void navigate({ to: '/reports/templates' })}
          >
            模板维护
          </Button>
        }
      />

      {settingsQuery.isPending || typesQuery.isPending ? (
        <PageCard className='grid gap-3 p-5'>
          <Skeleton className='h-5 w-40' />
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-2/3' />
          <Skeleton className='h-24 w-full' />
        </PageCard>
      ) : settingsQuery.isError ? (
        <PageCard className='p-5'>
          <Alert variant='destructive'>
            <AlertTitle>报告设置加载失败</AlertTitle>
            <AlertDescription>
              {errorMessage(settingsQuery.error)}
            </AlertDescription>
          </Alert>
          <Button
            className='mt-3'
            variant='outline'
            onClick={() => void settingsQuery.refetch()}
          >
            重试
          </Button>
        </PageCard>
      ) : (
        <SettingsForm
          key={settingsQuery.data.updatedAt ?? 'default'}
          canEdit={canEdit}
          logoUrl={logoQuery.data?.url ?? ''}
          settings={settingsQuery.data}
          types={typesQuery.data?.items ?? []}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: ['report-settings'] })
          }}
        />
      )}
    </Page>
  )
}

function SettingsForm({
  settings,
  types,
  logoUrl,
  canEdit,
  onSaved,
}: {
  settings: ReportSettings
  types: { code: string, enabled: boolean, name: string }[]
  logoUrl: string
  canEdit: boolean
  onSaved: () => Promise<void>
}) {
  const navigate = useReportNavigate()

  const [form, setForm] = useState({
    coverTitle: settings.coverTitle ?? '',
    defaultExportFormat: settings.defaultExportFormat,
    defaultReportType: settings.defaultReportType ?? '',
    disclaimerText: settings.disclaimerText ?? '',
    footerText: settings.footerText ?? '',
    headerText: settings.headerText ?? '',
    showCalculationProcess: settings.showCalculationProcess,
    showDisclaimer: settings.showDisclaimer,
    showSourceReferences: settings.showSourceReferences,
  })

  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const mutation = useMutation({
    mutationFn: () => {
      const payload: ReportSettingsUpdate = {
        coverTitle: form.coverTitle.trim() || null,
        defaultExportFormat: form.defaultExportFormat,
        defaultReportType: form.defaultReportType || null,
        disclaimerText: form.disclaimerText.trim() || null,
        footerText: form.footerText.trim() || null,
        headerText: form.headerText.trim() || null,
        showCalculationProcess: form.showCalculationProcess,
        showDisclaimer: form.showDisclaimer,
        showSourceReferences: form.showSourceReferences,
      }
      return updateReportSettings(payload)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('报告设置已保存')
      await onSaved()
    },
  })

  const typeOptions = [
    { label: '不指定（跟随报告类型）', value: 'none' },
    ...types
      .filter((item) => item.enabled)
      .map((item) => ({ label: item.name, value: item.code })),
  ]

  const typeLabel = form.defaultReportType
    ? getReportTypeLabel(form.defaultReportType, types)
    : ''

  return (
    <div className='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
      <div className='grid min-w-0 gap-4'>
        <PageCard className='p-5'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            基础信息
          </h2>
          <div className='mt-4 grid gap-4'>
            <div className='grid gap-1.5'>
              <Label>默认报告类型</Label>
              <Select
                items={typeOptions}
                value={form.defaultReportType || 'none'}
                onValueChange={(value) =>
                  update(
                    'defaultReportType',
                    (value ?? 'none') === 'none' ? '' : (value as string)
                  )
                }
              >
                <SelectTrigger className='w-full sm:w-80'>
                  <SelectValue>
                    {typeOptions.find(
                      (option) =>
                        option.value === (form.defaultReportType || 'none')
                    )?.label ?? form.defaultReportType}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {typeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className='text-xs text-muted-foreground'>
                新建报告时默认选中的类型，用户仍可在生成时改选。
              </p>
            </div>

            <div className='grid gap-1.5'>
              <Label htmlFor='report-cover-title'>封面标题</Label>
              <Input
                id='report-cover-title'
                maxLength={200}
                placeholder={REPORT_SETTINGS_COVER_FALLBACK}
                value={form.coverTitle}
                onChange={(event) => update('coverTitle', event.target.value)}
              />
            </div>

            <div className='grid gap-2'>
              <Label>企业 Logo</Label>
              <div className='flex flex-wrap items-center gap-3 rounded-md border border-input px-3 py-2'>
                {settings.companyLogoFileId ? (
                  logoUrl ? (
                    <img
                      alt='企业 Logo'
                      className='h-12 w-12 shrink-0 rounded-sm border border-input object-contain p-1'
                      src={logoUrl}
                    />
                  ) : (
                    <span className='text-xs text-muted-foreground'>
                      Logo 暂无法预览
                    </span>
                  )
                ) : (
                  <span className='text-xs text-muted-foreground'>
                    未配置 Logo
                  </span>
                )}
                <p className='min-w-0 flex-1 text-xs text-muted-foreground'>
                  企业 Logo 复用「企业信息」中的设置，此处只读。
                </p>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => void navigate({ to: '/content/profile' })}
                >
                  <Building2 />
                  前往企业信息
                </Button>
              </div>
            </div>
          </div>
        </PageCard>

        <PageCard className='p-5'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            内容显示
          </h2>
          <div className='mt-4 grid gap-3'>
            <SwitchRow
              checked={form.showCalculationProcess}
              description='关闭后报告正文不输出热工计算过程，仅保留结论。'
              label='显示计算过程'
              onChange={(checked) => update('showCalculationProcess', checked)}
            />
            <SwitchRow
              checked={form.showSourceReferences}
              description='关闭后不附带引用标准与图集的出处列表。'
              label='显示引用来源'
              onChange={(checked) => update('showSourceReferences', checked)}
            />
            <SwitchRow
              checked={form.showDisclaimer}
              description='关闭后报告不输出免责声明章节。'
              label='显示免责声明'
              onChange={(checked) => update('showDisclaimer', checked)}
            />
          </div>
        </PageCard>

        <PageCard className='p-5'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            页眉页脚
          </h2>
          <div className='mt-4 grid gap-4 sm:grid-cols-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='report-header'>页眉</Label>
              <Input
                id='report-header'
                maxLength={200}
                placeholder='例如：安徽蓝格利通工业科技'
                value={form.headerText}
                onChange={(event) => update('headerText', event.target.value)}
              />
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='report-footer'>页脚</Label>
              <Input
                id='report-footer'
                maxLength={200}
                placeholder='例如：本报告由 VICP 系统生成'
                value={form.footerText}
                onChange={(event) => update('footerText', event.target.value)}
              />
            </div>
          </div>
        </PageCard>

        <PageCard className='p-5'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            免责声明
          </h2>
          <div className='mt-4 grid gap-1.5'>
            <Label htmlFor='report-disclaimer'>默认文案</Label>
            <Textarea
              id='report-disclaimer'
              maxLength={10_000}
              placeholder='报告中默认输出的免责声明文本'
              rows={5}
              value={form.disclaimerText}
              onChange={(event) => update('disclaimerText', event.target.value)}
            />
            <p className='text-xs text-muted-foreground'>
              仅在「显示免责声明」开启时输出；留空则使用系统内置文案。
            </p>
          </div>
        </PageCard>

        <PageCard className='p-5'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            导出设置
          </h2>
          <div className='mt-4 grid gap-2'>
            <Label>默认导出格式</Label>
            <RadioGroup
              className='flex flex-wrap items-center gap-4'
              value={form.defaultExportFormat}
              onValueChange={(value) =>
                update('defaultExportFormat', value as ReportExportFormat)
              }
            >
              {(['PDF', 'DOCX'] as const).map((format) => (
                <label
                  key={format}
                  className='flex items-center gap-2 text-sm text-foreground'
                >
                  <RadioGroupItem value={format} />
                  {REPORT_EXPORT_FORMAT_LABELS[format]}
                </label>
              ))}
            </RadioGroup>
          </div>
        </PageCard>

        <div className='flex flex-wrap items-center justify-end gap-2'>
          <Button
            disabled={mutation.isPending}
            variant='outline'
            onClick={() => window.location.reload()}
          >
            <RotateCcw />
            放弃修改
          </Button>
          <Button
            disabled={mutation.isPending || !canEdit}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? (
              <Loader2 className='animate-spin' />
            ) : (
              <Save />
            )}
            保存设置
          </Button>
        </div>
        {canEdit ? null : (
          <p className='text-right text-xs text-muted-foreground'>
            当前账号无 `system:report:settings` 权限，仅可查看设置。
          </p>
        )}
      </div>

      <PageCard className='h-fit p-5 xl:sticky xl:top-4'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='text-base leading-6 font-semibold text-foreground'>
            版式示意
          </h2>
          <Badge variant='outline'>非正式文件</Badge>
        </div>
        <p className='mt-1 text-xs text-muted-foreground'>
          {REPORT_SETTINGS_PREVIEW_NOTICE}
        </p>

        <article className='mt-3 grid gap-3 rounded-md border border-input bg-fill/40 px-4 py-4'>
          {form.headerText.trim() ? (
            <p className='border-b border-input pb-2 text-xs text-muted-foreground'>
              {form.headerText}
            </p>
          ) : null}
          <div className='grid justify-items-center gap-2 py-2'>
            {logoUrl ? (
              <img
                alt='企业 Logo'
                className='h-12 w-12 object-contain'
                src={logoUrl}
              />
            ) : null}
            <p className='text-center text-sm font-semibold text-foreground'>
              {form.coverTitle.trim() || REPORT_SETTINGS_COVER_FALLBACK}
            </p>
            {typeLabel ? (
              <p className='text-xs text-muted-foreground'>{typeLabel}</p>
            ) : null}
          </div>
          <PreviewSection
            placeholder='此处将输出热工计算过程。'
            title='计算过程'
            visible={form.showCalculationProcess}
          />
          <PreviewSection
            placeholder='此处将输出引用来源。'
            title='引用来源'
            visible={form.showSourceReferences}
          />
          {form.showDisclaimer ? (
            <div>
              <h3 className='text-xs font-semibold text-foreground'>免责声明</h3>
              <p className='mt-1 text-xs whitespace-pre-wrap text-muted-foreground'>
                {form.disclaimerText.trim() || '（未填写免责声明文案）'}
              </p>
            </div>
          ) : null}
          {form.footerText.trim() ? (
            <p className='border-t border-input pt-2 text-xs text-muted-foreground'>
              {form.footerText}
            </p>
          ) : null}
          <p className='text-right text-xs text-muted-foreground'>
            默认导出格式：
            {REPORT_EXPORT_FORMAT_LABELS[form.defaultExportFormat]}
          </p>
        </article>
      </PageCard>
    </div>
  )
}

function PreviewSection({
  title,
  placeholder,
  visible,
}: {
  title: string
  placeholder: string
  visible: boolean
}) {
  return (
    <div>
      <h3 className='text-xs font-semibold text-foreground'>{title}</h3>
      <p
        className={
          visible
            ? 'mt-1 text-xs text-muted-foreground'
            : 'mt-1 text-xs text-fg-tertiary'
        }
      >
        {visible ? placeholder : REPORT_SETTINGS_SECTION_HIDDEN_HINT}
      </p>
    </div>
  )
}

function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className='flex items-start justify-between gap-4 rounded-md border border-input px-3 py-2'>
      <div className='min-w-0'>
        <p className='text-sm font-medium text-foreground'>{label}</p>
        <p className='mt-0.5 text-xs text-muted-foreground'>{description}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

export default ReportSettingsPage
