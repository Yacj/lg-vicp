import { useEffect, useState } from 'react'
import { z } from 'zod'
import { format } from 'date-fns'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  COMPANY_LOGO_MAX_BYTES,
  COMPANY_PERMISSIONS,
  type CompanyProfile,
} from '@/types/company'
import { BusinessError, HttpRequestError } from '@/types/error'
import {
  AlertCircle,
  Building2,
  Globe2,
  Loader2,
  RotateCcw,
  Save,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchCompanyProfile,
  updateCompanyProfile,
} from '@/api/modules/company'
import { companyWebsiteHref } from '@/lib/company'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { FileUpload, type UploadedFile } from '@/components/upload'

const PROFILE_KEY = ['company-profile'] as const

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '请输入企业名称')
    .max(160, '企业名称不能超过 160 个字符'),
  shortName: z.string().trim().max(80, '企业简称不能超过 80 个字符'),
  website: z.string().trim().max(200, '企业官网不能超过 200 个字符'),
  description: z.string().trim().max(10000, '企业简介不能超过 10000 个字符'),
})

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return { description: '', name: '', shortName: '', website: '' }
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function toValues(profile: CompanyProfile): Values {
  return {
    description: profile.description ?? '',
    name: profile.name,
    shortName: profile.shortName ?? '',
    website: profile.website ?? '',
  }
}

/**
 * 企业简介：名称 / 简称 / Logo / 官网 / 简介。
 *
 * 保存后立即用于 APP「关于我们」与报告落款，不需要审核，
 * 因此页面只做必填与长度校验，不引入草稿态。
 */
