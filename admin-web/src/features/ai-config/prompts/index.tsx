import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { fetchAiPrompts } from '@/api/modules/ai'
import type { AiPromptTemplate, AiScene } from '@/types/ai'
import { usePermissions } from '@/hooks/use-permissions'
import {
  formatDateTime,
  resolveErrorMessage,
} from '@/features/ai-config/lib/format'
import {
  aiPromptVersionMeta,
  aiSceneDescription,
  aiSceneLabel,
  AI_SCENE_META,
  AI_SCENE_VALUES,
} from '@/features/ai-config/lib/labels'
import {
  DataTableSkeleton,
  DataTableState,
} from '@/components/data-table/data-table-state'
import { DataTablePagination } from '@/components/data-table/pagination'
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
import { PromptCreateDialog } from './components/prompt-create-dialog'
import { PromptWorkspace } from './components/prompt-workspace'

const PAGE_SIZE = 20
const COLUMN_COUNT = 7

const ACTION_TH = 'sticky right-0 z-30 w-24 bg-table-header shadow-sticky-right'
const ACTION_TD =
  'sticky right-0 z-10 w-24 bg-card shadow-sticky-right group-hover/row:bg-table-row-hover'

type SceneFilter = 'all' | AiScene

/**
 * AI 基础指令：按场景维护提示词模板与版本。
 * 核心链路：新建草稿 → 编辑草稿 → 发布指定版本 → 停用 / 回滚 / 版本对比。
 */
export function AiPromptsPage() {
  const { can } = usePermissions()
  const canAdd = can(['system:ai:prompt:add'])
  const canEdit = can(['system:ai:prompt:edit'])
  const canPublish = can(['system:ai:prompt:publish'])
  const canRemove = can(['system:ai:prompt:remove'])

  const [draft, setDraft] = useState<{ keyword: string, scene: SceneFilter }>({
    keyword: '',
    scene: 'all',
  })
  const [applied, setApplied] = useState<{ keyword: string, scene: SceneFilter }>({
    keyword: '',
    scene: 'all',
  })
  const [page, setPage] = useState(1)
  const [createOpen, setCreateOpen] = useState(false)
  const [workspacePrompt, setWorkspacePrompt] = useState<AiPromptTemplate | null>(
    null
  )

  const listQuery = useQuery({
    queryFn: ({ signal }) => fetchAiPrompts(signal),
    queryKey: ['ai-prompts'],
  })

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])

  const filtered = useMemo(() => {
    const keyword = applied.keyword.trim().toLocaleLowerCase()
    return items.filter((item) => {
      if (applied.scene !== 'all' && item.scene !== applied.scene) {
        return false
      }
      if (!keyword) {
        return true
      }
      return [item.name, item.code, item.description ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(keyword)
      )
    })
  }, [applied, items])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const rows = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  )

  const applySearch = () => {
    setApplied(draft)
    setPage(1)
  }

  const resetSearch = () => {
    const empty = { keyword: '', scene: 'all' as SceneFilter }
    setDraft(empty)
    setApplied(empty)
    setPage(1)
  }

  return (
    <Page>
      <PageHeader
        title='AI 基础指令'
        actions={
          <>
            <Button
              disabled={listQuery.isFetching}
              variant='outline'
              onClick={() => void listQuery.refetch()}
            >
              <RotateCcw />
              刷新
            </Button>
            {canAdd ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus />
                新建提示词
              </Button>
            ) : null}
          </>
        }
      />

      <PageCard className='flex flex-wrap items-end gap-3 p-4'>
        <div className='grid gap-1.5'>
          <span className='text-sm leading-5 font-medium text-foreground'>关键词</span>
          <Input
            className='w-56'
            placeholder='名称、编码或描述'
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
          <span className='text-sm leading-5 font-medium text-foreground'>场景</span>
          <Select
            items={[
              { label: '全部场景', value: 'all' },
              ...AI_SCENE_VALUES.map((value) => ({
                label: AI_SCENE_META[value].label,
                value,
              })),
            ]}
            value={draft.scene}
            onValueChange={(value) =>
              setDraft((prev) => ({
                ...prev,
                scene: (value ?? 'all') as SceneFilter,
              }))
            }
          >
            <SelectTrigger className='w-40'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>全部场景</SelectItem>
              {AI_SCENE_VALUES.map((value) => (
                <SelectItem key={value} value={value}>
                  {AI_SCENE_META[value].label}
                </SelectItem>
              ))}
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
          className='min-w-5xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>场景</TableHead>
              <TableHead className='w-72'>名称</TableHead>
              <TableHead className='w-24'>版本</TableHead>
              <TableHead className='w-24'>状态</TableHead>
              <TableHead className='w-20'>启用</TableHead>
              <TableHead className='w-40'>更新时间</TableHead>
              <TableHead className={ACTION_TH}>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isPending ? (
              <DataTableSkeleton columnCount={COLUMN_COUNT} rows={6} />
            ) : listQuery.isError ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description={resolveErrorMessage(listQuery.error)}
                variant='error'
                onRetry={() => void listQuery.refetch()}
              />
            ) : rows.length === 0 ? (
              <DataTableState
                colSpan={COLUMN_COUNT}
                description='可新建草稿，编辑后发布即可生效。'
                title='暂无提示词模板'
                variant='empty'
              />
            ) : (
              rows.map((prompt) => {
                const meta = aiPromptVersionMeta(prompt.status)
                return (
                  <TableRow key={prompt.id}>
                    <TableCell>
                      <div className='min-w-0'>
                        <p className='text-sm text-foreground'>
                          {aiSceneLabel(prompt.scene)}
                        </p>
                        <p className='truncate text-xs text-muted-foreground'>
                          {aiSceneDescription(prompt.scene)}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='min-w-0'>
                        <p className='truncate text-sm text-foreground'>
                          {prompt.name}
                        </p>
                        <p className='truncate font-mono text-xs text-muted-foreground'>
                          {prompt.code}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground tabular-nums'>
                      {prompt.version ? `v${prompt.version}` : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={meta.tone}>{meta.label}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge dot variant={prompt.enabled ? 'success' : 'secondary'}>
                        {prompt.enabled ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {formatDateTime(prompt.updatedAt)}
                    </TableCell>
                    <TableCell className={ACTION_TD}>
                      <Button
                        size='inline'
                        variant='link'
                        onClick={() => setWorkspacePrompt(prompt)}
                      >
                        配置
                      </Button>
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
          page={currentPage}
          pageSize={PAGE_SIZE}
          total={filtered.length}
          onPageChange={setPage}
        />
      </PageCard>

      <PromptCreateDialog
        defaultScene={applied.scene === 'all' ? 'general_chat' : applied.scene}
        open={createOpen}
        onOpenChange={setCreateOpen}
      />

      <PromptWorkspace
        canEdit={canEdit}
        canPublish={canPublish}
        canRemove={canRemove}
        open={Boolean(workspacePrompt)}
        prompt={workspacePrompt}
        onOpenChange={(open) => {
          if (!open) {
            setWorkspacePrompt(null)
          }
        }}
      />
    </Page>
  )
}

export default AiPromptsPage
