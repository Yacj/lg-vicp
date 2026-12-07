import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Download,
  File,
  FileArchive,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MoreHorizontal,
  Music,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Video,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  completeFileUpload,
  createUploadIntent,
  deleteFilePermanently,
  fetchFileCenterFiles,
  fetchFileCenterSummary,
  fetchFileDownloadUrl,
  fetchFilePreview,
  putObjectWithProgress,
  recycleFile,
  renameFile,
  restoreFile,
  type FileCenterCategory,
  type FileCenterItem,
} from '@/api/modules/files'
import { formatBytes } from '@/lib/format-bytes'
import { cn } from '@/lib/utils'
import { useExitPresence } from '@/hooks/use-exit-presence'
import { usePermissions } from '@/hooks/use-permissions'
import { BusinessError, HttpRequestError } from '@/types/error'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination } from '@/components/data-table/pagination'
import { Page, PageCard, PageToolbar } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'

const PAGE_SIZE = 24

const CATEGORIES: Array<{
  id: FileCenterCategory
  label: string
  icon: typeof LayoutGrid
}> = [
  { id: 'all', label: '全部', icon: LayoutGrid },
  { id: 'image', label: '图片', icon: ImageIcon },
  { id: 'document', label: '文档', icon: FileText },
  { id: 'video', label: '视频', icon: Video },
  { id: 'audio', label: '音频', icon: Music },
  { id: 'archive', label: '压缩包', icon: FileArchive },
  { id: 'other', label: '其他', icon: File },
  { id: 'recycle', label: '回收站', icon: Trash2 },
]

const FILE_CENTER_MIME_BY_EXT: Record<string, string> = {
  aac: 'audio/mp4',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  dwg: 'application/acad',
  dxf: 'application/dxf',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  m4a: 'audio/mp4',
  md: 'text/markdown',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  png: 'image/png',
  ppt: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  wav: 'audio/wav',
  webp: 'image/webp',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
}

const FILE_CENTER_MIMES = new Set(Object.values(FILE_CENTER_MIME_BY_EXT))

type PendingAction =
  | { kind: 'recycle'; file: FileCenterItem }
  | { kind: 'restore'; file: FileCenterItem }
  | { kind: 'delete'; file: FileCenterItem }

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index >= 0 ? fileName.slice(index + 1).toLowerCase() : ''
}

function resolveFileCenterMime(file: File): string | null {
  if (FILE_CENTER_MIMES.has(file.type)) return file.type
  return FILE_CENTER_MIME_BY_EXT[extensionOf(file.name)] ?? null
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : format(date, 'yyyy-MM-dd HH:mm')
}

function FileGlyph({ item }: { item: FileCenterItem }) {
  const category = CATEGORIES.find((entry) => {
    if (item.mimeType.startsWith('image/')) return entry.id === 'image'
    if (item.mimeType.startsWith('video/')) return entry.id === 'video'
    if (item.mimeType.startsWith('audio/')) return entry.id === 'audio'
    return false
  })
  const Icon = category?.icon ?? FileText
  return (
    <div className='flex size-16 items-center justify-center rounded-md bg-muted text-muted-foreground'>
      <Icon className='size-7' />
    </div>
  )
}

function FileThumb({ item }: { item: FileCenterItem }) {
  const previewQuery = useQuery({
    enabled: item.mimeType.startsWith('image/') && item.status !== 'RECYCLED',
    queryFn: () => fetchFilePreview(item.id),
    queryKey: ['file-center-preview', item.id],
    staleTime: 60_000,
  })
  const url = previewQuery.data?.mode === 'INLINE' ? previewQuery.data.url : undefined
  if (!url) return <FileGlyph item={item} />
  return (
    <img
      alt=''
      className='size-16 rounded-md object-cover'
      src={url}
    />
  )
}