export function CompanyProfilePage() {
  const { can } = usePermissions()
  const canEdit = can([COMPANY_PERMISSIONS.update])
  const queryClient = useQueryClient()

  // 只保存本次新上传的 Logo；未上传时沿用服务端的 logoFileId 与预览
  const [logoFiles, setLogoFiles] = useState<UploadedFile[]>([])

  const query = useQuery({
    queryFn: ({ signal }) => fetchCompanyProfile(signal),
    queryKey: PROFILE_KEY,
  })

  const profile = query.data

  const form = useForm<Values>({
    defaultValues: emptyValues(),
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (!profile) {
      return
    }
    form.reset(toValues(profile))
  }, [form, profile])

  const initialLogoId = profile?.logoFileId ?? null
  const savedLogoId = logoFiles[0]?.fileId ?? initialLogoId
  const logoSrc = logoFiles[0]?.previewUrl ?? profile?.logoPreviewUrl ?? null

  const mutation = useMutation({
    mutationFn: (values: Values) =>
      updateCompanyProfile({
        description: values.description.trim() || null,
        logoFileId: savedLogoId,
        name: values.name.trim(),
        shortName: values.shortName.trim() || null,
        website: values.website.trim() || null,
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: (next) => {
      queryClient.setQueryData(PROFILE_KEY, next)
      toast.success('企业信息已保存')
    },
  })

  const dirty = form.formState.isDirty || logoFiles.length > 0

  const submit = form.handleSubmit((values) => {
    if (!savedLogoId) {
      toast.error('请上传企业 Logo')
      return
    }
    mutation.mutate(values)
  })

  const reset = () => {
    if (!profile) {
      return
    }
    form.reset(toValues(profile))
    setLogoFiles([])
  }

  const watchedName = useWatch({ control: form.control, name: 'name' })
  const watchedShortName = useWatch({
    control: form.control,
    name: 'shortName',
  })
  const watchedWebsite = useWatch({ control: form.control, name: 'website' })
  const watchedDescription = useWatch({
    control: form.control,
    name: 'description',
  })
  const previewWebsite = companyWebsiteHref(watchedWebsite)

  return (
    <Page>
      <PageHeader
        title='企业简介'
        actions={
          canEdit ? (
            <>
              <Button
                disabled={!dirty || mutation.isPending}
                variant='outline'
                onClick={reset}
              >
                <RotateCcw />
                撤销修改
              </Button>
              <Button disabled={mutation.isPending} onClick={submit}>
                {mutation.isPending ? (
                  <Loader2 className='animate-spin' />
                ) : (
                  <Save />
                )}
                保存
              </Button>
            </>
          ) : null
        }
      />

      {query.isPending ? (
        <ProfileSkeleton />
      ) : query.isError || !profile ? (
        <PageCard className='flex flex-col items-center gap-2 px-6 py-16 text-center'>
          <AlertCircle className='size-8 text-destructive' />
          <p className='text-sm text-destructive'>企业信息加载失败</p>
          <p className='text-xs text-muted-foreground'>
            {errorMessage(query.error)}
          </p>
          <Button
            size='sm'
            variant='outline'
            onClick={() => void query.refetch()}
          >
            重试
          </Button>
        </PageCard>
      ) : (
        <div className='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
          <Form {...form}>
            <form className='grid gap-4' onSubmit={submit}>
              <PageCard className='p-4 lg:p-5'>
                <SectionTitle
                  description='填写对外展示的正式名称，报告与 APP 会原样引用。'
                  title='基本信息'
                />
                <div className='mt-4 grid gap-4 md:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='name'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>企业名称</FormLabel>
                        <FormControl>
                          <Input
                            disabled={!canEdit}
                            maxLength={160}
                            placeholder='请输入企业全称'
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='shortName'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>企业简称</FormLabel>
                        <FormControl>
                          <Input
                            disabled={!canEdit}
                            maxLength={80}
                            placeholder='选填，用于窄栏位展示'
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='website'
                    render={({ field }) => (
                      <FormItem className='md:col-span-2'>
                        <FormLabel>企业官网</FormLabel>
                        <FormControl>
                          <Input
                            disabled={!canEdit}
                            maxLength={200}
                            placeholder='example.com 或 https://example.com'
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          展示时自动补齐
                          https://，留空则「关于我们」不显示官网入口。
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </PageCard>

              <PageCard className='p-4 lg:p-5'>
                <SectionTitle
                  description='建议使用透明底 PNG，正方形，边长不小于 256px。'
                  title='品牌标识'
                />
                <div className='mt-4 flex flex-wrap items-start gap-5'>
                  <div className='relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-input bg-fill'>
                    {logoSrc ? (
                      <img
                        alt='企业 Logo'
                        className='size-full object-contain p-2'
                        src={logoSrc}
                      />
                    ) : (
                      <Building2 className='size-7 text-fg-tertiary' />
                    )}
                  </div>
                  <div className='grid min-w-0 flex-1 gap-2'>
                    <FileUpload
                      accept={['image/png', 'image/jpeg', 'image/svg+xml']}
                      disabled={!canEdit}
                      labels={{
                        select: logoFiles[0] ? '更换 Logo' : '上传 Logo',
                      }}
                      maxFiles={1}
                      maxSize={COMPANY_LOGO_MAX_BYTES}
                      multiple={false}
                      pollStatus={false}
                      title='企业 Logo'
                      value={logoFiles}
                      variant='button'
                      onChange={setLogoFiles}
                      onError={(file) =>
                        toast.error(file.error ?? 'Logo 上传失败')
                      }
                    />
                    <p className='text-xs leading-5 text-muted-foreground'>
                      支持 PNG / JPG / SVG，不超过
                      5MB。替换后需点右上角「保存」才会生效。
                    </p>
                  </div>
                </div>
              </PageCard>

              <PageCard className='p-4 lg:p-5'>
                <SectionTitle
                  description='讲述企业定位、业务范围与在建筑节能领域的积累，面向 C 端用户阅读。'
                  title='介绍文案'
                />
                <FormField
                  control={form.control}
                  name='description'
                  render={({ field }) => (
                    <FormItem className='mt-4'>
                      <div className='flex items-center justify-between gap-2'>
                        <FormLabel>简介正文</FormLabel>
                        <span className='text-xs text-muted-foreground tabular-nums'>
                          {field.value.length} / 10000
                        </span>
                      </div>
                      <FormControl>
                        <Textarea
                          className='min-h-40 leading-6'
                          disabled={!canEdit}
                          maxLength={10000}
                          placeholder='例如：专注建筑外墙保温与节能系统研发、生产与工程服务……'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </PageCard>
            </form>
          </Form>

          <div className='grid content-start gap-4'>
            <PageCard className='p-4 lg:p-5'>
              <SectionTitle
                description='C 端「关于我们」的展示效果'
                title='展示预览'
              />
              <div className='mt-4 flex items-start gap-3'>
                <div className='flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-input bg-fill'>
                  {logoSrc ? (
                    <img
                      alt=''
                      className='size-full object-contain p-1.5'
                      src={logoSrc}
                    />
                  ) : (
                    <Building2 className='size-6 text-fg-tertiary' />
                  )}
                </div>
                <div className='min-w-0'>
                  <p className='truncate text-sm leading-6 font-medium text-foreground'>
                    {watchedName || '企业名称'}
                  </p>
                  <div className='mt-1 flex flex-wrap items-center gap-2'>
                    {watchedShortName ? (
                      <Badge variant='secondary'>{watchedShortName}</Badge>
                    ) : null}
                    {previewWebsite ? (
                      <a
                        className='inline-flex items-center gap-1 text-xs text-info hover:underline'
                        href={previewWebsite}
                        rel='noreferrer noopener'
                        target='_blank'
                      >
                        <Globe2 className='size-3.5' />
                        官网
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
              <p className='mt-4 max-h-56 overflow-y-auto text-sm leading-6 whitespace-pre-line text-muted-foreground'>
                {watchedDescription || '暂未填写企业简介。'}
              </p>
            </PageCard>

            <PageCard className='p-4 lg:p-5'>
              <SectionTitle title='数据来源' />
              <dl className='mt-3 grid gap-2 text-sm'>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>最近保存</dt>
                  <dd className='text-foreground'>
                    {profile.updatedAt
                      ? formatDateTime(profile.updatedAt)
                      : '尚未保存'}
                  </dd>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>资质数量</dt>
                  <dd className='text-foreground tabular-nums'>
                    {profile.qualifications.length}
                  </dd>
                </div>
              </dl>
              <p className='mt-3 border-t border-split pt-3 text-xs leading-5 text-muted-foreground'>
                资质证书在「企业资质」页面单独维护，保存企业信息不会影响已上传的证书。
              </p>
            </PageCard>
          </div>
        </div>
      )}
    </Page>
  )
}

function SectionTitle({
  description,
  title,
}: {
  description?: string
  title: string
}) {
  return (
    <div className='min-w-0'>
      <h2 className='text-sm leading-6 font-medium text-foreground'>{title}</h2>
      {description ? (
        <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
          {description}
        </p>
      ) : null}
    </div>
  )
}

function ProfileSkeleton() {
  return (
    <div className='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
      <div className='grid gap-4'>
        {Array.from({ length: 3 }).map((_, index) => (
          <PageCard className='grid gap-3 p-5' key={index}>
            <Skeleton className='h-4 w-24' />
            <Skeleton className='h-8 w-full' />
            <Skeleton className='h-8 w-2/3' />
          </PageCard>
        ))}
      </div>
      <PageCard className='grid gap-3 p-5'>
        <Skeleton className='h-4 w-20' />
        <Skeleton className='h-14 w-14 rounded-md' />
        <Skeleton className='h-24 w-full' />
      </PageCard>
    </div>
  )
}

export default CompanyProfilePage
