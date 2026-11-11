import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createGeoRegion,
  saveGeoStandardText,
  updateGeoRegion,
} from '@/api/modules/geo'
import type {
  GeoBuildingType,
  GeoClimateZone,
  GeoRegion,
  GeoRegionDetail,
} from '@/types/geo'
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

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return fallback
}

/**
 * 新增 / 编辑城市。
 * 已发布城市的省份与名称在这里禁改：后端会以「编码被引用」为由拒绝，
 * 前端提前禁用比让用户提交后报错更好。
 */
export interface RegionFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 为空表示新增 */
  region: GeoRegion | null
  zones: GeoClimateZone[]
}

export function RegionFormDialog({
  open,
  onOpenChange,
  region,
  zones,
}: RegionFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        {/* 以 key 重挂载来初始化表单，避免在 effect 里 setState（仓库 ESLint 规则禁止） */}
        <RegionFormBody
          key={`${region?.id ?? 'new'}-${open}`}
          region={region}
          zones={zones}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function RegionFormBody({
  region,
  zones,
  onClose,
}: {
  region: GeoRegion | null
  zones: GeoClimateZone[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const identityLocked = region?.status === 'PUBLISHED'

  const [name, setName] = useState(region?.name ?? '')
  const [provinceName, setProvinceName] = useState(region?.provinceName ?? '')
  const [climateZoneCode, setClimateZoneCode] = useState(
    region?.climateZoneCode ?? ''
  )
  const [zoneLevelOne, setZoneLevelOne] = useState(region?.zoneLevelOne ?? '')
  const [zoneLevelTwo, setZoneLevelTwo] = useState(region?.zoneLevelTwo ?? '')
  const [mappingNote, setMappingNote] = useState(region?.mappingNote ?? '')
  const [aliases, setAliases] = useState((region?.aliases ?? []).join('、'))

  const mutation = useMutation({
    mutationFn: async () => {
      const aliasList = aliases
        .split(/[、,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
      if (region) {
        // 身份字段已禁改，只提交描述字段
        return updateGeoRegion(region.id, {
          climateZoneCode,
          zoneLevelOne: zoneLevelOne || undefined,
          zoneLevelTwo: zoneLevelTwo || undefined,
          mappingNote: mappingNote || undefined,
          aliases: aliasList,
        })
      }
      return createGeoRegion({
        name: name.trim(),
        provinceName: provinceName.trim(),
        climateZoneCode,
        zoneLevelOne: zoneLevelOne || undefined,
        zoneLevelTwo: zoneLevelTwo || undefined,
        mappingNote: mappingNote || undefined,
        aliases: aliasList,
      })
    },
    onSuccess: (result) => {
      toast.success(result.message)
      void queryClient.invalidateQueries({ queryKey: ['geo-regions'] })
      void queryClient.invalidateQueries({ queryKey: ['geo-region-detail'] })
      onClose()
    },
    onError: (error) => toast.error(errorMessage(error, '保存失败，请稍后重试')),
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{region ? '编辑城市' : '新增城市'}</DialogTitle>
        <DialogDescription>
          编码由「省份-城市名」自动生成，发布后被项目与标准限值引用，因此不再允许改名。
        </DialogDescription>
      </DialogHeader>
      <div className='grid gap-4'>
        <div className='grid gap-2'>
          <Label htmlFor='geo-province'>省份</Label>
          <Input
            id='geo-province'
            value={provinceName}
            disabled={identityLocked}
            placeholder='如：浙江（填简称，与甲方原表一致）'
            onChange={(event) => setProvinceName(event.target.value)}
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='geo-name'>城市名称</Label>
          <Input
            id='geo-name'
            value={name}
            disabled={identityLocked}
            placeholder='如：杭州市（官方全名，含市/州/盟）'
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className='grid gap-2'>
          <Label>热工分区</Label>
          <Select
            value={climateZoneCode}
            onValueChange={(value) => setClimateZoneCode(value ?? '')}
          >
            <SelectTrigger>
              <SelectValue placeholder='选择分区代码' />
            </SelectTrigger>
            <SelectContent>
              {zones.map((zone) => (
                <SelectItem key={zone.code} value={zone.code}>
                  {zone.code} {zone.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-2'>
            <Label htmlFor='geo-zone-one'>一级分区</Label>
            <Input
              id='geo-zone-one'
              value={zoneLevelOne}
              placeholder='如：夏热冬冷地区'
              onChange={(event) => setZoneLevelOne(event.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='geo-zone-two'>二级分区</Label>
            <Input
              id='geo-zone-two'
              value={zoneLevelTwo}
              placeholder='如：夏热冬冷A区'
              onChange={(event) => setZoneLevelTwo(event.target.value)}
            />
          </div>
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='geo-note'>分区来源说明</Label>
          <Input
            id='geo-note'
            value={mappingNote}
            placeholder='如：表A.0.1直接列出'
            onChange={(event) => setMappingNote(event.target.value)}
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='geo-aliases'>检索别名</Label>
          <Input
            id='geo-aliases'
            value={aliases}
            placeholder='如：杭州、杭（用顿号或逗号分隔）'
            onChange={(event) => setAliases(event.target.value)}
          />
          <p className='text-muted-foreground text-xs'>
            别名只用于输入匹配，不参与编码判定；长民族名城市建议在此补齐常用简称。
          </p>
        </div>
      </div>
      <DialogFooter>
        <Button variant='outline' onClick={onClose}>
          取消
        </Button>
        <Button
          disabled={
            mutation.isPending ||
            !name.trim() ||
            !provinceName.trim() ||
            !climateZoneCode
          }
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? '保存中…' : '保存'}
        </Button>
      </DialogFooter>
    </>
  )
}

/** 城市节能标准文本维护：居住与公共各一条，只作依据展示，不参与数值判断 */
export interface StandardTextDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  region: GeoRegionDetail | null
}

type StandardDraft = { text: string; no: string }

export function StandardTextDialog({
  open,
  onOpenChange,
  region,
}: StandardTextDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        {region ? (
          <StandardTextBody
            key={`${region.id}-${open}`}
            region={region}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>维护节能标准文本</DialogTitle>
            </DialogHeader>
            <p className='text-muted-foreground text-sm'>正在读取城市详情…</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function StandardTextBody({
  region,
  onClose,
}: {
  region: GeoRegionDetail
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [buildingType, setBuildingType] = useState<GeoBuildingType>('RESIDENTIAL')
  // 两类文本各自保存草稿，切换类型不丢正在输入的内容，也就不需要 effect 同步
  const [drafts, setDrafts] = useState<Record<GeoBuildingType, StandardDraft>>(() => {
    const pick = (type: GeoBuildingType): StandardDraft => {
      const found = region.standards.find((item) => item.buildingType === type)
      return { text: found?.standardText ?? '', no: found?.standardNo ?? '' }
    }
    return { RESIDENTIAL: pick('RESIDENTIAL'), PUBLIC: pick('PUBLIC') }
  })
  const draft = drafts[buildingType]

  const mutation = useMutation({
    mutationFn: () =>
      saveGeoStandardText(region.id, {
        buildingType,
        standardText: draft.text.trim(),
        standardNo: draft.no.trim() || undefined,
      }),
    onSuccess: (result) => {
      toast.success(result.message)
      void queryClient.invalidateQueries({ queryKey: ['geo-region-detail'] })
      void queryClient.invalidateQueries({ queryKey: ['geo-regions'] })
      onClose()
    },
    onError: (error) => toast.error(errorMessage(error, '保存失败，请稍后重试')),
  })

  const update = (patch: Partial<StandardDraft>) =>
    setDrafts((prev) => ({ ...prev, [buildingType]: { ...prev[buildingType], ...patch } }))

  return (
    <>
      <DialogHeader>
        <DialogTitle>维护节能标准文本 · {region.name}</DialogTitle>
        <DialogDescription>
          这里只保存标准名称原文。K 限值属于另一张表，需要单独审核发布，不能在此录入。
        </DialogDescription>
      </DialogHeader>
      <div className='grid gap-4'>
        <div className='grid gap-2'>
          <Label>建筑类型</Label>
          <Select
            value={buildingType}
            onValueChange={(value) => setBuildingType((value ?? 'RESIDENTIAL') as GeoBuildingType)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='RESIDENTIAL'>居住建筑</SelectItem>
              <SelectItem value='PUBLIC'>公共建筑</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='geo-standard-no'>标准号（可空）</Label>
          <Input
            id='geo-standard-no'
            value={draft.no}
            placeholder='如：DB33/1015-2021'
            onChange={(event) => update({ no: event.target.value })}
          />
        </div>
        <div className='grid gap-2'>
          <Label htmlFor='geo-standard-text'>标准名称原文</Label>
          <textarea
            id='geo-standard-text'
            className='border-input bg-background min-h-24 rounded-md border px-3 py-2 text-sm'
            value={draft.text}
            placeholder='如：DB33/1015-2021 浙江省居住建筑节能设计标准'
            onChange={(event) => update({ text: event.target.value })}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant='outline' onClick={onClose}>
          取消
        </Button>
        <Button
          disabled={mutation.isPending || draft.text.trim().length < 4}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? '保存中…' : '保存'}
        </Button>
      </DialogFooter>
    </>
  )
}
