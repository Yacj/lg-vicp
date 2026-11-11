import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  batchRowSettings,
  fetchReferenceRows,
  fetchReferenceSets,
  reviewReferenceSet,
  updateReferenceSet,
} from '@/api/modules/thermal'
import type {
  ThermalCalculationMode,
  ThermalReferenceRow,
  ThermalReferenceSet,
  ThermalReviewStatus,
} from '@/types/thermal'
import { usePermissions } from '@/hooks/use-permissions'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

const SET_PAGE_SIZE = 20
const ROW_PAGE_SIZE = 20
const SET_COLUMNS = 7
const ROW_COLUMNS = 10

const STATUS_LABELS: Record<ThermalReviewStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  PUBLISHED: '已发布',
  DISABLED: '已停用',
  REJECTED: '已驳回',
}

const MODE_LABELS: Record<ThermalCalculationMode, string> = {
  EQUIVALENT: '当量',
  LAYERED: '分层',
}

/**
 * 「计算方式 / 优先推荐 / 页次核验」是对已入库图集的标注，不是图集原文，
 * 因此已发布的选用表也允许改（后端同样放行并记审计）；只有停用集只读。
 */
const ANNOTATABLE_STATUS = (status: ThermalReviewStatus) => status !== 'DISABLED'

const NEXT_ACTIONS: Record<
  ThermalReviewStatus,
  Array<{ action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable'; label: string }>
> = {
  DRAFT: [{ action: 'submit', label: '提交审核' }],
  REJECTED: [{ action: 'submit', label: '重新提交' }],
  PENDING_REVIEW: [
    { action: 'approve', label: '通过' },
    { action: 'reject', label: '驳回' },
  ],
  APPROVED: [{ action: 'publish', label: '发布' }],
  PUBLISHED: [{ action: 'disable', label: '停用' }],
  DISABLED: [],
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败'
}

/** 厚度/热阻保留原始精度，K 值固定 3 位（与图集原文一致） */
function formatNumber(value: number, digits: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(digits)
}

export default function ThermalReferenceSetsPage() {
  const queryClient = useQueryClient()
  const { can } = usePermissions()

  // ---- 参考集列表
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState<'ALL' | ThermalReviewStatus>('ALL')
  const [applied, setApplied] = useState<{ keyword: string; status: 'ALL' | ThermalReviewStatus }>({
    keyword: '',
    status: 'ALL',
  })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(SET_PAGE_SIZE)

  // ---- 选中的集与档位明细
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null)
  const [rowKeyword, setRowKeyword] = useState('')
  const [rowMode, setRowMode] = useState<'ALL' | ThermalCalculationMode>('ALL')
  const [appliedRows, setAppliedRows] = useState<{
    keyword: string
    mode: 'ALL' | ThermalCalculationMode
  }>({ keyword: '', mode: 'ALL' })
  const [rowPage, setRowPage] = useState(1)
  const [rowPageSize, setRowPageSize] = useState(ROW_PAGE_SIZE)
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([])

  // ---- 批量设置草稿
  const [batchMode, setBatchMode] = useState<'keep' | ThermalCalculationMode>('keep')
  const [batchPriority, setBatchPriority] = useState('')
  const [batchVerified, setBatchVerified] = useState<'keep' | 'yes' | 'no'>('keep')

  // ---- 集级配置草稿
  const [cfgMode, setCfgMode] = useState<'keep' | 'UNSET' | ThermalCalculationMode>('keep')
  const [cfgPriority, setCfgPriority] = useState('')

  const setsQuery = useQuery({
    queryKey: ['thermal-reference-sets', applied, page, pageSize],
    queryFn: ({ signal }) =>
      fetchReferenceSets(
        {
          page,
          pageSize,
          ...(applied.keyword ? { keyword: applied.keyword } : {}),
          ...(applied.status === 'ALL' ? {} : { status: applied.status }),
        },
        signal
      ),
  })

  const setItems = useMemo(() => setsQuery.data?.items ?? [], [setsQuery.data])
  const selectedSet: ThermalReferenceSet | null = useMemo(
    () => setItems.find((item) => item.id === selectedSetId) ?? null,
    [setItems, selectedSetId]
  )

  const rowsQuery = useQuery({
    enabled: Boolean(selectedSetId),
    queryKey: ['thermal-reference-rows', selectedSetId, appliedRows, rowPage, rowPageSize],
    queryFn: ({ signal }) =>
      fetchReferenceRows(
        selectedSetId as string,
        {
          page: rowPage,
          pageSize: rowPageSize,
          ...(appliedRows.keyword ? { keyword: appliedRows.keyword } : {}),
          ...(appliedRows.mode === 'ALL' ? {} : { calculationMode: appliedRows.mode }),
        },
        signal
      ),
  })

  const rowItems = useMemo(() => rowsQuery.data?.items ?? [], [rowsQuery.data])

  const saveConfig = useMutation({
    mutationFn: (set: ThermalReferenceSet) => {
      const text = cfgPriority.trim()
      const priority = text === '' ? undefined : Number(text)
      if (priority !== undefined && (!Number.isInteger(priority) || priority < 0)) {
        throw new Error('优先推荐填 0 或更大的整数，数字越大越优先')
      }
      return updateReferenceSet(set.id, {
        ...(cfgMode === 'keep' ? {} : { calculationMode: cfgMode === 'UNSET' ? null : cfgMode }),
        ...(priority === undefined ? {} : { recommendPriority: priority }),
      })
    },
    onSuccess: () => {
      toast.success('选用表配置已保存，行级为空的记录将按此口径继承')
      setCfgMode('keep')
      setCfgPriority('')
      void queryClient.invalidateQueries({ queryKey: ['thermal-reference-sets'] })
      void queryClient.invalidateQueries({ queryKey: ['thermal-reference-rows'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const saveBatch = useMutation({
    mutationFn: () => {
      const text = batchPriority.trim()
      const priority = text === '' ? undefined : Number(text)
      if (priority !== undefined && (!Number.isInteger(priority) || priority < 0)) {
        throw new Error('优先推荐填 0 或更大的整数，数字越大越优先')
      }
      return batchRowSettings({
        ids: selectedRowIds,
        ...(batchMode === 'keep' ? {} : { calculationMode: batchMode }),
        ...(priority === undefined ? {} : { recommendPriority: priority }),
        ...(batchVerified === 'keep' ? {} : { pageLabelVerified: batchVerified === 'yes' }),
      })
    },
    onSuccess: (result) => {
      toast.success(`已更新 ${result.updated} 条档位设置`)
      setSelectedRowIds([])
      setBatchMode('keep')
      setBatchPriority('')
      setBatchVerified('keep')
      void queryClient.invalidateQueries({ queryKey: ['thermal-reference-rows'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const review = useMutation({
    mutationFn: ({
      set,
      action,
      note,
    }: {
      set: ThermalReferenceSet
      action: 'submit' | 'approve' | 'reject' | 'publish' | 'disable'
      note?: string
    }) => reviewReferenceSet(set.id, action, note),
    onSuccess: () => {
      toast.success('状态已更新')
      void queryClient.invalidateQueries({ queryKey: ['thermal-reference-sets'] })
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const canEdit = can(['system:thermal:edit'])
  const canApprove = can(['system:thermal:approve'])
  const canPublish = can(['system:thermal:publish'])
  const setEditable = Boolean(selectedSet && ANNOTATABLE_STATUS(selectedSet.status))
  const total = setsQuery.data?.total ?? 0
  const rowTotal = rowsQuery.data?.total ?? 0
  const allSelected =
    rowItems.length > 0 && rowItems.every((row) => selectedRowIds.includes(row.id))

  const selectSet = (id: string) => {
    setSelectedSetId(id)
    setSelectedRowIds([])
    setRowPage(1)
    setRowKeyword('')
    setRowMode('ALL')
    setAppliedRows({ keyword: '', mode: 'ALL' })
    setCfgMode('keep')
    setCfgPriority('')
  }

  const toggleRow = (row: ThermalReferenceRow) => {
    setSelectedRowIds((current) =>
      current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]
    )
  }

  return (
    <Page>
      <PageHeader title='图集档位'>
        <p className='text-muted-foreground text-sm'>
          一张选用表 = 一个参考集，档位 = 构造编号 × 厚度。同一系统的当量与分层<b>各占一行</b>，互不覆盖；
          集上的「计算方式 / 优先推荐」是文档级配置，行级为空时按此处继承。
        </p>
      </PageHeader>

      <PageCard>
        <div className='mb-3 flex flex-wrap items-center gap-2'>
          <Input
            className='w-56'
            placeholder='搜索选用表编号 / 名称'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                setPage(1)
                setApplied({ keyword: keyword.trim(), status })
              }
            }}
          />
          <Select
            value={status}
            onValueChange={(value) => setStatus((value ?? 'ALL') as 'ALL' | ThermalReviewStatus)}
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部状态</SelectItem>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant='secondary'
            onClick={() => {
              setPage(1)
              setApplied({ keyword: keyword.trim(), status })
            }}
          >
            查询
          </Button>
          <Button
            variant='ghost'
            onClick={() => {
              setKeyword('')
              setStatus('ALL')
              setPage(1)
              setApplied({ keyword: '', status: 'ALL' })
            }}
          >
            <RotateCcw className='mr-1 size-4' />
            重置
          </Button>
          <span className='text-muted-foreground ml-auto text-sm'>共 {total} 张选用表</span>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-48'>编号</TableHead>
              <TableHead>选用表名称</TableHead>
              <TableHead className='w-24'>计算方式</TableHead>
              <TableHead className='w-24'>优先推荐</TableHead>
              <TableHead className='w-32'>版本 / 状态</TableHead>
              <TableHead className='w-28'>更新时间</TableHead>
              <TableHead className='w-64'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {setsQuery.isPending ? (
              <DataTableSkeleton columnCount={SET_COLUMNS} rows={6} />
            ) : setsQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={SET_COLUMNS}
                onRetry={() => void setsQuery.refetch()}
              />
            ) : setItems.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={SET_COLUMNS}
                title='没有匹配的选用表'
                description='选用表由知识库解析入库，可在「知识库记录设置」里调整行级配置'
              />
            ) : (
              setItems.map((set) => (
                <TableRow key={set.id} className={set.id === selectedSetId ? 'bg-muted/50' : ''}>
                  <TableCell className='font-mono text-xs'>{set.code}</TableCell>
                  <TableCell>
                    <div className='font-medium'>{set.name}</div>
                    {set.changeNote ? (
                      <div className='text-muted-foreground text-xs'>{set.changeNote}</div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {set.calculationMode ? (
                      <Badge variant='secondary'>{MODE_LABELS[set.calculationMode]}</Badge>
                    ) : (
                      <span className='text-muted-foreground text-xs'>未配置</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {set.recommendPriority === null ? (
                      <span className='text-muted-foreground text-xs'>—</span>
                    ) : (
                      set.recommendPriority
                    )}
                  </TableCell>
                  <TableCell>
                    <div className='text-muted-foreground text-xs'>v{set.version}</div>
                    <Badge variant={set.status === 'REJECTED' ? 'destructive' : 'secondary'}>
                      {STATUS_LABELS[set.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {set.updatedAt ? new Date(set.updatedAt).toLocaleDateString('zh-CN') : '—'}
                  </TableCell>
                  <TableCell>
                    <div className='flex flex-wrap gap-1'>
                      <Button size='sm' variant='ghost' onClick={() => selectSet(set.id)}>
                        查看档位
                      </Button>
                      {NEXT_ACTIONS[set.status].map(({ action, label }) => {
                        const allowed =
                          action === 'publish' || action === 'disable' ? canPublish : canApprove
                        if (!allowed) return null
                        return (
                          <Button
                            key={action}
                            size='sm'
                            variant={action === 'reject' ? 'outline' : 'ghost'}
                            disabled={review.isPending}
                            onClick={() => {
                              if (action === 'reject') {
                                const note = window.prompt('请输入驳回原因')
                                if (!note) {
                                  toast.error('驳回必须填写原因')
                                  return
                                }
                                review.mutate({ set, action, note })
                                return
                              }
                              review.mutate({ set, action })
                            }}
                          >
                            {label}
                          </Button>
                        )
                      })}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <DataTablePagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size)
            setPage(1)
          }}
        />
      </PageCard>

      {selectedSet ? (
        <PageCard>
          <div className='mb-3 flex flex-wrap items-start justify-between gap-3'>
            <div>
              <div className='flex items-center gap-2'>
                <h2 className='text-base font-semibold'>{selectedSet.name}</h2>
                <span className='text-muted-foreground font-mono text-xs'>
                  {selectedSet.code} · v{selectedSet.version}
                </span>
                <Badge variant='secondary'>{STATUS_LABELS[selectedSet.status]}</Badge>
              </div>
              <p className='text-muted-foreground mt-1 text-xs'>
                档位 {rowTotal} 条
                {selectedSet.evidenceSource ? ` · 来源：${selectedSet.evidenceSource}` : ''}
              </p>
            </div>

            {canEdit && setEditable ? (
              <div className='flex flex-wrap items-center gap-2'>
                <span className='text-muted-foreground text-xs'>选用表配置</span>
                <Select
                  value={cfgMode}
                  onValueChange={(value) =>
                    setCfgMode((value ?? 'keep') as 'keep' | 'UNSET' | ThermalCalculationMode)
                  }
                >
                  <SelectTrigger className='w-40'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='keep'>计算方式不改</SelectItem>
                    <SelectItem value='EQUIVALENT'>当量</SelectItem>
                    <SelectItem value='LAYERED'>分层</SelectItem>
                    <SelectItem value='UNSET'>清空（未配置）</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  className='w-36'
                  inputMode='numeric'
                  placeholder='优先推荐，空着不改'
                  value={cfgPriority}
                  onChange={(event) => setCfgPriority(event.target.value)}
                />
                <Button
                  disabled={saveConfig.isPending || (cfgMode === 'keep' && !cfgPriority.trim())}
                  onClick={() => saveConfig.mutate(selectedSet)}
                >
                  保存配置
                </Button>
              </div>
            ) : (
              <p className='text-muted-foreground max-w-sm text-right text-xs'>
                {setEditable
                  ? '当前账号没有编辑权限，配置只读。'
                  : '该选用表已停用，配置与档位均只读。'}
              </p>
            )}
          </div>

          <div className='mb-3 flex flex-wrap items-center gap-2 border-t pt-3'>
            <Input
              className='w-48'
              placeholder='筛选构造编号 / 体系'
              value={rowKeyword}
              onChange={(event) => setRowKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  setRowPage(1)
                  setAppliedRows({ keyword: rowKeyword.trim(), mode: rowMode })
                }
              }}
            />
            <Select
              value={rowMode}
              onValueChange={(value) =>
                setRowMode((value ?? 'ALL') as 'ALL' | ThermalCalculationMode)
              }
            >
              <SelectTrigger className='w-32'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='ALL'>全部算法</SelectItem>
                <SelectItem value='EQUIVALENT'>当量</SelectItem>
                <SelectItem value='LAYERED'>分层</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant='secondary'
              onClick={() => {
                setRowPage(1)
                setAppliedRows({ keyword: rowKeyword.trim(), mode: rowMode })
              }}
            >
              筛选
            </Button>

            {canEdit && setEditable ? (
              <div className='ml-auto flex flex-wrap items-center gap-2'>
                <span className='text-muted-foreground text-xs'>已选 {selectedRowIds.length} 条</span>
                <Select
                  value={batchMode}
                  onValueChange={(value) =>
                    setBatchMode((value ?? 'keep') as 'keep' | ThermalCalculationMode)
                  }
                >
                  <SelectTrigger className='w-36'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='keep'>计算方式不改</SelectItem>
                    <SelectItem value='EQUIVALENT'>当量</SelectItem>
                    <SelectItem value='LAYERED'>分层</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  className='w-32'
                  inputMode='numeric'
                  placeholder='优先推荐'
                  value={batchPriority}
                  onChange={(event) => setBatchPriority(event.target.value)}
                />
                <Select
                  value={batchVerified}
                  onValueChange={(value) =>
                    setBatchVerified((value ?? 'keep') as 'keep' | 'yes' | 'no')
                  }
                >
                  <SelectTrigger className='w-32'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='keep'>页次不改</SelectItem>
                    <SelectItem value='yes'>页次已核验</SelectItem>
                    <SelectItem value='no'>页次未核验</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  disabled={
                    !selectedRowIds.length ||
                    saveBatch.isPending ||
                    (batchMode === 'keep' && !batchPriority.trim() && batchVerified === 'keep')
                  }
                  onClick={() => saveBatch.mutate()}
                >
                  应用到已选
                </Button>
              </div>
            ) : null}
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='w-10'>
                  <input
                    type='checkbox'
                    aria-label='全选当前页'
                    checked={allSelected}
                    onChange={() =>
                      setSelectedRowIds(
                        allSelected
                          ? selectedRowIds.filter((id) => !rowItems.some((row) => row.id === id))
                          : [
                              ...selectedRowIds,
                              ...rowItems
                                .filter((row) => !selectedRowIds.includes(row.id))
                                .map((row) => row.id),
                            ]
                      )
                    }
                  />
                </TableHead>
                <TableHead className='w-44'>构造编号</TableHead>
                <TableHead className='w-20'>厚度</TableHead>
                <TableHead className='w-24'>K 值</TableHead>
                <TableHead className='w-24'>总热阻</TableHead>
                <TableHead className='w-24'>计算方式</TableHead>
                <TableHead className='w-24'>优先推荐</TableHead>
                <TableHead className='w-24'>页次</TableHead>
                <TableHead className='w-24'>页次核验</TableHead>
                <TableHead>证据</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rowsQuery.isPending ? (
                <DataTableSkeleton columnCount={ROW_COLUMNS} rows={6} />
              ) : rowsQuery.isError ? (
                <DataTableState
                  variant='error'
                  colSpan={ROW_COLUMNS}
                  onRetry={() => void rowsQuery.refetch()}
                />
              ) : rowItems.length === 0 ? (
                <DataTableState
                  variant='empty'
                  colSpan={ROW_COLUMNS}
                  title='该选用表下没有档位'
                  description='若刚导入数据，请确认导入作业已应用'
                />
              ) : (
                rowItems.map((row) => {
                  const inherited = row.calculationMode === null
                  const effectiveMode = row.calculationMode ?? selectedSet.calculationMode
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <input
                          type='checkbox'
                          aria-label={`选择 ${row.schemeCode ?? row.id}`}
                          checked={selectedRowIds.includes(row.id)}
                          onChange={() => toggleRow(row)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className='font-mono text-xs'>{row.schemeCode ?? '—'}</div>
                        <div className='text-muted-foreground text-xs'>
                          {row.systemName ?? row.schemeName ?? ''}
                        </div>
                      </TableCell>
                      <TableCell>{formatNumber(row.thicknessMm, 1)} mm</TableCell>
                      <TableCell className='font-medium'>{row.kValue.toFixed(3)}</TableCell>
                      <TableCell className='text-muted-foreground text-xs'>
                        {formatNumber(row.totalThermalResistance, 3)}
                      </TableCell>
                      <TableCell>
                        {effectiveMode ? (
                          <span className={inherited ? 'text-muted-foreground text-xs' : 'text-sm'}>
                            {MODE_LABELS[effectiveMode]}
                            {inherited ? '（继承）' : ''}
                          </span>
                        ) : (
                          <span className='text-muted-foreground text-xs'>未设置</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.recommendPriority ?? (
                          <span className='text-muted-foreground text-xs'>
                            {selectedSet.recommendPriority === null
                              ? '—'
                              : `${selectedSet.recommendPriority}（继承）`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className='text-muted-foreground text-xs'>
                        {row.sourcePageLabel ?? '未标页次'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={row.pageLabelVerified ? 'secondary' : 'destructive'}>
                          {row.pageLabelVerified ? '已核验' : '待核验'}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-muted-foreground text-xs'>
                        {row.evidenceSource}
                        {row.evidenceRef ? ` · ${row.evidenceRef}` : ''}
                        {` · ${row.evidenceLevel} 级`}
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>

          <DataTablePagination
            page={rowPage}
            pageSize={rowPageSize}
            total={rowTotal}
            onPageChange={setRowPage}
            onPageSizeChange={(size) => {
              setRowPageSize(size)
              setRowPage(1)
            }}
          />
        </PageCard>
      ) : null}
    </Page>
  )
}
