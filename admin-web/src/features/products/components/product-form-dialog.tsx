import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  createCatalogProduct,
  updateCatalogProduct,
} from '@/api/modules/catalog-products'
import { fetchDictionaries, fetchDictionaryItems } from '@/api/modules/system-org'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  CatalogProduct,
  CatalogProductInput,
  CatalogProductSpecClass,
  CatalogProductStatus,
} from '@/types/catalog-product'
import { normalizeThicknessOptions } from '@/lib/catalog-product'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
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

/** 空值用 `none` 作下拉哨兵：Base UI Select 不认空字符串选项 */
const SPEC_CLASS_ITEMS: readonly { label: string; value: string }[] = [
  { label: '未指定', value: 'none' },
  { label: 'I型', value: 'I' },
  { label: 'II型', value: 'II' },
  { label: 'III型', value: 'III' },
]

const numericText = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === '' || (!Number.isNaN(Number(value)) && Number(value) >= 0),
    '请输入不小于 0 的数字'
  )

const schema = z.object({
  correctionFactor: numericText,
  name: z
    .string()
    .trim()
    .min(1, '请输入产品名称')
    .max(160, '产品名称不超过 160 个字符'),
  productType: z.string().trim().max(80, '产品类型不超过 80 个字符'),
  specClass: z.enum(['', 'I', 'II', 'III']),
  status: z.enum(['ACTIVE', 'DISABLED']),
  summary: z.string().trim().max(2000, '简介不超过 2000 个字符'),
  thermalConductivity: numericText,
  productCategory: z.enum(['VICP', 'TRADITIONAL', 'OTHER']),
  recordType: z.enum(['PRODUCT', 'MATERIAL_REFERENCE']),
  lambdaMode: z.enum(['SINGLE', 'MAX', 'RANGE']),
  lambdaMax: numericText,
  combustionGradeCode: z.string().trim().max(16),
  combustionGradeStandard: z.string().trim().max(80),
  sourceText: z.string().trim().max(500),
  recommendable: z.boolean(),
})

type Values = z.infer<typeof schema>

function toValues(product: CatalogProduct | null): Values {
  return {
    correctionFactor:
      product?.correctionFactor === null || product?.correctionFactor === undefined
        ? ''
        : String(product.correctionFactor),
    name: product?.name ?? '',
    productType: product?.productType ?? '',
    specClass: product?.specClass ?? '',
    status: product?.status ?? 'ACTIVE',
    summary: product?.summary ?? '',
    thermalConductivity:
      product?.thermalConductivity === null ||
      product?.thermalConductivity === undefined
        ? ''
        : String(product.thermalConductivity),
    productCategory: product?.productCategory ?? 'OTHER',
    recordType: product?.recordType ?? 'PRODUCT',
    lambdaMode: product?.lambdaMode ?? 'SINGLE',
    lambdaMax: product?.lambdaMax == null ? '' : String(product.lambdaMax),
    combustionGradeCode: product?.combustionGradeCode ?? '',
    combustionGradeStandard: product?.combustionGradeStandard ?? '',
    sourceText: product?.sourceText ?? '',
    recommendable: product?.recordType === 'MATERIAL_REFERENCE' ? false : product?.recommendable ?? true,
  }
}

