import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  annotateConstructionScheme,
  createThicknessRule,
  deleteThicknessRule,
  fetchInsulationSystems,
  fetchPublishedConstructionSchemes,
  fetchThicknessRules,
  publishThicknessRule,
  updateThicknessRule,
  type InsulationSystemOption,
  type ThicknessRule,
} from '@/api/modules/construction'
import { fetchReferenceSets } from '@/api/modules/thermal'
import type { ConstructionScheme } from '@/types/construction'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { Page, PageCard } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

type CalcMode = 'EQUIVALENT' | 'LAYERED'
type RuleDialogTarget = {
  system: InsulationSystemOption
  mode: CalcMode
  rule: ThicknessRule | null
}

function normSystemName(name: string) {
  return name.replace(/\s+/g, '').replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II').replace(/Ⅲ/g, 'III')
}

function RuleEditBody({
  target,
  onClose,
}: {
  target: RuleDialogTarget
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [minThickness, setMinThickness] = useState(
    target.rule?.minThicknessMm != null ? String(target.rule.minThicknessMm) : ''
  )
  const [maxThickness, setMaxThickness] = useState(
    target.rule?.maxThicknessMm != null ? String(target.rule.maxThicknessMm) : ''
  )
  const [part, setPart] = useState<'ALL' | 'EXTERNAL_WALL' | 'ROOF'>(
    target.rule?.applicationPart ?? 'ALL'
  )
  const [note, setNote] = useState(target.rule?.note ?? '')

  const modeLabel = target.mode === 'EQUIVALENT' ? '当量（保温板成品最小厚度）' : '分层（真空绝热板最小厚度）'

  const saveMutation = useMutation({
    mutationFn: async (autoPublish: boolean) => {
      const minVal = Number(minThickness)
      if (!Number.isFinite(minVal) || minVal <= 0) {
        throw new Error('最小厚度必须为大于 0 的数字')
      }
      const maxVal = maxThickness.trim() === '' ? null : Number(maxThickness)
      if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal < minVal)) {
        throw new Error('最大厚度必须大于等于最小厚度')
      }
      const payload = {
        calculationMode: target.mode,
        applicationPart: part === 'ALL' ? null : part,
        minThicknessMm: minVal,
        maxThicknessMm: maxVal,
        note: note.trim() || null,
      }
      if (target.rule) {
        const updated = await updateThicknessRule(target.rule.id, payload)
        if (autoPublish && updated.status === 'DRAFT') {
          await publishThicknessRule(updated.id)
        }
        return updated
      }
      const created = await createThicknessRule(target.system.id, payload)
      if (autoPublish) {
        await publishThicknessRule(created.id)
      }
      return created
    },
    onSuccess: async () => {
      toast.success('厚度规则已保存')
      await queryClient.invalidateQueries({ queryKey: ['thickness-rules'] })
      onClose()
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!target.rule) return
      await deleteThicknessRule(target.rule.id)
    },
    onSuccess: async () => {
      toast.success('已清空该口径厚度规则')
      await queryClient.invalidateQueries({ queryKey: ['thickness-rules'] })
      onClose()
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '清空失败'),
  })

  const busy = saveMutation.isPending || deleteMutation.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {target.system.name} · {modeLabel}
        </DialogTitle>
      </DialogHeader>
      <div className='grid gap-4 py-2'>
        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-1.5'>
            <Label htmlFor='min-thickness'>最小厚度（mm）</Label>
            <Input
              id='min-thickness'
              inputMode='decimal'
              placeholder='按文档填写，留空请点清空'
              value={minThickness}
              onChange={(e) => setMinThickness(e.target.value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='max-thickness'>最大厚度（mm，可选）</Label>
            <Input
              id='max-thickness'
              inputMode='decimal'
              placeholder='不限制可留空'
              value={maxThickness}
              onChange={(e) => setMaxThickness(e.target.value)}
            />
          </div>
        </div>
        <div className='grid gap-1.5'>
          <Label>适用部位</Label>
          <Select
            items={[
              { label: '全部位通用', value: 'ALL' },
              { label: '外墙', value: 'EXTERNAL_WALL' },
              { label: '屋面', value: 'ROOF' },
            ]}
            value={part}
            onValueChange={(v) => setPart((v as typeof part) ?? 'ALL')}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部位通用</SelectItem>
              <SelectItem value='EXTERNAL_WALL'>外墙</SelectItem>
              <SelectItem value='ROOF'>屋面</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='grid gap-1.5'>
          <Label htmlFor='rule-note'>固定层 / 文档口径备注（可选）</Label>
          <Input
            id='rule-note'
            placeholder='例如：含包覆浆料 5mm×2，或文档未配置'
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      <DialogFooter className='flex flex-wrap items-center justify-between gap-2 sm:justify-between'>
        <div>
          {target.rule ? (
            <Button
              disabled={busy}
              variant='destructive'
              onClick={() => deleteMutation.mutate()}
            >
              清空该口径
            </Button>
          ) : null}
        </div>
        <div className='flex items-center gap-2'>
          <Button disabled={busy} variant='outline' onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy} variant='secondary' onClick={() => saveMutation.mutate(false)}>
            仅保存
          </Button>
          <Button disabled={busy} onClick={() => saveMutation.mutate(true)}>
            保存并生效
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

function DefaultSchemeBody({
  system,
  schemes,
  onClose,
}: {
  system: InsulationSystemOption
  schemes: ConstructionScheme[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const currentDefault = schemes.find((s) => s.isDefault)
  const [selectedId, setSelectedId] = useState(currentDefault?.id ?? schemes[0]?.id ?? '')
  const selectedScheme = schemes.find((s) => s.id === selectedId)
  const [atlasPage, setAtlasPage] = useState(selectedScheme?.atlasPage ?? '')

  const handleSelectChange = (nextId: string) => {
    setSelectedId(nextId)
    const found = schemes.find((s) => s.id === nextId)
    setAtlasPage(found?.atlasPage ?? '')
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!selectedId) throw new Error('请先选择构造方案')
      return annotateConstructionScheme(selectedId, {
        isDefault: true,
        atlasPage: atlasPage.trim() || null,
      })
    },
    onSuccess: async () => {
      toast.success('默认构造与图集页次已更新')
      await queryClient.invalidateQueries({ queryKey: ['construction-schemes-all'] })
      onClose()
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新失败'),
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{system.name} · 默认构造与图集页次</DialogTitle>
      </DialogHeader>
      <div className='grid gap-4 py-2'>
        {!schemes.length ? (
          <p className='text-sm text-muted-foreground'>该体系暂无已发布的构造方案。</p>
        ) : (
          <>
            <div className='grid gap-1.5'>
              <Label>热工计算默认构造</Label>
              <Select
                items={schemes.map((s) => ({
                  label: `${s.schemeCode} · ${s.substrateMaterial}${s.isDefault ? '（当前默认）' : ''}`,
                  value: s.id,
                }))}
                value={selectedId}
                onValueChange={(v) => handleSelectChange(v ?? '')}
              >
                <SelectTrigger>
                  <SelectValue placeholder='选择默认构造' />
                </SelectTrigger>
                <SelectContent>
                  {schemes.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.schemeCode} · {s.substrateMaterial}
                      {s.isDefault ? '（当前默认）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='atlas-page'>构造图集页次（可选）</Label>
              <Input
                id='atlas-page'
                placeholder='例如：A5 / 21~22，未标可留空'
                value={atlasPage}
                onChange={(e) => setAtlasPage(e.target.value)}
              />
            </div>
          </>
        )}
      </div>
      <DialogFooter>
        <Button disabled={saveMutation.isPending} variant='outline' onClick={onClose}>
          取消
        </Button>
        <Button
          disabled={!selectedId || saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          设为默认并保存
        </Button>
      </DialogFooter>
    </>
  )
}

export default function ThicknessRulesPage() {
  const [keyword, setKeyword] = useState('')
  const [modeFilter, setModeFilter] = useState<'ALL' | 'HAS_EQ' | 'HAS_LAY' | 'MISSING'>('ALL')
  const [ruleTarget, setRuleTarget] = useState<RuleDialogTarget | null>(null)
  const [schemeTarget, setSchemeTarget] = useState<InsulationSystemOption | null>(null)

  const rulePresence = useExitPresence(Boolean(ruleTarget))
  const schemePresence = useExitPresence(Boolean(schemeTarget))

  const systemsQuery = useQuery({
    queryKey: ['insulation-systems'],
    queryFn: ({ signal }) => fetchInsulationSystems(signal),
  })
  const rulesQuery = useQuery({
    queryKey: ['thickness-rules'],
    queryFn: ({ signal }) => fetchThicknessRules(signal),
  })
  const schemesQuery = useQuery({
    queryKey: ['construction-schemes-all'],
    queryFn: ({ signal }) =>
      fetchPublishedConstructionSchemes({ page: 1, pageSize: 200 }, signal),
  })
  const refSetsQuery = useQuery({
    queryKey: ['thermal-reference-sets-overview'],
    queryFn: ({ signal }) => fetchReferenceSets({ page: 1, pageSize: 100, status: 'PUBLISHED' }, signal),
  })

  const matrix = useMemo(() => {
    const systems = systemsQuery.data?.items ?? []
    const rules = rulesQuery.data?.items ?? []
    const schemes = schemesQuery.data?.items ?? []
    const refSets = refSetsQuery.data?.items ?? []

    const rulesBySys = new Map<string, { eq: ThicknessRule | null; lay: ThicknessRule | null }>()
    for (const r of rules) {
      const slot = rulesBySys.get(r.systemId) ?? { eq: null, lay: null }
      if (r.calculationMode === 'EQUIVALENT') slot.eq = r
      else if (r.calculationMode === 'LAYERED') slot.lay = r
      else if (!slot.eq) slot.eq = r
      rulesBySys.set(r.systemId, slot)
    }

    const schemesBySys = new Map<string, ConstructionScheme[]>()
    for (const s of schemes) {
      const arr = schemesBySys.get(s.systemId) ?? []
      arr.push(s)
      schemesBySys.set(s.systemId, arr)
    }

    const refModesByNormName = new Map<string, { eq: boolean; lay: boolean }>()
    for (const set of refSets) {
      const key = normSystemName(set.name)
      const entry = refModesByNormName.get(key) ?? { eq: false, lay: false }
      if (set.calculationMode === 'EQUIVALENT') entry.eq = true
      if (set.calculationMode === 'LAYERED') entry.lay = true
      refModesByNormName.set(key, entry)
    }

    const kw = keyword.trim().toLowerCase()
    return systems
      .map((system) => {
        const pair = rulesBySys.get(system.id) ?? { eq: null, lay: null }
        const sysSchemes = schemesBySys.get(system.id) ?? []
        const defaultScheme = sysSchemes.find((s) => s.isDefault) ?? null
        const refModes = refModesByNormName.get(normSystemName(system.name)) ?? { eq: false, lay: false }
        return { system, eqRule: pair.eq, layRule: pair.lay, sysSchemes, defaultScheme, refModes }
      })
      .filter((row) => {
        if (kw && !row.system.name.toLowerCase().includes(kw) && !row.system.code.toLowerCase().includes(kw)) {
          return false
        }
        if (modeFilter === 'HAS_EQ') return Boolean(row.eqRule || row.refModes.eq)
        if (modeFilter === 'HAS_LAY') return Boolean(row.layRule || row.refModes.lay)
        if (modeFilter === 'MISSING') return !row.eqRule || !row.defaultScheme
        return true
      })
  }, [systemsQuery.data, rulesQuery.data, schemesQuery.data, refSetsQuery.data, keyword, modeFilter])

  const selectedSchemes = useMemo(() => {
    if (!schemeTarget) return []
    return (schemesQuery.data?.items ?? []).filter((s) => s.systemId === schemeTarget.id)
  }, [schemeTarget, schemesQuery.data])

  return (
    <Page>
      <PageCard>
        <div className='mb-4 flex flex-wrap items-center justify-between gap-3'>
          <div className='flex flex-wrap items-center gap-3'>
            <Input
              className='w-64'
              placeholder='搜索保温体系名称或编码'
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Select
              items={[
                { label: '全部体系', value: 'ALL' },
                { label: '含当量口径', value: 'HAS_EQ' },
                { label: '含分层口径', value: 'HAS_LAY' },
                { label: '缺默认构造或当量厚度', value: 'MISSING' },
              ]}
              value={modeFilter}
              onValueChange={(v) => setModeFilter((v as typeof modeFilter) ?? 'ALL')}
            >
              <SelectTrigger className='w-48'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='ALL'>全部体系</SelectItem>
                <SelectItem value='HAS_EQ'>含当量口径</SelectItem>
                <SelectItem value='HAS_LAY'>含分层口径</SelectItem>
                <SelectItem value='MISSING'>缺默认构造或当量厚度</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <span className='text-xs text-muted-foreground'>
            按文档默认展示：有当量/分层则展示对应默认最小厚度，文档无该口径则留空（—），各项均可直接编辑。
          </span>
        </div>

        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='min-w-60'>保温体系</TableHead>
                <TableHead className='min-w-36'>默认构造 / 页次</TableHead>
                <TableHead className='min-w-44'>当量最小板厚（mm）</TableHead>
                <TableHead className='min-w-44'>分层最小芯材（mm）</TableHead>
                <TableHead className='min-w-32'>关联热工参考集</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {matrix.map(({ system, eqRule, layRule, defaultScheme, refModes }) => (
                <TableRow key={system.id}>
                  <TableCell className='font-medium'>{system.name}</TableCell>
                  <TableCell>
                    <div className='flex items-center gap-2'>
                      <span className='text-sm'>
                        {defaultScheme ? (
                          <>
                            {defaultScheme.schemeCode}
                            {defaultScheme.atlasPage ? (
                              <span className='ml-1 text-xs text-muted-foreground'>
                                ({defaultScheme.atlasPage})
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </span>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setSchemeTarget(system)}
                      >
                        设置
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='flex items-center gap-2'>
                      {eqRule ? (
                        <>
                          <span className='font-mono text-sm'>{eqRule.minThicknessMm}</span>
                          {eqRule.status !== 'PUBLISHED' ? (
                            <Badge variant='outline'>草稿</Badge>
                          ) : null}
                        </>
                      ) : (
                        <span className='text-muted-foreground'>—</span>
                      )}
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setRuleTarget({ system, mode: 'EQUIVALENT', rule: eqRule })}
                      >
                        {eqRule ? '编辑' : '配置'}
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='flex items-center gap-2'>
                      {layRule ? (
                        <>
                          <span className='font-mono text-sm'>{layRule.minThicknessMm}</span>
                          {layRule.status !== 'PUBLISHED' ? (
                            <Badge variant='outline'>草稿</Badge>
                          ) : null}
                        </>
                      ) : (
                        <span className='text-muted-foreground'>—</span>
                      )}
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setRuleTarget({ system, mode: 'LAYERED', rule: layRule })}
                      >
                        {layRule ? '编辑' : '配置'}
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className='flex items-center gap-1.5'>
                      {refModes.eq ? <Badge variant='secondary'>当量</Badge> : null}
                      {refModes.lay ? <Badge variant='secondary'>分层</Badge> : null}
                      {!refModes.eq && !refModes.lay ? (
                        <span className='text-xs text-muted-foreground'>—</span>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!matrix.length ? (
                <TableRow>
                  <TableCell className='text-center text-muted-foreground' colSpan={5}>
                    没有匹配的保温体系。
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </PageCard>

      <Dialog
        open={Boolean(ruleTarget)}
        onOpenChange={(open) => {
          if (!open) setRuleTarget(null)
        }}
        onOpenChangeComplete={rulePresence.onOpenChangeComplete}
      >
        <DialogContent>
          {rulePresence.present && ruleTarget ? (
            <RuleEditBody
              key={`${ruleTarget.system.id}-${ruleTarget.mode}-${ruleTarget.rule?.id ?? 'new'}`}
              target={ruleTarget}
              onClose={() => setRuleTarget(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(schemeTarget)}
        onOpenChange={(open) => {
          if (!open) setSchemeTarget(null)
        }}
        onOpenChangeComplete={schemePresence.onOpenChangeComplete}
      >
        <DialogContent>
          {schemePresence.present && schemeTarget ? (
            <DefaultSchemeBody
              key={schemeTarget.id}
              schemes={selectedSchemes}
              system={schemeTarget}
              onClose={() => setSchemeTarget(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Page>
  )
}
