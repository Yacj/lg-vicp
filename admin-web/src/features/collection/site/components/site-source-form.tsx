import { useState } from 'react'
import { z } from 'zod'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import type { SiteCollectionFrequency, SiteTask } from '@/types/collection'
import { BusinessError, HttpRequestError } from '@/types/error'
import { ChevronDown, Loader2, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { createSiteTask, updateSiteTask } from '@/api/modules/collection'
import {
  buildSkillMarkdown,
  readSkillDraft,
  siteFrequencyOptions,
} from '@/lib/collection'
import { cn } from '@/lib/utils'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const HTTP_URL = /^https?:\/\/[^\s]+$/i

const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '请输入数据源名称')
      .max(160, '名称不超过 160 个字符'),
    sourceUrl: z
      .string()
      .trim()
      .min(1, '请输入网站地址')
      .max(2000, '地址不超过 2000 个字符')
      .refine(
        (value) => HTTP_URL.test(value),
        '请输入以 http:// 或 https:// 开头的完整地址'
      ),
    keywords: z.array(z.string()),
    labels: z.array(z.string()),
    includes: z.array(z.string()),
    ignores: z.array(z.string()),
    markdown: z.string().max(20_000, 'Skills 原文不超过 20000 个字符'),
    advanced: z.boolean(),
    pagination: z
      .string()
      .trim()
      .max(500, '分页地址不超过 500 个字符')
      .refine(
        (value) => !value || value.includes('{page}'),
        '分页地址需包含 {page} 占位符'
      ),
    maxListPages: z
      .string()
      .trim()
      .regex(/^\d*$/, '页数需为整数')
      .refine(
        (value) => !value || (Number(value) >= 1 && Number(value) <= 50),
        '页数范围 1–50'
      ),
    contentHint: z
      .string()
      .trim()
      .max(120, '正文容器不超过 120 个字符')
      .refine(
        (value) => !value || /^[#.][A-Za-z0-9_-]+$/.test(value),
        '只支持 #id 或 .class，如 #crgg'
      ),
    frequency: z.enum(['DAILY', 'WEEKLY', 'MANUAL']),
    remark: z.string().trim().max(1000, '备注不超过 1000 个字符'),
    enabled: z.boolean(),
    aiSummary: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.advanced) {
      if (!values.markdown.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['markdown'],
          message: 'Skills 原文不能为空',
        })
      }
      return
    }
    if (values.keywords.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['keywords'],
        message: '至少添加一个关键词，否则无法判断哪些页面要采集',
      })
    }
  })

type Values = z.infer<typeof schema>

function emptyValues(): Values {
  return {
    name: '',
    sourceUrl: '',
    keywords: [],
    labels: [],
    includes: [],
    ignores: [],
    markdown: '',
    advanced: false,
    pagination: '',
    maxListPages: '3',
    contentHint: '',
    frequency: 'MANUAL',
    remark: '',
    enabled: true,
    aiSummary: false,
  }
}