function toNumberOrNull(value: string): number | null {
  if (!value.trim()) {
    return null
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

interface ProductFormBodyProps {
  product: CatalogProduct | null
  pending: boolean
  onSubmit: (
    values: Values,
    extras: { thicknessOptions: number[] }
  ) => void
  onCancel: () => void
}

/**
 * 表单主体。用 `key={product?.id ?? 'new'}` 挂载，
 * 厚度标签随记录初始化，不走「打开弹窗 → effect 里 setState」。
 */
function ProductFormBody({
  product,
  pending,
  onSubmit,
  onCancel,
}: ProductFormBodyProps) {
  const form = useForm<Values>({
    defaultValues: toValues(product),
    resolver: zodResolver(schema),
  })

  const [thicknessOptions, setThicknessOptions] = useState<number[]>(() => [
    ...(product?.thicknessOptionsMm ?? []),
  ])
  const [thicknessInput, setThicknessInput] = useState('')
  const dictionariesQuery = useQuery({
    queryFn: ({ signal }) => fetchDictionaries(signal),
    queryKey: ['dictionaries'],
    staleTime: 5 * 60 * 1000,
  })
  const combustionDictionaryId = dictionariesQuery.data?.items.find(
    (item) => item.code === 'material_combustion_grade' && item.enabled
  )?.id
  const combustionQuery = useQuery({
    enabled: Boolean(combustionDictionaryId),
    queryFn: ({ signal }) => fetchDictionaryItems(combustionDictionaryId as string, signal),
    queryKey: ['dictionary-items', combustionDictionaryId],
    staleTime: 5 * 60 * 1000,
  })
  const combustionItems = (combustionQuery.data?.items ?? []).filter((item) => item.enabled)

  const addThickness = () => {
    const value = Number(thicknessInput)
    if (!Number.isFinite(value) || value <= 0) {
      toast.error('厚度必须为大于 0 的数字')
      return
    }
    setThicknessOptions((prev) => normalizeThicknessOptions([...prev, value]))
    setThicknessInput('')
  }

  return (
    <Form {...form}>
      <form
        className='grid gap-4'
        onSubmit={form.handleSubmit((values) =>
          onSubmit(values, { thicknessOptions })
        )}
      >
        <div className='grid gap-4 sm:grid-cols-2'>
          <FormField
            control={form.control}
            name='name'
            render={({ field }) => (
              <FormItem>
                <FormLabel>产品名称</FormLabel>
                <FormControl>
                  <Input autoComplete='off' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='productType'
            render={({ field }) => (
              <FormItem>
                <FormLabel>产品类型</FormLabel>
                <FormControl>
                  <Input autoComplete='off' placeholder='如保温材料' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className='grid gap-4 sm:grid-cols-3'>
          <FormField control={form.control} name='recordType' render={({ field }) => (
            <FormItem>
              <FormLabel>记录类型</FormLabel>
              <Select items={[{ label: '产品', value: 'PRODUCT' }, { label: '材料参考', value: 'MATERIAL_REFERENCE' }]} value={field.value} onValueChange={field.onChange}>
                <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                <SelectContent>
                  <SelectItem value='PRODUCT'>产品</SelectItem>
                  <SelectItem value='MATERIAL_REFERENCE'>材料参考（不进正式推荐）</SelectItem>
                </SelectContent>
              </Select>
            </FormItem>
          )} />
          <FormField control={form.control} name='lambdaMode' render={({ field }) => (
            <FormItem>
              <FormLabel>λ 形态</FormLabel>
              <Select items={[{ label: '单值', value: 'SINGLE' }, { label: '上限', value: 'MAX' }, { label: '区间', value: 'RANGE' }]} value={field.value} onValueChange={field.onChange}>
                <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                <SelectContent>
                  <SelectItem value='SINGLE'>单值</SelectItem>
                  <SelectItem value='MAX'>上限</SelectItem>
                  <SelectItem value='RANGE'>区间</SelectItem>
                </SelectContent>
              </Select>
            </FormItem>
          )} />
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <FormField control={form.control} name='combustionGradeCode' render={({ field }) => (
            <FormItem>
              <FormLabel>防火等级</FormLabel>
              <Select
                items={combustionItems.map((item) => ({ label: item.label, value: item.value }))}
                value={field.value || 'none'}
                onValueChange={(value) => field.onChange(value === 'none' ? '' : value)}
              >
                <FormControl><SelectTrigger className='w-full'><SelectValue placeholder='选择防火等级' /></SelectTrigger></FormControl>
                <SelectContent>
                  <SelectItem value='none'>未设置</SelectItem>
                  {combustionItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!combustionDictionaryId && !dictionariesQuery.isPending ? (
                <p className='text-xs text-muted-foreground'>字典 material_combustion_grade 还没有启用。</p>
              ) : null}
            </FormItem>
          )} />
          <FormField control={form.control} name='sourceText' render={({ field }) => (
            <FormItem><FormLabel>来源</FormLabel><FormControl><Input {...field} /></FormControl></FormItem>
          )} />
          <FormField control={form.control} name='recommendable' render={({ field }) => (
            <FormItem className='flex items-center justify-between rounded-md border px-3 py-2 sm:col-span-2'>
              <FormLabel>可推荐</FormLabel>
              <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} /></FormControl>
            </FormItem>
          )} />
        </div>

        <div className='grid gap-4 sm:grid-cols-3'>
          <FormField
            control={form.control}
            name='specClass'
            render={({ field }) => (
              <FormItem>
                <FormLabel>材料级别</FormLabel>
                <Select
                  items={SPEC_CLASS_ITEMS.map((item) => ({ ...item }))}
                  value={field.value || 'none'}
                  onValueChange={(value) =>
                    field.onChange(
                      value === 'none'
                        ? ''
                        : (value as CatalogProductSpecClass)
                    )
                  }
                >
                  <FormControl>
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {SPEC_CLASS_ITEMS.map((item) => (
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
            name='thermalConductivity'
            render={({ field }) => (
              <FormItem>
                <FormLabel>导热系数 λ</FormLabel>
                <FormControl>
                  <Input inputMode='decimal' placeholder='选填' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='correctionFactor'
            render={({ field }) => (
              <FormItem>
                <FormLabel>修正系数 α</FormLabel>
                <FormControl>
                  <Input inputMode='decimal' placeholder='选填' {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className='grid gap-2'>
          <Label>对比厚度（mm，可多个）</Label>
          <div className='flex gap-2'>
            <Input
              className='flex-1'
              placeholder='输入大于 0 的数值'
              value={thicknessInput}
              onChange={(event) => setThicknessInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addThickness()
                }
              }}
            />
            <Button type='button' variant='outline' onClick={addThickness}>
              <Plus />
              添加
            </Button>
          </div>
          <div className='flex min-h-8 flex-wrap items-center gap-1.5'>
            {thicknessOptions.length === 0 ? (
              <span className='text-xs text-muted-foreground'>
                暂无可选厚度
              </span>
            ) : (
              thicknessOptions.map((value) => (
                <span
                  className='inline-flex items-center gap-1 rounded-sm bg-fill px-1.5 py-0.5 text-xs text-foreground'
                  key={value}
                >
                  {value} mm
                  <button
                    aria-label={`移除 ${value} mm`}
                    className='text-muted-foreground hover:text-foreground'
                    type='button'
                    onClick={() =>
                      setThicknessOptions((prev) =>
                        prev.filter((item) => item !== value)
                      )
                    }
                  >
                    <X className='size-3' />
                  </button>
                </span>
              ))
            )}
          </div>
        </div>

        <FormField
          control={form.control}
          name='summary'
          render={({ field }) => (
            <FormItem>
              <FormLabel>简介</FormLabel>
              <FormControl>
                <Textarea placeholder='选填' rows={3} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name='status'
          render={({ field }) => (
            <FormItem className='flex items-center justify-between rounded-md border px-3 py-2'>
              <FormLabel className='m-0'>启用</FormLabel>
              <FormControl>
                <Switch
                  checked={field.value === 'ACTIVE'}
                  onCheckedChange={(checked) =>
                    field.onChange(
                      (checked ? 'ACTIVE' : 'DISABLED') as CatalogProductStatus
                    )
                  }
                />
              </FormControl>
            </FormItem>
          )}
        />

        <DialogFooter>
          <Button
            disabled={pending}
            type='button'
            variant='outline'
            onClick={onCancel}
          >
            取消
          </Button>
          <Button disabled={pending} type='submit'>
            {pending && <Loader2 className='animate-spin' />}
            保存
          </Button>
        </DialogFooter>
      </form>
    </Form>
  )
}

export interface ProductFormDialogProps {
  product: CatalogProduct | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ProductFormDialog({
  product,
  open,
  onOpenChange,
}: ProductFormDialogProps) {
  const queryClient = useQueryClient()
  // 关闭动画期间保留表单主体，避免容器先塌成标题栏高度再淡出
  const { present, onOpenChangeComplete } = useExitPresence(open)

  const mutation = useMutation({
    mutationFn: ({
      extras,
      values,
    }: {
      extras: { thicknessOptions: number[] }
      values: Values
    }) => {
      const input: CatalogProductInput = {
        correctionFactor: toNumberOrNull(values.correctionFactor),
        name: values.name,
        productType: values.productType || null,
        specClass: values.specClass || null,
        status: values.status,
        summary: values.summary || null,
        thermalConductivity: toNumberOrNull(values.thermalConductivity),
        thicknessOptionsMm: normalizeThicknessOptions(extras.thicknessOptions),
        productCategory: values.productCategory,
        recordType: values.recordType,
        lambdaMode: values.lambdaMode,
        lambdaMax: toNumberOrNull(values.lambdaMax),
        combustionGradeCode: values.combustionGradeCode || null,
        combustionGradeStandard: values.combustionGradeStandard || null,
        sourceText: values.sourceText || null,
        recommendable: values.recordType === 'MATERIAL_REFERENCE' ? false : values.recommendable,
        comparable: values.productCategory === 'TRADITIONAL',
      }
      return product
        ? updateCatalogProduct(product.id, input)
        : createCatalogProduct(input)
    },
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '操作失败，请稍后重试'
      )
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['catalog-products'] })
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DialogContent className='max-h-[calc(100svh-4rem)] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{product ? '编辑产品' : '新增产品'}</DialogTitle>
        </DialogHeader>
        {present ? (
          <ProductFormBody
            key={product?.id ?? 'new'}
            pending={mutation.isPending}
            product={product}
            onCancel={() => onOpenChange(false)}
            onSubmit={(values, extras) => mutation.mutate({ extras, values })}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
