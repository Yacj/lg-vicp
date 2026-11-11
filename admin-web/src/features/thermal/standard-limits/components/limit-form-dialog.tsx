import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createStandardLimit,
  updateStandardLimit,
} from '@/api/modules/thermal'
import { fetchGeoRegions } from '@/api/modules/geo'
import type {
  ThermalApplicationPart,
  ThermalBuildingType,
  ThermalStandardLimit,
} from '@/types/thermal'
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

const PART_LABELS: Record<ThermalApplicationPart, string> = {
  EXTERNAL_WALL: '外墙',
  ROOF: '屋面',
}
const TYPE_LABELS: Record<ThermalBuildingType, string> = {
  RESIDENTIAL: '居住建筑',
  PUBLIC: '公共建筑',
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '保存失败，请稍后重试'
}

export interface LimitFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为空表示新增 */
  limit: ThermalStandardLimit | null
  /** 预置城市（从列表筛选带入时省一步） */
  presetRegion?: { code: string; name: string } | null
}

export function LimitFormDialog({
  open,
  onOpenChange,
  limit,
  presetRegion,
}: LimitFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        <LimitFormBody
          key={`${limit?.id ?? 'new'}-${open}`}
          limit={limit}
          presetRegion={presetRegion ?? null}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function LimitFormBody({
  limit,
  presetRegion,
  onClose,
}: {
  limit: ThermalStandardLimit | null
  presetRegion: { code: string; name: string } | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [cityKeyword, setCityKeyword] = useState(
    limit?.regionName ?? presetRegion?.name ?? ''
  )
  const [cityQuery, setCityQuery] = useState(
    limit ? '' : (presetRegion?.name ?? '')
  )
  const [region, setRegion] = useState<{ code: string; name: string } | null>(
    limit
      ? { code: limit.regionCode, name: limit.regionName }
      : (presetRegion ?? null)
  )
  const [basisCode, setBasisCode] = useState(limit?.basisCode ?? '')
  const [basisName, setBasisName] = useState(limit?.basisName ?? '')
  const [clauseRef, setClauseRef] = useState(limit?.clauseRef ?? '')
  const [limitKValue, setLimitKValue] = useState(
    limit ? String(limit.limitKValue) : ''
  )
  const [applicationPart, setApplicationPart] = useState<
    ThermalApplicationPart | 'NONE'
  >(limit?.applicationPart ?? 'NONE')
  const [buildingType, setBuildingType] = useState<ThermalBuildingType | 'NONE'>(
    limit?.buildingType ?? 'NONE'
  )
  const [limitKExclusive, setLimitKExclusive] = useState(
    limit?.limitKExclusive ?? false
  )
  const [sourcePageLabel, setSourcePageLabel] = useState(
    limit?.sourcePageLabel ?? ''
  )

  // 城市检索：只在点「查询」时发请求，避免每敲一个字就打一次接口
  const citySearch = useQuery({
    queryKey: ['geo-region-options', cityQuery],
    queryFn: () => fetchGeoRegions({ page: 1, pageSize: 20, keyword: cityQuery, status: 'PUBLISHED' }),
    enabled: cityQuery.trim().length >= 1,
  })

  const scoped = applicationPart !== 'NONE' && buildingType !== 'NONE'
  const halfScoped = (applicationPart !== 'NONE') !== (buildingType !== 'NONE')

  const mutation = useMutation({
    mutationFn: async () => {
      if (!region) throw new Error('请先选择城市')
      const payload = {
        regionCode: region.code,
        regionName: region.name,
        basisCode: basisCode.trim(),
        basisName: basisName.trim(),
        clauseRef: clauseRef.trim(),
        limitKValue: Number(limitKValue),
        applicationPart: scoped ? (applicationPart as ThermalApplicationPart) : null,
        buildingType: scoped ? (buildingType as ThermalBuildingType) : null,
        limitKExclusive,
        sourcePageLabel: sourcePageLabel.trim() || null,
      }
      if (limit) {
        return updateStandardLimit(limit.id, payload)
      }
      return createStandardLimit(payload)
    },
    onSuccess: () => {
      toast.success(limit ? '限值已更新' : '限值已创建为草稿')
      void queryClient.invalidateQueries({ queryKey: ['thermal-standard-limits'] })
      onClose()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const disabled =
    mutation.isPending ||
    !region ||
    !basisCode.trim() ||
    !basisName.trim() ||
    !clauseRef.trim() ||
    !(Number(limitKValue) > 0) ||
    halfScoped

  return (
    <>
      <DialogHeader>
        <DialogTitle>{limit ? '编辑标准限值' : '新增标准限值'}</DialogTitle>
        <DialogDescription>
          一条限值 = 城市 × 标准 × 部位 × 建筑类型。部位与类型必须同时填写；都留空表示尚未核验，C
          端只显示标准名称。
        </DialogDescription>
      </DialogHeader>
      <div className='grid gap-4'>
        <div className='grid gap-2'>
          <Label htmlFor='limit-city'>城市</Label>
          <div className='flex gap-2'>
            <Input
              id='limit-city'
              value={cityKeyword}
              placeholder='输入城市名，如 杭州'
              onChange={(event) => setCityKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') setCityQuery(cityKeyword.trim())
              }}
            />
            <Button
              variant='secondary'
              onClick={() => setCityQuery(cityKeyword.trim())}
              disabled={!cityKeyword.trim()}
            >
              查询
            </Button>
          </div>
          {citySearch.data?.items?.length ? (
            <Select
              value={region?.code ?? ''}
              onValueChange={(value) => {
                const found = citySearch.data?.items.find((item) => item.code === value)
                if (found) setRegion({ code: found.code, name: found.name })
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder='从检索结果中选择' />
              </SelectTrigger>
              <SelectContent>
                {citySearch.data.items.map((item) => (
                  <SelectItem key={item.code} value={item.code}>
                    {item.name}（{item.provinceName ?? '—'} · {item.climateZoneCode ?? '无分区'}）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : cityQuery ? (
            <p className='text-muted-foreground text-xs'>未找到已发布城市，请调整关键字</p>
          ) : null}
          {region ? (
            <p className='text-muted-foreground text-xs'>
              已选：{region.name}（{region.code}）
            </p>
          ) : null}
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-2'>
            <Label htmlFor='limit-basis-code'>标准编号</Label>
            <Input
              id='limit-basis-code'
              value={basisCode}
              placeholder='如 GB50176-2016'
              onChange={(event) => setBasisCode(event.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='limit-clause'>条款</Label>
            <Input
              id='limit-clause'
              value={clauseRef}
              placeholder='如 3.2.1'
              onChange={(event) => setClauseRef(event.target.value)}
            />
          </div>
        </div>

        <div className='grid gap-2'>
          <Label htmlFor='limit-basis-name'>标准名称</Label>
          <Input
            id='limit-basis-name'
            value={basisName}
            placeholder='如 民用建筑热工设计规范'
            onChange={(event) => setBasisName(event.target.value)}
          />
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-2'>
            <Label htmlFor='limit-k'>K 限值 W/(m²·K)</Label>
            <Input
              id='limit-k'
              value={limitKValue}
              inputMode='decimal'
              placeholder='如 0.30'
              onChange={(event) => setLimitKValue(event.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='limit-page'>原文页次</Label>
            <Input
              id='limit-page'
              value={sourcePageLabel}
              placeholder='如 22（图集引用页码）'
              onChange={(event) => setSourcePageLabel(event.target.value)}
            />
          </div>
        </div>

        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-2'>
            <Label>适用部位</Label>
            <Select
              value={applicationPart}
              onValueChange={(value) =>
                setApplicationPart((value ?? 'NONE') as ThermalApplicationPart | 'NONE')
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='NONE'>未核验（留空）</SelectItem>
                {(Object.keys(PART_LABELS) as ThermalApplicationPart[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {PART_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-2'>
            <Label>建筑类型</Label>
            <Select
              value={buildingType}
              onValueChange={(value) =>
                setBuildingType((value ?? 'NONE') as ThermalBuildingType | 'NONE')
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='NONE'>未核验（留空）</SelectItem>
                {(Object.keys(TYPE_LABELS) as ThermalBuildingType[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {TYPE_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {halfScoped ? (
          <p className='text-destructive text-xs'>
            部位与建筑类型必须同时填写，或都留空表示尚未核验。
          </p>
        ) : null}

        <label className='flex items-center gap-2 text-sm'>
          <input
            type='checkbox'
            checked={limitKExclusive}
            onChange={(event) => setLimitKExclusive(event.target.checked)}
          />
          原文为「低于」，判定使用严格小于（默认「不大于」）
        </label>
      </div>
      <DialogFooter>
        <Button variant='outline' onClick={onClose}>
          取消
        </Button>
        <Button disabled={disabled} onClick={() => mutation.mutate()}>
          {mutation.isPending ? '保存中…' : '保存'}
        </Button>
      </DialogFooter>
    </>
  )
}