function toValues(task: SiteTask): Values {
  const draft = readSkillDraft(task.skillMarkdown)
  return {
    name: task.name,
    sourceUrl: task.sourceUrl,
    keywords: draft.keywords,
    labels: draft.labelKeywords ?? [],
    includes: draft.includePatterns,
    ignores: draft.ignorePatterns,
    markdown: task.skillMarkdown,
    advanced:
      draft.keywords.length === 0 && task.skillMarkdown.trim().length > 0,
    pagination: draft.paginationTemplate ?? '',
    maxListPages: draft.maxListPages ? String(draft.maxListPages) : '3',
    contentHint: draft.contentHint ?? '',
    frequency: task.frequency ?? 'MANUAL',
    remark: task.remark ?? '',
    enabled: task.enabled,
    aiSummary: task.aiSummaryEnabled,
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

type SiteSourceFormProps = {
  task: SiteTask | null
  onCancel: () => void
  onSaved: () => Promise<void> | void
}

/** 数据源表单：名称 / 地址 / skills 关键词 / 采集频率 / 启用 */
export function SiteSourceForm({
  task,
  onCancel,
  onSaved,
}: SiteSourceFormProps) {
  const [submitting, setSubmitting] = useState(false)
  // 已经配过链接规则/翻页/正文的数据源默认展开，新建时收起，避免一屏塞满术语
  const [showAdvanced, setShowAdvanced] = useState(() => {
    if (!task) return false
    const draft = readSkillDraft(task.skillMarkdown)
    return Boolean(
      draft.paginationTemplate ||
      draft.contentHint ||
      draft.includePatterns.length > 0 ||
      draft.ignorePatterns.length > 0
    )
  })

  const form = useForm<Values>({
    defaultValues: task ? toValues(task) : emptyValues(),
    resolver: zodResolver(schema),
  })

  const advanced = useWatch({ control: form.control, name: 'advanced' })

  const toggleAdvanced = () => {
    if (advanced) {
      // 原文 → 表单：按后端同口径读回，读不到就把关键词留空让用户补
      const draft = readSkillDraft(form.getValues('markdown'))
      form.setValue('keywords', draft.keywords)
      form.setValue('labels', draft.labelKeywords ?? [])
      form.setValue('includes', draft.includePatterns)
      form.setValue('ignores', draft.ignorePatterns)
      form.setValue('pagination', draft.paginationTemplate ?? '')
      form.setValue(
        'maxListPages',
        draft.maxListPages ? String(draft.maxListPages) : '3'
      )
      form.setValue('contentHint', draft.contentHint ?? '')
      form.setValue('advanced', false)
      return
    }
    // 表单 → 原文：把当前标签生成一版，用户可直接改
    form.setValue(
      'markdown',
      buildSkillMarkdown({
        keywords: form.getValues('keywords'),
        labelKeywords: form.getValues('labels'),
        includePatterns: form.getValues('includes'),
        ignorePatterns: form.getValues('ignores'),
        paginationTemplate: form.getValues('pagination') || null,
        maxListPages: form.getValues('maxListPages')
          ? Number(form.getValues('maxListPages'))
          : null,
        contentHint: form.getValues('contentHint') || null,
      })
    )
    form.setValue('advanced', true)
  }

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const skillMarkdown = values.advanced
        ? values.markdown.trim()
        : buildSkillMarkdown({
            keywords: values.keywords,
            labelKeywords: values.labels,
            includePatterns: values.includes,
            ignorePatterns: values.ignores,
            paginationTemplate: values.pagination || null,
            maxListPages: values.maxListPages
              ? Number(values.maxListPages)
              : null,
            contentHint: values.contentHint || null,
          })
      const remark = values.remark.trim()
      const base = {
        name: values.name.trim(),
        sourceUrl: values.sourceUrl.trim(),
        skillMarkdown,
        enabled: values.enabled,
        aiSummaryEnabled: values.aiSummary,
        frequency: values.frequency,
      }
      // 新建接口的 remark 是 optional 而非 nullable：传 null 会被判 400，空备注必须省略；
      // 更新接口两者都允许，空串传 null 才能把已有备注清空。
      return task
        ? updateSiteTask(task.id, { ...base, remark: remark || null })
        : createSiteTask({
            ...base,
            ...(remark ? { remark } : {}),
          })
    },
    onError: (error) => {
      setSubmitting(false)
      toast.error(errorMessage(error))
    },
    onSuccess: async () => {
      setSubmitting(false)
      toast.success(
        task ? '数据源已保存' : '数据源已创建，可点「立即采集」开始'
      )
      await onSaved()
    },
  })

  const submit = form.handleSubmit((values) => {
    setSubmitting(true)
    mutation.mutate(values)
  })

  const pending = submitting || mutation.isPending

  return (
    <Form {...form}>
      <form className='flex min-h-0 flex-1 flex-col' onSubmit={submit}>
        <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4'>
          <FormField
            control={form.control}
            name='name'
            render={({ field }) => (
              <FormItem>
                <FormLabel>网站名称</FormLabel>
                <FormControl>
                  <Input
                    autoComplete='off'
                    placeholder='如：芜湖市公共资源交易中心'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='sourceUrl'
            render={({ field }) => (
              <FormItem>
                <FormLabel>网站地址</FormLabel>
                <FormControl>
                  <Input
                    autoComplete='off'
                    placeholder='https://example.com/notices'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='keywords'
            render={({ field }) => (
              <FormItem>
                <FormLabel>关注关键词</FormLabel>
                <TagInput
                  ariaLabel='采集关键词'
                  placeholder='输入关键词后回车，如：土地'
                  value={field.value}
                  onChange={field.onChange}
                />
                <FormDescription>
                  页面里出现其中任意一个词，这条公告就会被采集
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='labels'
            render={({ field }) => (
              <FormItem>
                <FormLabel>想额外提取的信息（选填）</FormLabel>
                <TagInput
                  ariaLabel='标注词'
                  placeholder='如：土地位置、土地用途'
                  value={field.value}
                  onChange={field.onChange}
                />
                <FormDescription>
                  正文里找到就标在记录上，没找到也不影响采集
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          {advanced ? (
            <FormField
              control={form.control}
              name='markdown'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>采集规则原文</FormLabel>
                  <FormControl>
                    <Textarea
                      className='min-h-40 font-mono text-xs'
                      placeholder={
                        '关键词：土地、出让\n抓取：/tdsyq/newDetail\n分页：/kyqcr/list?currentPage={page}\n页数：3\n正文：#crgg'
                      }
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    按固定格式书写，系统只解析不执行
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          ) : (
            <div className='rounded-md border'>
              <button
                className='flex w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium'
                type='button'
                onClick={() => setShowAdvanced((prev) => !prev)}
              >
                <span className='flex flex-wrap items-center gap-x-2'>
                  高级设置
                  <span className='text-xs font-normal text-fg-tertiary'>
                    选填 · 只抓某类链接、翻页、正文范围
                  </span>
                </span>
                <ChevronDown
                  className={cn(
                    'size-3 shrink-0 transition-transform',
                    showAdvanced && 'rotate-180'
                  )}
                />
              </button>

              {showAdvanced ? (
                <div className='grid gap-3.5 border-t border-split px-3 py-3'>
                  <div className='grid gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='includes'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>只看这类链接</FormLabel>
                          <TagInput
                            ariaLabel='抓取范围'
                            placeholder='/kyqcr/'
                            value={field.value}
                            onChange={field.onChange}
                          />
                          <FormDescription>
                            填网址里的一段，避免跑到别的栏目去
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='ignores'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>这些链接不要</FormLabel>
                          <TagInput
                            ariaLabel='忽略规则'
                            placeholder='/login'
                            value={field.value}
                            onChange={field.onChange}
                          />
                          <FormDescription>比如登录页、跳转页</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <div className='grid gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='pagination'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>翻页地址</FormLabel>
                          <FormControl>
                            <Input
                              autoComplete='off'
                              placeholder='/kyqcr/list?currentPage={page}'
                              {...field}
                            />
                          </FormControl>
                          <FormDescription>
                            列表页不会翻页时才要填，用 {'{page}'} 代表页码
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='maxListPages'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>翻到第几页</FormLabel>
                          <FormControl>
                            <Input
                              inputMode='numeric'
                              placeholder='3'
                              {...field}
                            />
                          </FormControl>
                          <FormDescription>最多 50 页</FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <FormField
                    control={form.control}
                    name='contentHint'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>正文范围</FormLabel>
                        <FormControl>
                          <Input
                            autoComplete='off'
                            placeholder='#crgg'
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          只取页面的这一块当正文，避免混进导航和页脚
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              ) : null}
            </div>
          )}

          <Button
            className='w-fit'
            size='inline'
            type='button'
            variant='link'
            onClick={toggleAdvanced}
          >
            {advanced ? '用表单填写' : '直接编辑原文'}
          </Button>

          <FormField
            control={form.control}
            name='frequency'
            render={({ field }) => (
              <FormItem className='sm:max-w-xs'>
                <FormLabel>采集频率</FormLabel>
                <Select
                  items={siteFrequencyOptions}
                  value={field.value}
                  onValueChange={(next) =>
                    field.onChange(next as SiteCollectionFrequency)
                  }
                >
                  <FormControl>
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {siteFrequencyOptions.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <FormItem className='flex items-center justify-between gap-4 rounded-md border px-3 py-2'>
                <div className='space-y-0.5'>
                  <FormLabel className='m-0'>启用该数据源</FormLabel>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='aiSummary'
            render={({ field }) => (
              <FormItem className='flex items-center justify-between gap-4 rounded-md border px-3 py-2'>
                <div className='space-y-0.5'>
                  <FormLabel className='m-0'>AI 识别摘要</FormLabel>
                  <FormDescription>
                    开启后每条记录由模型写摘要，并列出关键词命中的信息；会消耗模型额度
                  </FormDescription>
                </div>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='remark'
            render={({ field }) => (
              <FormItem>
                <FormLabel>备注</FormLabel>
                <FormControl>
                  <Textarea placeholder='选填' rows={2} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className='flex justify-end gap-2 border-t border-split px-4 py-3'>
          <Button
            disabled={pending}
            type='button'
            variant='outline'
            onClick={onCancel}
          >
            取消
          </Button>
          <Button disabled={pending} type='submit'>
            {pending ? <Loader2 className='animate-spin' /> : null}
            保存
          </Button>
        </div>
      </form>
    </Form>
  )
}

/** 关键词/规则标签输入：回车或点「添加」入列，逐项可删 */
function TagInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder: string
  ariaLabel: string
}) {
  const [draft, setDraft] = useState('')

  const add = () => {
    const next = draft.trim()
    if (!next) return
    if (!value.includes(next)) onChange([...value, next])
    setDraft('')
  }

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex gap-2'>
        <Input
          aria-label={ariaLabel}
          className='flex-1'
          placeholder={placeholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            add()
          }}
        />
        <Button type='button' variant='outline' onClick={add}>
          <Plus />
          添加
        </Button>
      </div>
      {value.length > 0 ? (
        <div className='flex flex-wrap items-center gap-1.5'>
          {value.map((item) => (
            <span
              className='inline-flex items-center gap-1 rounded-sm bg-fill px-1.5 py-0.5 text-xs text-foreground'
              key={item}
            >
              {item}
              <button
                aria-label={`移除 ${item}`}
                className='text-muted-foreground hover:text-foreground'
                type='button'
                onClick={() =>
                  onChange(value.filter((current) => current !== item))
                }
              >
                <X className='size-3' />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}