export function SystemFilesPage() {
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const canUpload = can(['file:center:upload'])
  const canManage = can(['file:center:manage'])

  const [category, setCategory] = useState<FileCenterCategory>('all')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [renaming, setRenaming] = useState<FileCenterItem | null>(null)
  const [nextName, setNextName] = useState('')
  const { present, onOpenChangeComplete } = useExitPresence(Boolean(renaming))

  const summaryQuery = useQuery({
    queryFn: ({ signal }) => fetchFileCenterSummary(signal),
    queryKey: ['file-center-summary'],
  })
  const listQuery = useQuery({
    queryFn: ({ signal }) =>
      fetchFileCenterFiles(
        {
          category,
          keyword: keyword.trim() || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
        signal
      ),
    queryKey: ['file-center-files', category, keyword, page],
  })

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['file-center-summary'] })
    void queryClient.invalidateQueries({ queryKey: ['file-center-files'] })
  }

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const mime = resolveFileCenterMime(file)
        if (!mime) throw new Error(`${file.name} 的类型暂不支持`)
        const intent = await createUploadIntent({
          fileCenter: true,
          fileName: file.name,
          mimeType: mime,
          purpose: 'GENERAL',
          sizeBytes: file.size,
        })
        if (intent.mode === 'REUSE') continue
        await putObjectWithProgress({
          blob: file,
          headers: intent.headers,
          url: intent.uploadUrl,
        })
        await completeFileUpload(intent.fileId)
      }
    },
    onSuccess: () => {
      toast.success('文件已上传')
      setPage(1)
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const renameMutation = useMutation({
    mutationFn: (input: { id: string; originalName: string }) =>
      renameFile(input.id, input.originalName),
    onSuccess: () => {
      toast.success('文件已重命名')
      setRenaming(null)
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  const actionMutation = useMutation({
    mutationFn: async (action: PendingAction) => {
      if (action.kind === 'recycle') return recycleFile(action.file.id)
      if (action.kind === 'restore') return restoreFile(action.file.id)
      return deleteFilePermanently(action.file.id)
    },
    onSuccess: (_result, action) => {
      toast.success(
        action.kind === 'recycle'
          ? '已移入回收站'
          : action.kind === 'restore'
            ? '文件已恢复'
            : '文件已永久删除'
      )
      setPending(null)
      refresh()
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  async function openFile(item: FileCenterItem) {
    try {
      const preview = await fetchFilePreview(item.id)
      if (preview.mode === 'INLINE' && preview.url) {
        window.open(preview.url, '_blank', 'noopener,noreferrer')
        return
      }
      const download = await fetchFileDownloadUrl(item.id)
      window.open(download.url, '_blank', 'noopener,noreferrer')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const items = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0
  const counts = summaryQuery.data?.counts
  const recycled = category === 'recycle'

  return (
    <Page className='min-w-0'>
      <div className='flex min-h-0 min-w-0 flex-1 items-stretch gap-4'>
        <PageCard className='flex w-56 shrink-0 flex-col p-2'>
          <div className='flex flex-col gap-1'>
            {CATEGORIES.map((entry) => {
              const Icon = entry.icon
              const active = category === entry.id
              const separated = entry.id === 'recycle'
              return (
                <button
                  key={entry.id}
                  className={cn(
                    'flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm',
                    separated && 'mt-2 border-t border-split pt-3',
                    active
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-muted'
                  )}
                  type='button'
                  onClick={() => {
                    setCategory(entry.id)
                    setPage(1)
                  }}
                >
                  <Icon className='size-4 shrink-0' />
                  <span className='min-w-0 flex-1 truncate'>{entry.label}</span>
                  <span className='text-xs text-muted-foreground'>
                    {counts?.[entry.id] ?? 0}
                  </span>
                </button>
              )
            })}
          </div>
          <div className='mt-auto border-t border-split px-3 py-3'>
            <div className='mb-2 flex items-center justify-between text-xs text-muted-foreground'>
              <span>已用空间</span>
              <span>{formatBytes(summaryQuery.data?.usedBytes ?? 0)}</span>
            </div>
            <div className='h-1.5 overflow-hidden rounded-full bg-muted'>
              <div
                className='h-full bg-primary'
                style={{ width: (summaryQuery.data?.usedBytes ?? 0) > 0 ? '100%' : '0%' }}
              />
            </div>
            <div className='mt-2 text-xs text-muted-foreground'>
              共 {summaryQuery.data?.fileCount ?? 0} 个文件
            </div>
          </div>
        </PageCard>

        <PageCard className='flex min-h-0 min-w-0 flex-1 flex-col'>
          <PageToolbar className='border-b border-split px-4 py-3'>
            <div className='relative w-full max-w-xs'>
              <Search className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='搜索文件名...'
                value={keyword}
                onChange={(event) => {
                  setKeyword(event.target.value)
                  setPage(1)
                }}
              />
            </div>
            <div className='ms-auto flex items-center gap-2'>
              <Button
                size='icon'
                variant={view === 'grid' ? 'secondary' : 'ghost'}
                onClick={() => setView('grid')}
              >
                <LayoutGrid className='size-4' />
                <span className='sr-only'>网格</span>
              </Button>
              <Button
                size='icon'
                variant={view === 'list' ? 'secondary' : 'ghost'}
                onClick={() => setView('list')}
              >
                <List className='size-4' />
                <span className='sr-only'>列表</span>
              </Button>
              {canUpload && !recycled ? (
                <Button
                  disabled={uploadMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className='size-4' />
                  上传文件
                </Button>
              ) : null}
              <input
                ref={fileInputRef}
                accept='.png,.jpg,.jpeg,.gif,.webp,.svg,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.zip,.mp4,.mov,.mp3,.wav,.dwg,.dxf'
                className='hidden'
                multiple
                type='file'
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? [])
                  event.target.value = ''
                  if (selected.length > 0) uploadMutation.mutate(selected)
                }}
              />
            </div>
          </PageToolbar>

          {listQuery.isError ? (
            <FileNotice
              title='文件列表加载失败'
              description={errorMessage(listQuery.error)}
            />
          ) : listQuery.isLoading ? (
            <FileNotice title='正在加载文件' />
          ) : items.length === 0 ? (
            <FileNotice
              title={recycled ? '回收站是空的' : '还没有文件'}
              description={
                recycled
                  ? '移入回收站的文件会显示在这里。'
                  : '上传后可以在这里预览、重命名和删除。'
              }
            />
          ) : view === 'grid' ? (
            <div className='grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 p-4'>
              {items.map((item) => (
                <div
                  key={item.id}
                  className='group relative flex min-w-0 flex-col items-center gap-2 rounded-lg px-2 py-3 hover:bg-muted'
                >
                  <button
                    className='flex w-full min-w-0 flex-col items-center gap-2'
                    type='button'
                    title={item.originalName}
                    onClick={() => void openFile(item)}
                  >
                    <FileThumb item={item} />
                    <span className='w-full truncate text-center text-sm'>{item.originalName}</span>
                    <span className='text-xs text-muted-foreground'>{formatBytes(item.sizeBytes)}</span>
                  </button>
                  <div className='absolute top-1 right-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100'>
                    <FileActions
                      canManage={canManage}
                      item={item}
                      recycled={recycled}
                      onOpen={() => void openFile(item)}
                      onPending={setPending}
                      onRename={(file) => {
                        setRenaming(file)
                        setNextName(file.originalName)
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className='flex flex-col divide-y divide-split px-2'>
              {items.map((item) => (
                <div key={item.id} className='flex items-center gap-3 px-2 py-3'>
                  <button className='flex min-w-0 flex-1 items-center gap-3 text-left' type='button' onClick={() => void openFile(item)}>
                    <FileThumb item={item} />
                    <span className='min-w-0 flex-1'>
                      <span className='block truncate text-sm'>{item.originalName}</span>
                      <span className='text-xs text-muted-foreground'>
                        {formatBytes(item.sizeBytes)} · {item.uploaderName || '未知上传人'} · {formatTime(item.createdAt)}
                      </span>
                    </span>
                  </button>
                  <FileActions
                    canManage={canManage}
                    item={item}
                    recycled={recycled}
                    onOpen={() => void openFile(item)}
                    onPending={setPending}
                    onRename={(file) => {
                      setRenaming(file)
                      setNextName(file.originalName)
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          <DataTablePagination
            className='mt-auto border-t border-split px-4 py-3'
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPageChange={setPage}
          />
        </PageCard>
      </div>

      <Dialog
        open={Boolean(renaming)}
        onOpenChange={(open) => {
          if (!open && !renameMutation.isPending) setRenaming(null)
        }}
        onOpenChangeComplete={onOpenChangeComplete}
      >
        <DialogContent>
          {present && renaming ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const name = nextName.trim()
                if (!name) return
                renameMutation.mutate({ id: renaming.id, originalName: name })
              }}
            >
              <DialogHeader>
                <DialogTitle>重命名</DialogTitle>
              </DialogHeader>
              <Input
                className='my-4'
                value={nextName}
                onChange={(event) => setNextName(event.target.value)}
              />
              <DialogFooter>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => setRenaming(null)}
                >
                  取消
                </Button>
                <Button disabled={renameMutation.isPending} type='submit'>
                  保存
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        destructive={pending?.kind !== 'restore'}
        handleConfirm={() => {
          if (pending) actionMutation.mutate(pending)
        }}
        isLoading={actionMutation.isPending}
        open={Boolean(pending)}
        title={
          pending?.kind === 'delete'
            ? '永久删除文件'
            : pending?.kind === 'restore'
              ? '恢复文件'
              : '移入回收站'
        }
        confirmText={pending?.kind === 'delete' ? '永久删除' : '确定'}
        desc={
          pending?.kind === 'delete'
            ? `将从对象存储删除「${pending.file.originalName}」，此操作不能恢复。`
            : pending?.kind === 'restore'
              ? `恢复「${pending?.file.originalName}」后可以继续访问。`
              : `「${pending?.file.originalName ?? ''}」会进入回收站。正在被业务引用的文件不能移入。`
        }
        onOpenChange={(open) => {
          if (!open && !actionMutation.isPending) setPending(null)
        }}
      />
    </Page>
  )
}

function FileNotice({
  title,
  description,
}: {
  title: string
  description?: string
}) {
  return (
    <div className='flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center'>
      <p className='text-sm text-foreground'>{title}</p>
      {description ? (
        <p className='text-xs text-muted-foreground'>{description}</p>
      ) : null}
    </div>
  )
}

function FileActions({
  item,
  recycled,
  canManage,
  onOpen,
  onRename,
  onPending,
}: {
  item: FileCenterItem
  recycled: boolean
  canManage: boolean
  onOpen: () => void
  onRename: (file: FileCenterItem) => void
  onPending: (action: PendingAction) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size='icon' variant='ghost'>
            <MoreHorizontal className='size-4' />
            <span className='sr-only'>文件操作</span>
          </Button>
        }
      />
      <DropdownMenuContent align='end'>
        {recycled ? null : (
          <DropdownMenuItem onClick={onOpen}>
            <Download className='size-4' />
            打开
          </DropdownMenuItem>
        )}
        {canManage && !recycled ? (
          <DropdownMenuItem onClick={() => onRename(item)}>
            <Pencil className='size-4' />
            重命名
          </DropdownMenuItem>
        ) : null}
        {canManage && !recycled ? (
          <DropdownMenuItem onClick={() => onPending({ kind: 'recycle', file: item })}>
            <Trash2 className='size-4' />
            移入回收站
          </DropdownMenuItem>
        ) : null}
        {canManage && recycled ? (
          <DropdownMenuItem onClick={() => onPending({ kind: 'restore', file: item })}>
            <RotateCcw className='size-4' />
            恢复
          </DropdownMenuItem>
        ) : null}
        {canManage && recycled ? (
          <DropdownMenuItem onClick={() => onPending({ kind: 'delete', file: item })}>
            <Trash2 className='size-4' />
            永久删除
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default SystemFilesPage
