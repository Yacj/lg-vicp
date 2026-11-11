import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { COMPANY_PERMISSIONS, type CompanyQualification } from '@/types/company'
import { BusinessError, HttpRequestError } from '@/types/error'
import { ExternalLink, FileText, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import {
  deleteCompanyQualification,
  fetchCompanyQualifications,
} from '@/api/modules/company'
import {
  companyAttachmentLabel,
  companyExpiryMeta,
  summarizeQualifications,
} from '@/lib/company'
import { usePermissions } from '@/hooks/use-permissions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { QualificationDialog } from './components/qualification-dialog'

const QUALIFICATIONS_KEY = ['company-qualifications'] as const
const COLUMN_COUNT = 6

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

function sortQualifications(
  items: readonly CompanyQualification[]
): CompanyQualification[] {
  return [...items].sort((left, right) => {
    if (left.sortOrder !== right.sortOrder) {
      return left.sortOrder - right.sortOrder
    }
    return left.name.localeCompare(right.name, 'zh-Hans-CN')
  })
}

/**
 * 企业资质：资质证书的增删改与预览。
 *
 * 与「企业简介」共用同一份企业资料，但资质独立增删改，
 * 上传的附件同时用于 APP「关于我们」与报告附录。
 */
export function CompanyCertificatesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const canAdd = can([COMPANY_PERMISSIONS.create])
  const canEdit = can([COMPANY_PERMISSIONS.update])
  const canRemove = can([COMPANY_PERMISSIONS.delete])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<CompanyQualification | null>(null)
  const [pendingDelete, setPendingDelete] =
    useState<CompanyQualification | null>(null)

  const query = useQuery({
    queryFn: ({ signal }) => fetchCompanyQualifications(signal),
    queryKey: QUALIFICATIONS_KEY,
  })

  const items = useMemo(
    () => sortQualifications(query.data?.items ?? []),
    [query.data]
  )
  const summary = useMemo(() => summarizeQualifications(items), [items])

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: QUALIFICATIONS_KEY })
    // 企业简介页展示资质数量，一并失效
    await queryClient.invalidateQueries({ queryKey: ['company-profile'] })
  }

  const deleteMutation = useMutation({
    mutationFn: (item: CompanyQualification) =>
      deleteCompanyQualification(item.id),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setPendingDelete(null)
      await refreshAll()
    },
  })

  const openCreate = () => {
    setEditing(null)
    setDialogOpen(true)
  }

  const openEdit = (item: CompanyQualification) => {
    setEditing(item)
    setDialogOpen(true)
  }

  const preview = (item: CompanyQualification) => {
    if (!item.previewUrl) {
      toast.error('该资质附件暂无可用的预览地址')
      return
    }
    window.open(item.previewUrl, '_blank', 'noopener,noreferrer')
  }

  return (
    <Page>
      <PageHeader
        title='企业资质'
        actions={
          <>
            <Button
              disabled={query.isFetching}
              variant='outline'
              onClick={() => void query.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd && (
              <Button onClick={openCreate}>
                <Plus />
                新增资质
              </Button>
            )}
          </>
        }
      />

      <div className='grid gap-3 sm:grid-cols-3'>
        <StatCard label='资质总数' value={summary.total} />
        <StatCard
          muted={summary.expiring === 0}
          label='30 天内到期'
          value={summary.expiring}
        />
        <StatCard
          muted={summary.expired === 0}
          label='已过期'
          tone='danger'
          value={summary.expired}
        />
      </div>

      <PageCard className='overflow-hidden p-0'>
        <Table
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
          fixed
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-64'>资质名称</TableHead>
              <TableHead className='w-28'>附件</TableHead>
              <TableHead className='w-40'>证书编号</TableHead>
              <TableHead className='w-56'>有效期</TableHead>
              <TableHead className='w-16'>排序</TableHead>
              <TableHead className='w-44'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={5} />
            ) : query.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={errorMessage(query.error)}
                variant='error'
                onRetry={() => void query.refetch()}
              />
            ) : items.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='上传营业执照、资质证书等文件后，C 端「关于我们」会按排序展示。'
                title='还没有企业资质'
                variant='empty'
              />
            ) : (
              items.map((item) => {
                const expiry = companyExpiryMeta(item.expireDate)
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className='flex min-w-0 items-center gap-2'>
                        <span className='flex size-8 shrink-0 items-center justify-center rounded-sm border border-input bg-fill'>
                          <FileText className='size-4 text-muted-foreground' />
                        </span>
                        <div className='min-w-0'>
                          <p className='truncate text-sm text-foreground'>
                            {item.name}
                          </p>
                          {item.fileId ? null : (
                            <p className='text-xs text-warning'>附件缺失</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {companyAttachmentLabel(item.mimeType)}
                    </TableCell>
                    <TableCell>
                      <span className='font-mono text-xs text-muted-foreground'>
                        {item.certificateNo || '—'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-wrap items-center gap-2 whitespace-nowrap'>
                        <span className='text-sm text-foreground tabular-nums'>
                          {item.expireDate || '长期有效'}
                        </span>
                        {item.expireDate ? (
                          <Badge dot variant={expiry.tone}>
                            {expiry.label}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className='text-muted-foreground tabular-nums'>
                      {item.sortOrder}
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-3'>
                        <Button
                          size='inline'
                          variant='link'
                          onClick={() => preview(item)}
                        >
                          <ExternalLink />
                          预览
                        </Button>
                        {canEdit && (
                          <Button
                            size='inline'
                            variant='link'
                            onClick={() => openEdit(item)}
                          >
                            编辑
                          </Button>
                        )}
                        {canRemove && (
                          <Button
                            className='text-destructive hover:text-destructive/80'
                            size='inline'
                            variant='link'
                            onClick={() => setPendingDelete(item)}
                          >
                            删除
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
        <div className='border-t border-split px-4 py-3 text-sm text-muted-foreground'>
          共 {summary.total} 项资质
        </div>
      </PageCard>

      <QualificationDialog
        item={editing}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshAll}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title='删除资质'
        desc={`确认删除「${pendingDelete?.name ?? ''}」吗？删除后 APP「关于我们」与报告将不再展示该资质。`}
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) =>
          !open && !deleteMutation.isPending && setPendingDelete(null)
        }
        handleConfirm={() => {
          if (pendingDelete) {
            deleteMutation.mutate(pendingDelete)
          }
        }}
      />
    </Page>
  )
}

function StatCard({
  label,
  value,
  muted,
  tone,
}: {
  label: string
  value: number
  muted?: boolean
  tone?: 'danger'
}) {
  return (
    <PageCard className='flex items-center justify-between gap-3 px-4 py-3'>
      <span className='text-sm text-muted-foreground'>{label}</span>
      <span
        className={
          muted
            ? 'text-lg leading-7 font-semibold text-muted-foreground tabular-nums'
            : tone === 'danger'
              ? 'text-lg leading-7 font-semibold text-destructive tabular-nums'
              : 'text-lg leading-7 font-semibold text-foreground tabular-nums'
        }
      >
        {value}
      </span>
    </PageCard>
  )
}

export default CompanyCertificatesPage
