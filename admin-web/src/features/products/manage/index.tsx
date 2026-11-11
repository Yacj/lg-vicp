import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteCatalogProduct,
  fetchCatalogProducts,
} from '@/api/modules/catalog-products'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  CatalogProduct,
  CatalogProductStatus,
} from '@/types/catalog-product'
import {
  catalogProductStatusMeta,
  formatNullableNumber,
  PRODUCT_SPEC_CLASS_LABELS,
} from '@/lib/catalog-product'
import { usePermissions } from '@/hooks/use-permissions'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { ProductFormDialog } from '../components/product-form-dialog'

const PAGE_SIZE = 20
const COLUMN_COUNT = 9

const ACTION_TH =
  'sticky right-0 z-30 w-32 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-32 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type StatusFilter = 'all' | CatalogProductStatus

interface SearchQuery {
  keyword: string
  status: StatusFilter
}

function createSearchQuery(): SearchQuery {
  return { keyword: '', status: 'all' }
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

export function ProductManagePage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()

  const [draft, setDraft] = useState<SearchQuery>(createSearchQuery)
  const [applied, setApplied] = useState<SearchQuery>(createSearchQuery)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<CatalogProduct | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<CatalogProduct | null>(null)

  const canAdd = can(['system:md:product:add'])
  const canEdit = can(['system:md:product:edit'])
  const canRemove = can(['system:md:product:remove'])

  const params = useMemo(
    () => ({
      keyword: applied.keyword.trim() || undefined,
      page,
      pageSize,
      status: applied.status === 'all' ? undefined : applied.status,
    }),
    [applied, page, pageSize]
  )

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchCatalogProducts(params, signal),
    queryKey: ['catalog-products', params],
  })

  const rows = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['catalog-products'] }),
    [queryClient]
  )

  const deleteMutation = useMutation({
    mutationFn: (product: CatalogProduct) => deleteCatalogProduct(product.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDeleteTarget(null)
      await refresh()
    },
  })

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (product: CatalogProduct) => {
    setEditing(product)
    setFormOpen(true)
  }

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = createSearchQuery()
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  return (
    <Page>
      <PageHeader
        title='产品管理'
        actions={
          canAdd ? (
            <Button onClick={openCreate}>
              <Plus />
              新增产品
            </Button>
          ) : null
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            关键词
          </span>
          <Input
            className='w-56'
            placeholder='产品名称'
            value={draft.keyword}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, keyword: event.target.value }))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                applySearch()
              }
            }}
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>
            状态
          </span>
          <Select
            items={[
              { label: '全部状态', value: 'all' },
              { label: '启用', value: 'ACTIVE' },
              { label: '停用', value: 'DISABLED' },
            ]}
            value={draft.status}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                status: (value ?? 'all') as StatusFilter,
              }))
            }
          >
            <SelectTrigger className='w-32'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部状态</SelectItem>
              <SelectItem value='ACTIVE'>启用</SelectItem>
              <SelectItem value='DISABLED'>停用</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant='outline' onClick={applySearch}>
          查询
        </Button>
        <Button variant='outline' onClick={resetSearch}>
          <RotateCcw />
          重置
        </Button>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <Table
          fixed
          className='min-w-7xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead>产品名称</TableHead>
              <TableHead className='w-28'>产品类型</TableHead>
              <TableHead className='w-24'>规格分类</TableHead>
              <TableHead className='w-30'>导热系数 λ</TableHead>
              <TableHead className='w-30'>修正系数 α</TableHead>
              <TableHead className='w-32'>可选厚度</TableHead>
              <TableHead className='w-22'>状态</TableHead>
              <TableHead className='w-38'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                variant='error'
                colSpan={COLUMN_COUNT}
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                variant='empty'
                colSpan={COLUMN_COUNT}
                title='暂无产品'
                description='可新增第一个产品'
              />
            ) : (
              rows.map((product) => {
                const status = catalogProductStatusMeta[product.status]
                return (
                  <TableRow key={product.id}>
                    <TableCell>
                      <div className='truncate font-medium'>{product.name}</div>
                    </TableCell>
                    <TableCell>{product.productType || '—'}</TableCell>
                    <TableCell>
                      {product.specClass
                        ? (PRODUCT_SPEC_CLASS_LABELS[product.specClass] ??
                          `${product.specClass}型`)
                        : '未指定'}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {formatNullableNumber(product.thermalConductivity)}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {formatNullableNumber(product.correctionFactor)}
                    </TableCell>
                    <TableCell>
                      <div className='truncate'>
                        {(product.thicknessOptionsMm ?? []).join('、') || '—'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={status.tone}>
                        {status.label}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatDateTime(product.updatedAt)}
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <div className='flex items-center gap-3'>
                        {canEdit && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(product)}
                          >
                            编辑
                          </Button>
                        )}
                        {canRemove && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={<Button size='inline' variant='link' />}
                            >
                              <MoreHorizontal />
                              <span className='sr-only'>更多操作</span>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align='end' className='w-32'>
                              <DropdownMenuItem
                                variant='destructive'
                                onClick={() => setDeleteTarget(product)}
                              >
                                删除
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                        {!canEdit && !canRemove && (
                          <span className='text-sm text-muted-foreground'>—</span>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
        <DataTablePagination
          className='border-t border-split'
          isFetching={listQuery.isFetching}
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setPage(1)
          }}
        />
      </PageCard>

      <ProductFormDialog
        open={formOpen}
        product={editing}
        onOpenChange={setFormOpen}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title='删除产品'
        desc={
          deleteTarget ? `确认删除产品「${deleteTarget.name}」吗？` : ''
        }
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) =>
          !open && !deleteMutation.isPending && setDeleteTarget(null)
        }
        handleConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate(deleteTarget)
          }
        }}
      />
    </Page>
  )
}

export default ProductManagePage
