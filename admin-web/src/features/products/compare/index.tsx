import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  compareVicpWithTraditional,
  fetchCatalogProducts,
  fetchKnowledgeProductCandidates,
  type CompareSourceItem,
  type VicpVsTraditionalResult,
} from '@/api/modules/catalog-products'
import { BusinessError, HttpRequestError } from '@/types/error'
import { cn } from '@/lib/utils'
import { MultiSelect, type MultiSelectOption } from '@/components/form/multi-select'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const MAX_VICP = 9

/** 传统材料固定 5 种，与客户手里的对比表同一套 */
const TRADITIONAL_MATERIALS = [
  { id: 'trad-rock-wool', name: '岩棉板' },
  { id: 'trad-g-phenolic', name: '热固复合聚苯板（G型）' },
  { id: 'trad-geps', name: '石墨模塑聚苯板（GEPS）' },
  { id: 'trad-xps', name: '挤塑聚苯板（XPS）' },
  { id: 'trad-pu', name: '硬泡聚氨酯保温板' },
]

/** 单个下拉里塞两套来源，值上带前缀区分，提交时再拆回 source + id */
const PRODUCT_PREFIX = 'PRODUCT:'
const KNOWLEDGE_PREFIX = 'KNOWLEDGE:'

function splitSourceValue(value: string): CompareSourceItem | null {
  if (value.startsWith(PRODUCT_PREFIX)) {
    const id = value.slice(PRODUCT_PREFIX.length)
    return id ? { source: 'PRODUCT', id } : null
  }
  if (value.startsWith(KNOWLEDGE_PREFIX)) {
    const id = value.slice(KNOWLEDGE_PREFIX.length)
    return id ? { source: 'KNOWLEDGE', id } : null
  }
  return null
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function SourceBadge({ source }: { source: 'PRODUCT' | 'KNOWLEDGE' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[11px] leading-4',
        source === 'PRODUCT' ? 'bg-fill text-fg-secondary' : 'bg-info-soft text-info'
      )}
    >
      {source === 'PRODUCT' ? '产品' : '图集'}
    </span>
  )
}

