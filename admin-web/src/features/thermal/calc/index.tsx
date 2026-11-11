import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Loader2, Play, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { fetchPublishedConstructionSchemeDetail, fetchPublishedConstructionSchemes } from '@/api/modules/construction'
import { fetchPublishedProductSpecs } from '@/api/modules/masterdata'
import { executeThermalCalc } from '@/api/modules/thermal'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { ThermalCalcExecution, ThermalCalcMode } from '@/types/thermal'
import {
  THERMAL_CALC_MODE_OPTIONS,
  THERMAL_LAYER_TYPE_LABELS,
  thermalCalcModeLabel,
} from '@/lib/thermal-calc'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { CalcResultPanel } from '../components/calc-result-panel'

const MODE_HINTS: Record<ThermalCalcMode, string> = {
  REFERENCE_TABLE:
    '读取已发布图集中与构造、规格、厚度完全一致的参考值；不插值、不重算。',
  EQUIVALENT: '',
  LAYERED:
    '逐层法：对应甲方热工表右侧「热阻分层计算」，产品拆成各层后逐层算热阻再汇总。厚度按芯材填。',
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

export function ThermalCalcPage() {
  const [mode, setMode] = useState<ThermalCalcMode>('REFERENCE_TABLE')
  const [schemeId, setSchemeId] = useState('')
  const [productSpecId, setProductSpecId] = useState('')
  const [thickness, setThickness] = useState('')
  const [execution, setExecution] = useState<ThermalCalcExecution | null>(null)
  const [stale, setStale] = useState(false)

  const schemesQuery = useQuery({
    queryFn: ({ signal }) => fetchPublishedConstructionSchemes({}, signal),
    queryKey: ['published-construction-schemes'],
    staleTime: 5 * 60 * 1000,
  })

  const specsQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchPublishedProductSpecs({ page: 1, pageSize: 200 }, signal),
    queryKey: ['published-product-specs'],
    staleTime: 5 * 60 * 1000,
  })

  const detailQuery = useQuery({
    enabled: Boolean(schemeId),
    queryFn: ({ signal }) =>
      fetchPublishedConstructionSchemeDetail(schemeId, signal),
    queryKey: ['published-construction-scheme', schemeId],
  })

  const schemes = useMemo(
    () => schemesQuery.data?.items ?? [],
    [schemesQuery.data]
  )
  const specs = useMemo(() => specsQuery.data?.items ?? [], [specsQuery.data])
  const detail = detailQuery.data ?? null
  /** 后端详情缺字段时按空数组降级，避免整页崩在渲染期 */
  const productOptions = useMemo(
    () => detail?.productOptions ?? [],
    [detail]
  )
  const detailLayers = useMemo(() => detail?.layers ?? [], [detail])

  const schemeNames = useMemo(
    () => new Map(schemes.map((item) => [item.id, item.name])),
    [schemes]
  )

  const optionsError = [
    schemesQuery.isError
      ? `构造方案加载失败：${errorMessage(schemesQuery.error)}`
      : null,
    specsQuery.isError
      ? `产品规格加载失败：${errorMessage(specsQuery.error)}`
      : null,
    detailQuery.isError
      ? `构造详情加载失败：${errorMessage(detailQuery.error)}`
      : null,
  ].filter((item): item is string => Boolean(item))

  const allowedSpecIds = useMemo(
    () => new Set(productOptions.map((item) => item.productSpecId)),
    [productOptions]
  )

  const specOptions = specs
    .filter((item) => allowedSpecIds.has(item.id))
    .map((item) => ({
      label: `${item.seriesName || item.specCode} ${item.thicknessMm}mm`,
      value: item.id,
    }))

  /** 方案只绑定一个规格时直接带出，客户视角就是「这个构造只有一种产品」 */
  const singleOptionSpecId =
    productOptions.length === 1 ? (productOptions[0]?.productSpecId ?? '') : ''
  const effectiveSpecId = productSpecId || singleOptionSpecId

  const selectedOption =
    productOptions.find((item) => item.productSpecId === effectiveSpecId) ??
    null

  const selectedSpec = specs.find((item) => item.id === effectiveSpecId) ?? null

  /** 未手动改过厚度时按当前口径带出默认值（逐层取方案下限，其余取规格档案厚度） */
  const fallbackThickness = selectedOption
    ? String(
        mode === 'LAYERED'
          ? selectedOption.minThickness
          : (selectedSpec?.thicknessMm ??
              selectedOption.defaultThickness ??
              selectedOption.minThickness)
      )
    : ''
  const thicknessValue = thickness || fallbackThickness

  const thicknessLabel = mode === 'LAYERED' ? '芯材厚度 (mm)' : '产品厚度 (mm)'

  const mutation = useMutation({
    mutationFn: (payload: {
      mode: ThermalCalcMode
      schemeId: string
      productSpecId: string
      thicknessMm: number
    }) =>
      executeThermalCalc({
        ...payload,
        ...(mode === 'REFERENCE_TABLE' ? { includeVerification: true } : {}),
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: (data) => {
      setExecution(data)
      setStale(false)
      if (!data.valid) {
        toast.warning(
          data.errors.map((item) => item.message).join('；') || '计算未通过'
        )
      }
    },
  })

  /** 参数一改就标记结果过期，但保留上一次结果便于对比试算 */
  const touchParams = () => {
    if (execution) {
      setStale(true)
    }
  }

  /** 厚度语义随计算方式变化：逐层按芯材取方案下限，其余取规格档案厚度 */
  const applyModeDefaultThickness = (next: ThermalCalcMode) => {
    if (!selectedOption) {
      setThickness('')
      return
    }
    setThickness(
      String(
        next === 'LAYERED'
          ? selectedOption.minThickness
          : (selectedSpec?.thicknessMm ??
              selectedOption.defaultThickness ??
              selectedOption.minThickness)
      )
    )
  }

  const handleModeChange = (next: ThermalCalcMode) => {
    if (next === mode) {
      return
    }
    const semanticsChanged = (next === 'LAYERED') !== (mode === 'LAYERED')
    setMode(next)
    // 换计算方式就是换了一套口径，旧结果没有可比性
    setExecution(null)
    setStale(false)
    if (semanticsChanged) {
      applyModeDefaultThickness(next)
    }
  }

  const handleSchemeChange = (next: string) => {
    setSchemeId(next)
    setProductSpecId('')
    setThickness('')
    setExecution(null)
    setStale(false)
  }

  const handleSpecChange = (next: string) => {
    setProductSpecId(next)
    setExecution(null)
    setStale(false)
    const option = productOptions.find((item) => item.productSpecId === next)
    if (!option) {
      return
    }
    const spec = specs.find((item) => item.id === next)
    const preferred =
      mode === 'LAYERED'
        ? option.minThickness
        : (spec?.thicknessMm ?? option.defaultThickness ?? option.minThickness)
    setThickness(String(preferred))
  }

  const runCalc = () => {
    if (!schemeId || !effectiveSpecId) {
      toast.warning('请选择构造方案和产品规格')
      return
    }
    if (!selectedOption) {
      toast.warning('请从当前构造方案支持的产品规格中选择')
      return
    }
    const value = Number(thicknessValue)
    if (
      !thicknessValue.trim() ||
      !Number.isFinite(value) ||
      value < selectedOption.minThickness ||
      value > selectedOption.maxThickness
    ) {
      toast.warning(
        `厚度须在当前构造允许的 ${selectedOption.minThickness}–${selectedOption.maxThickness} mm 范围内`
      )
      return
    }
    mutation.mutate({
      mode,
      productSpecId: effectiveSpecId,
      schemeId,
      thicknessMm: value,
    })
  }

  const resetForm = () => {
    setMode('REFERENCE_TABLE')
    setSchemeId('')
    setProductSpecId('')
    setThickness('')
    setExecution(null)
    setStale(false)
  }

  const schemeLayers = useMemo(
    () => [...detailLayers].sort((a, b) => a.layerOrder - b.layerOrder),
    [detailLayers]
  )

  return (
    <Page>
      <PageHeader
        title='热工计算'
      />

      <PageCard className='grid gap-4 p-4'>
        <Tabs value={mode} onValueChange={(value) => handleModeChange(value as ThermalCalcMode)}>
          <TabsList>
            {THERMAL_CALC_MODE_OPTIONS.map((option) => (
              <TabsTrigger key={option.value} value={option.value}>
                {option.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>
              构造方案
            </span>
            <Select
              items={schemes.map((item) => ({
                label: item.name,
                value: item.id,
              }))}
              value={schemeId || null}
              onValueChange={(value) => handleSchemeChange(value ?? '')}
            >
              <SelectTrigger className='w-full'>
                <SelectValue placeholder='请选择已发布构造方案' />
              </SelectTrigger>
              <SelectContent>
                {schemes.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>
              产品规格
            </span>
            <Select
              disabled={!detail || detailQuery.isPending}
              items={specOptions}
              value={effectiveSpecId || null}
              onValueChange={(value) => handleSpecChange(value ?? '')}
            >
              <SelectTrigger className='w-full'>
                <SelectValue
                  placeholder={
                    detailQuery.isPending
                      ? '构造详情加载中'
                      : '先选构造，再选兼容规格'
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {specOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {detail && productOptions.length === 0 && (
              <p className='text-xs text-warning'>
                该构造暂无可用于计算的产品规格，请选择其他构造。
              </p>
            )}
          </div>
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <span className='text-sm leading-5 font-medium text-foreground'>
              {thicknessLabel}
            </span>
            <Input
              inputMode='decimal'
              placeholder='选择产品规格后自动带出'
              value={thicknessValue}
              onChange={(event) => {
                setThickness(event.target.value)
                touchParams()
              }}
            />
            {selectedOption && (
              <p className='text-xs text-muted-foreground'>
                当前构造允许 {selectedOption.minThickness}–
                {selectedOption.maxThickness} mm
              </p>
            )}
          </div>
        </div>

        {MODE_HINTS[mode] ? (
          <p className='text-xs leading-5 text-muted-foreground'>
            {MODE_HINTS[mode]}
          </p>
        ) : null}

        {optionsError.length > 0 && (
          <Alert variant='warning'>
            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
              <span>{optionsError.join('；')}</span>
              <Button
                size='sm'
                variant='outline'
                onClick={() => {
                  void schemesQuery.refetch()
                  void specsQuery.refetch()
                  if (schemeId) {
                    void detailQuery.refetch()
                  }
                }}
              >
                重试加载
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <div className='flex flex-wrap items-center justify-end gap-2'>
          <Button variant='outline' onClick={resetForm}>
            <RotateCcw />
            重置参数
          </Button>
          <Button disabled={mutation.isPending} onClick={runCalc}>
            {mutation.isPending ? <Loader2 className='animate-spin' /> : <Play />}
            执行计算
          </Button>
        </div>
      </PageCard>

      {detail && schemeLayers.length > 0 && (
        <PageCard className='overflow-hidden p-0'>
          <header className='border-b border-split px-4 py-3'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              构造层（{detail.name}）
            </h2>
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              来自已发布构造方案，层序原样展示；本次计算的逐层热阻见下方结果
            </p>
          </header>
          <Table className='min-w-2xl'>
            <TableHeader>
              <TableRow>
                <TableHead className='w-16'>层序</TableHead>
                <TableHead className='w-24'>层类型</TableHead>
                <TableHead>材料</TableHead>
                <TableHead className='w-28'>厚度 (mm)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schemeLayers.map((layer) => (
                <TableRow key={layer.id}>
                  <TableCell className='tabular-nums'>
                    {layer.layerOrder}
                  </TableCell>
                  <TableCell>
                    {THERMAL_LAYER_TYPE_LABELS[layer.layerType] ?? layer.layerType}
                  </TableCell>
                  <TableCell className='font-medium'>{layer.layerName}</TableCell>
                  <TableCell className='tabular-nums'>
                    {layer.thickness == null ? '—' : layer.thickness}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </PageCard>
      )}

      {mutation.isError && (
        <Alert variant='destructive'>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>{errorMessage(mutation.error)}</span>
            <Button size='sm' variant='outline' onClick={runCalc}>
              重试计算
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {execution ? (
        <CalcResultPanel
          execution={execution}
          schemeNames={schemeNames}
          stale={stale}
        />
      ) : (
        <PageCard className='grid justify-items-center gap-1 p-8 text-center'>
          <p className='text-sm font-medium text-foreground'>还没有计算结果</p>
          <p className='text-sm text-muted-foreground'>
            选择构造方案与产品规格后执行计算（{thermalCalcModeLabel(mode)}）
          </p>
        </PageCard>
      )}
    </Page>
  )
}

export default ThermalCalcPage