export function ProductComparePage() {
  const [targetK, setTargetK] = useState('0.30')
  /** 统一成一列：值形如 `PRODUCT:<id>` / `KNOWLEDGE:<id>` */
  const [vicpValues, setVicpValues] = useState<string[]>([])
  const [materialIds, setMaterialIds] = useState<string[]>(
    TRADITIONAL_MATERIALS.map((item) => item.id)
  )
  const [result, setResult] = useState<VicpVsTraditionalResult | null>(null)

  const productsQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchCatalogProducts({ page: 1, pageSize: 100, status: 'ACTIVE' }, signal),
    queryKey: ['catalog-products-active'],
  })
  const knowledgeQuery = useQuery({
    queryFn: () => fetchKnowledgeProductCandidates(),
    queryKey: ['knowledge-product-candidates'],
  })

  // `?? []` 每次渲染都会产生新数组，包一层 useMemo 免得下面的选项列表跟着重算
  const products = useMemo(() => productsQuery.data?.items ?? [], [productsQuery.data])
  const knowledgeItems = useMemo(() => knowledgeQuery.data?.items ?? [], [knowledgeQuery.data])

  /**
   * 客户眼里的「VICP 产品」就是一个东西：产品管理里登记的产品，或者图集里的构造档位。
   * 以前拆成两个下拉，客户得先判断自己要找的东西属于哪一套数据——那是我方内部划分，不该让客户承担。
   *
   * 只写名字不够用：产品重名时两行长得一模一样，图集里同一个构造编号在 10 页上都出现，
   * 光写「外墙A1-3 · 40mm」客户根本不知道选的是哪一页、K 是多少。所以把能区分的参数直接带上。
   */
  const vicpOptions = useMemo<MultiSelectOption[]>(() => {
    const productOptions = products.map((item) => {
      const params = [
        item.thermalConductivity != null ? `λ=${item.thermalConductivity}` : null,
        item.thicknessOptionsMm?.length ? `${item.thicknessOptionsMm.join('/')}mm` : null,
      ].filter(Boolean)
      return {
        value: `${PRODUCT_PREFIX}${item.id}`,
        label: params.length ? `${item.name} · ${params.join(' · ')}` : item.name,
        group: '产品管理',
      }
    })
    // 参数也一样的重复记录，只能靠内部编号区分——顺便让客户看见「这里有两条一样的」
    const seen = new Map<string, number>()
    for (const option of productOptions) {
      seen.set(option.label, (seen.get(option.label) ?? 0) + 1)
    }
    for (const option of productOptions) {
      if ((seen.get(option.label) ?? 0) > 1) {
        option.label = `${option.label} · #${option.value.slice(PRODUCT_PREFIX.length, PRODUCT_PREFIX.length + 4)}`
      }
    }

    /**
     * 图集候选是「一页 × 一套构造 × 一个厚度档」，全量两千条：同一个「外墙A1-3」在 10 页上都出现，
     * 每页又有 7~10 个厚度档。列成两千行客户没法选，而且对比本来就是「按目标 K 找达标的最薄档」，
     * 厚度不该在这里挑。所以按「页 + 构造」收成一条，厚度压成区间写进说明。
     */
    const systems = new Map<string, { code: string, page: string | null, thickness: number[], kValues: number[], value: string }>()
    for (const item of knowledgeItems) {
      const key = `${item.pageId}:${item.systemIndex ?? 0}`
      const existing = systems.get(key)
      if (existing) {
        existing.thickness.push(item.thicknessMm)
        if (item.kValue != null) {
          existing.kValues.push(item.kValue)
        }
        continue
      }
      systems.set(key, {
        code: item.constructionCode?.trim() || item.systemName,
        page: item.pageLabel,
        thickness: [item.thicknessMm],
        kValues: item.kValue != null ? [item.kValue] : [],
        value: `${KNOWLEDGE_PREFIX}${item.id}`,
      })
    }

    const knowledgeOptions = [...systems.values()].map((system) => {
      const minThickness = Math.min(...system.thickness)
      const maxThickness = Math.max(...system.thickness)
      const range = minThickness === maxThickness ? `${minThickness}mm` : `${minThickness}~${maxThickness}mm`
      const parts = [system.code, range]
      if (system.kValues.length) {
        parts.push(`K ${Math.min(...system.kValues)}~${Math.max(...system.kValues)}`)
      }
      if (system.page) {
        parts.push(`第${system.page}页`)
      }
      return { value: system.value, label: parts.join(' · '), group: '图集知识库' }
    })
    return [...productOptions, ...knowledgeOptions]
  }, [products, knowledgeItems])

  const vicpSources = useMemo<CompareSourceItem[]>(
    () => vicpValues.map(splitSourceValue).filter((item): item is CompareSourceItem => item !== null),
    [vicpValues]
  )

  const compareMutation = useMutation({
    mutationFn: () =>
      compareVicpWithTraditional({
        targetK: Number(targetK),
        vicpSources,
        materialIds,
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: (data) => setResult(data),
  })

  const runCompare = () => {
    const value = Number(targetK)
    if (!Number.isFinite(value) || value <= 0) {
      toast.warning('请先填一个大于 0 的目标传热系数')
      return
    }
    if (!vicpSources.length) {
      toast.warning('请先选择要对比的 VICP 产品')
      return
    }
    if (!materialIds.length) {
      toast.warning('至少保留一种传统材料')
      return
    }
    compareMutation.mutate()
  }

  return (
    <Page>
      <PageHeader
        title='产品对比'
        description='左边是我们的 VICP 产品，右边是岩棉板、XPS 这些传统材料，比同一个目标 K 下各自要多厚。'
      />

      <PageCard className='grid gap-4 p-4'>
        {/* 第一行：对比条件（比到什么 K、跟哪些传统材料比）；第二行：对比对象，单独占一行，标签才读得下 */}
        <div className='grid gap-4 sm:grid-cols-[160px_1fr]'>
          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>目标 K</span>
            <Input
              inputMode='decimal'
              placeholder='例如 0.30'
              value={targetK}
              onChange={(event) => {
                setTargetK(event.target.value)
                setResult(null)
              }}
            />
            <span className='text-xs text-muted-foreground'>单位 W/(m²·K)</span>
          </div>
          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>传统材料</span>
            <MultiSelect
              emptyText='没有可选材料'
              max={TRADITIONAL_MATERIALS.length}
              options={TRADITIONAL_MATERIALS.map((item) => ({ label: item.name, value: item.id }))}
              placeholder='选择要对比的传统材料'
              value={materialIds}
              onChange={(next) => {
                setMaterialIds(next)
                setResult(null)
              }}
            />
          </div>
        </div>

        <div className='grid gap-1.5 border-t border-split pt-3'>
          <span className='text-sm leading-5 font-medium text-foreground'>VICP 产品</span>
          <MultiSelect
            emptyText={
              productsQuery.isLoading || knowledgeQuery.isLoading
                ? '正在读取产品与图集…'
                : '还没有可对比的 VICP 产品'
            }
            loading={productsQuery.isLoading || knowledgeQuery.isLoading}
            max={MAX_VICP}
            options={vicpOptions}
            placeholder='选择产品管理里的产品或图集构造，可多选'
            value={vicpValues}
            onChange={(next) => {
              setVicpValues(next)
              setResult(null)
            }}
          />
        </div>

        <div className='flex flex-wrap items-center justify-between gap-3 border-t border-split pt-3'>
          <span className='text-xs text-muted-foreground'>
            产品与图集构造在同一个下拉里，每个方案单独出一张对比表；VICP 取图集里达标的最薄档，传统材料按同一基准热阻反算厚度。
          </span>
          <Button disabled={compareMutation.isPending} onClick={runCompare}>
            {compareMutation.isPending && <Loader2 className='animate-spin' />}
            开始对比
          </Button>
        </div>

        {(productsQuery.isError || knowledgeQuery.isError) && (
          <p className='text-sm text-destructive'>
            选项加载失败：{errorMessage(productsQuery.error ?? knowledgeQuery.error)}
          </p>
        )}
      </PageCard>

      {result?.tables.map((table) => (
        <PageCard key={table.vicp.key} className='overflow-hidden p-0'>
          <header className='border-b border-split px-4 py-3'>
            <h2 className='flex items-center gap-2 text-sm leading-5 font-semibold text-foreground'>
              <SourceBadge source={table.vicp.source} />
              {table.vicp.title}
              {table.vicp.subtitle && (
                <span className='text-xs font-normal text-muted-foreground'>
                  {table.vicp.subtitle}
                </span>
              )}
            </h2>
            <p className='mt-1 text-xs text-muted-foreground'>
              目标 K={result.targetK} 时，VICP 需 {table.vicp.thicknessMm ?? '—'}mm
              {table.vicp.kValue != null && `（实际 K=${table.vicp.kValue}）`}
              {table.vicp.lambda != null && `，λ=${table.vicp.lambda}`}
              {table.vicp.alpha != null && `，α=${table.vicp.alpha}`}
              {table.vicp.grade && `，防火 ${table.vicp.grade}`}
              {table.vicp.estimated && '（厚度为估算）'}
            </p>
            {table.vicp.warnings.map((warning) => (
              <p key={warning} className='mt-1 text-xs text-warning'>
                {warning}
              </p>
            ))}
          </header>
          <div className='overflow-x-auto'>
            <Table className='min-w-2xl'>
              <TableHeader>
                <TableRow>
                  <TableHead className='w-56'>对比材料</TableHead>
                  <TableHead>同目标所需厚度</TableHead>
                  <TableHead>相对 VICP</TableHead>
                  <TableHead>导热系数 W/(m·K)</TableHead>
                  <TableHead>燃烧性能</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className='bg-fill/60'>
                  <TableCell className='font-medium'>VICP（{table.vicp.title}）</TableCell>
                  <TableCell className='font-medium'>
                    {table.vicp.thicknessMm ?? '—'} mm
                  </TableCell>
                  <TableCell>基准（1×）</TableCell>
                  <TableCell>{table.vicp.lambda ?? '—'}</TableCell>
                  <TableCell>{table.vicp.grade ?? '—'}</TableCell>
                </TableRow>
                {table.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className='font-medium'>{row.name}</TableCell>
                    <TableCell>{row.thicknessMm} mm</TableCell>
                    <TableCell>{row.ratio != null ? `${row.ratio}×` : '—'}</TableCell>
                    <TableCell>{row.lambda}</TableCell>
                    <TableCell>{row.grade}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </PageCard>
      ))}

      {result && result.notes.length > 0 && (
        <PageCard className='grid gap-2 p-4'>
          <h2 className='text-sm leading-5 font-semibold text-foreground'>说明</h2>
          <ul className='grid list-disc gap-1 ps-5 text-sm text-muted-foreground'>
            {result.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </PageCard>
      )}
    </Page>
  )
}

export default ProductComparePage
