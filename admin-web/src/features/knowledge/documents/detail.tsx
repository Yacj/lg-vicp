import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { KnowledgeDocumentVersion } from '@/types/knowledge'
import { toast } from 'sonner'
import {
  approveKnowledgeVersion,
  cloneKnowledgeVersionAsDraft,
  deleteKnowledgeDocument,
  disableKnowledgeVersion,
  enableKnowledgeVersion,
  fetchKnowledgeDocumentDetail,
  fetchKnowledgeWorkspace,
  fetchVersionIndex,
  fetchVersionPages,
  publishKnowledgeVersion,
  rebuildVersionIndex,
  rebuildVersionIndexMaintenance,
  restartKnowledgeParse,
  startKnowledgeParse,
  updateKnowledgeDocument,
  updateVersionUsageMode,
} from '@/api/modules/knowledge'
import {
  isKnowledgeVersionEditable,
  knowledgeCategoryName,
  knowledgeUserStatusMeta,
  knowledgeVersionStatusMeta,
} from '@/lib/knowledge'
import { usePermissions } from '@/hooks/use-permissions'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Page, PageCard } from '@/components/layout/page'
import { useKnowledgeCategories } from '../hooks/use-knowledge-categories'
import {
  KnowledgeCloneDialog,
  KnowledgeEditDocumentDialog,
  KnowledgeReplaceFileDialog,
  type EditDocumentValues,
} from './components/knowledge-file-dialogs'
import { KnowledgeOverview } from './components/knowledge-overview'
import { KnowledgePageGallery } from './components/knowledge-page-gallery'
import { KnowledgePublishDrawer } from './components/knowledge-publish-drawer'
import { KnowledgeRecognitionReview } from './components/knowledge-recognition-review'
import {
  KnowledgeFailurePanel,
  KnowledgeParseStatusCard,
  KnowledgeSearchablePanel,
} from './components/knowledge-status-panels'
import { KnowledgeTestPanel } from './components/knowledge-test-panel'
import { KnowledgeVersionDrawer } from './components/knowledge-version-drawer'
import { KnowledgeWorkspaceHeader } from './components/knowledge-workspace-header'

type TabKey = 'overview' | 'gallery' | 'recognition' | 'test'

type DialogKind =
  'edit' | 'clone' | 'replace' | 'versions' | 'publish' | 'delete' | null

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '操作失败，请稍后重试'
}

/** 解析中按 3s 轮询工作区；识别进度由核对面板自己轮询 */
function pollingInterval(status: string | undefined): number | false {
  return status === 'PARSING' || status === 'PENDING_PARSE' ? 3000 : false
}

export interface KnowledgeDetailPageProps {
  documentId: string
}

export function KnowledgeDetailPage({ documentId }: KnowledgeDetailPageProps) {
  const { can } = usePermissions()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const categoriesQuery = useKnowledgeCategories()

  const [tab, setTab] = useState<TabKey>('overview')
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [focusPhysicalPageNumber, setFocusPhysicalPageNumber] = useState<
    number | null
  >(null)
  const [moreConfirm, setMoreConfirm] = useState<'disable' | 'enable' | null>(
    null
  )

  const canEdit = can(['system:knowledge:doc:edit'])
  const canParse = can(['system:knowledge:doc:parse'])
  const canApprove = can(['system:knowledge:doc:approve'])
  const canPublish = can(['system:knowledge:doc:publish'])
  const canRemove = can(['system:knowledge:doc:remove'])
  const canTest = can(['system:knowledge:search:answer'])
  const canReview = can([
    'system:knowledge:page:review',
    'system:knowledge:page:confirm',
  ])
  const canRecognize = can(['system:knowledge:page:recognize'])

  const detailQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeDocumentDetail(documentId, signal),
    queryKey: ['knowledge-document', documentId],
  })

  const workspaceQuery = useQuery({
    queryFn: ({ signal }) => fetchKnowledgeWorkspace(documentId, signal),
    queryKey: ['knowledge-workspace', documentId],
    refetchInterval: (query) =>
      pollingInterval(query.state.data?.currentVersion?.userStatus),
  })

  const workspace = workspaceQuery.data ?? null
  const document = detailQuery.data?.document ?? null
  const versions = useMemo(
    () => detailQuery.data?.versions ?? [],
    [detailQuery.data]
  )

  const currentVersionId = workspace?.currentVersion?.id ?? null
  const versionStatus = workspace?.currentVersion?.status ?? null
  const versionEditable = isKnowledgeVersionEditable(versionStatus)
  const published = versionStatus === 'PUBLISHED'
  const userStatus = workspace?.currentVersion?.userStatus ?? null

  const indexQuery = useQuery({
    enabled: Boolean(currentVersionId),
    queryFn: ({ signal }) =>
      fetchVersionIndex(currentVersionId as string, signal),
    queryKey: ['knowledge-index', currentVersionId],
    retry: false,
  })
  const index = indexQuery.data

  /** 概览的「已确认」要靠识别汇总，取 1 条页面的汇总即可，不重复拉整页列表 */
  const summaryQuery = useQuery({
    enabled: Boolean(currentVersionId),
    queryFn: ({ signal }) =>
      fetchVersionPages(currentVersionId as string, 1, 1, signal),
    queryKey: ['knowledge-pages-summary', currentVersionId],
    refetchInterval: 8000,
  })
  const recognitionSummary = summaryQuery.data?.pageRecognitionSummary ?? null

  const refresh = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['knowledge-document', documentId],
      }),
      queryClient.invalidateQueries({
        queryKey: ['knowledge-workspace', documentId],
      }),
      queryClient.invalidateQueries({ queryKey: ['knowledge-index'] }),
      queryClient.invalidateQueries({ queryKey: ['knowledge-pages'] }),
      queryClient.invalidateQueries({ queryKey: ['knowledge-pages-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] }),
    ])
  }, [documentId, queryClient])

  const parseMutation = useMutation({
    mutationFn: (mode: 'start' | 'restart') => {
      if (!currentVersionId) {
        throw new Error('当前还没有版本')
      }
      return mode === 'start'
        ? startKnowledgeParse(currentVersionId)
        : restartKnowledgeParse(currentVersionId)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message || '已提交解析任务')
      await refresh()
    },
  })

  const rebuildIndexMutation = useMutation({
    mutationFn: () => {
      if (!currentVersionId) {
        throw new Error('当前还没有版本')
      }
      return published || versionStatus === 'DISABLED'
        ? rebuildVersionIndexMaintenance(currentVersionId)
        : rebuildVersionIndex(currentVersionId)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(
        result.indexReady
          ? '问答内容已更新'
          : result.stale
            ? '已提交更新，资料内容仍在变化'
            : '已提交问答内容更新'
      )
      await refresh()
    },
  })

  const usageModeMutation = useMutation({
    mutationFn: (usageMode: 'AI_ENABLED' | 'BROWSE_ONLY') => {
      if (!currentVersionId) {
        throw new Error('当前还没有版本')
      }
      return updateVersionUsageMode(currentVersionId, usageMode)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已更新问答使用方式')
      setDialog(null)
      await refresh()
    },
  })

  const editMutation = useMutation({
    mutationFn: (values: EditDocumentValues) =>
      updateKnowledgeDocument(documentId, {
        categoryId: values.categoryId || null,
        docNumber: values.docNumber.trim() || null,
        docType: values.docType,
        effectiveDate: values.effectiveDate || null,
        issueDate: values.issueDate || null,
        sourceOrg: values.sourceOrg.trim() || null,
        title: values.title.trim(),
      }),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('资料信息已更新')
      setDialog(null)
      await refresh()
    },
  })

  const cloneSource = useMemo<KnowledgeDocumentVersion | null>(
    () =>
      versions.find((item) => item.status === 'PUBLISHED') ??
      versions.find((item) => item.status === 'DISABLED') ??
      null,
    [versions]
  )
  const hasDraft = versions.some((item) => item.status === 'DRAFT')

  const cloneMutation = useMutation({
    mutationFn: (changeNote: string) => {
      if (!cloneSource) {
        throw new Error('没有可派生的版本')
      }
      return cloneKnowledgeVersionAsDraft(cloneSource.id, {
        changeNote: changeNote.trim() || undefined,
      })
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(
        result.message ||
          `已创建草稿 V${result.version.version}，请核对页面并更新问答内容`
      )
      setDialog(null)
      setTab('gallery')
      await refresh()
    },
  })

  const approveMutation = useMutation({
    mutationFn: () => {
      if (!currentVersionId) {
        throw new Error('当前还没有版本')
      }
      return approveKnowledgeVersion(currentVersionId)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已审核通过')
      await refresh()
    },
  })

  const publishMutation = useMutation({
    mutationFn: () => {
      if (!currentVersionId) {
        throw new Error('当前还没有版本')
      }
      return publishKnowledgeVersion(currentVersionId)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已发布，可以用于问答')
      setDialog(null)
      await refresh()
    },
  })

  const disableMutation = useMutation({
    mutationFn: (versionId: string) => disableKnowledgeVersion(versionId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success('已停用')
      setMoreConfirm(null)
      setDialog(null)
      await refresh()
    },
  })

  const enableMutation = useMutation({
    mutationFn: (versionId: string) => enableKnowledgeVersion(versionId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message || '已启用')
      if (result.warnings?.length) {
        toast.warning(result.warnings.join('；'))
      }
      setMoreConfirm(null)
      setDialog(null)
      await refresh()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteKnowledgeDocument(documentId),
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async (result) => {
      toast.success(result.message)
      setDialog(null)
      await queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] })
      void navigate({ params: { _splat: 'knowledge/documents' }, to: '/$' })
    },
  })

  const goBack = useCallback(() => {
    void navigate({ params: { _splat: 'knowledge/documents' }, to: '/$' })
  }, [navigate])

  const openReview = (physicalPageNumber: number) => {
    setFocusPhysicalPageNumber(physicalPageNumber)
    setTab('recognition')
  }

  if (detailQuery.isError) {
    return (
      <Page>
        <PageCard className='p-6'>
          <p className='text-sm text-destructive'>
            资料加载失败：{errorMessage(detailQuery.error)}
          </p>
          <Button
            className='mt-3'
            variant='outline'
            onClick={() => void detailQuery.refetch()}
          >
            重新加载
          </Button>
        </PageCard>
      </Page>
    )
  }

  if (!document) {
    return (
      <Page>
        <PageCard className='p-6'>
          <p className='text-sm text-muted-foreground'>正在加载资料…</p>
        </PageCard>
      </Page>
    )
  }

  const statusMeta =
    versionStatus === 'DISABLED'
      ? knowledgeVersionStatusMeta(versionStatus)
      : knowledgeUserStatusMeta(userStatus)

  const isPageDriven = workspace?.summary.contentSource !== 'ORIGINAL_FILE'
  const showParseStatus = Boolean(
    workspace && !isPageDriven && userStatus === 'PARSING'
  )
  const showFailure = Boolean(
    workspace && !isPageDriven && userStatus === 'PARSE_FAILED'
  )
  const showSearchable = Boolean(
    workspace && !isPageDriven && userStatus === 'SEARCHABLE_FILE_REQUIRED'
  )
  const showWorkspace =
    Boolean(workspace) && !showParseStatus && !showFailure && !showSearchable

  const headerActions: {
    key: string
    label: string
    destructive?: boolean
  }[] = [
    ...(canEdit ? [{ key: 'edit', label: '编辑基本信息' }] : []),
    ...(canEdit && cloneSource && !hasDraft
      ? [{ key: 'clone', label: '修改内容' }]
      : []),
    ...(canEdit && workspace?.actions.canReplaceFile
      ? [{ key: 'replace', label: '更换文件' }]
      : []),
    ...(canParse && workspace?.actions.canRetry
      ? [{ key: 'reparse', label: '重新解析' }]
      : []),
    { key: 'versions', label: '历史版本' },
    ...(canApprove || canPublish
      ? [{ key: 'publish', label: '发布设置' }]
      : []),
    ...(canRemove
      ? [{ destructive: true, key: 'delete', label: '删除知识库' }]
      : []),
  ]

  const onHeaderAction = (key: string) => {
    if (key === 'edit') {
      setDialog('edit')
    } else if (key === 'clone') {
      setDialog('clone')
    } else if (key === 'replace') {
      setDialog('replace')
    } else if (key === 'versions') {
      setDialog('versions')
    } else if (key === 'publish') {
      setDialog('publish')
    } else if (key === 'delete') {
      setDialog('delete')
    } else if (key === 'reparse') {
      parseMutation.mutate('restart')
    }
  }

  return (
    <Page>
      <KnowledgeWorkspaceHeader
        actions={headerActions}
        canTest={Boolean(canTest && currentVersionId && !showParseStatus)}
        categoryName={knowledgeCategoryName(
          categoriesQuery.data?.items ?? [],
          document.categoryId
        )}
        docType={document.docType}
        statusLabel={statusMeta.label}
        statusTone={statusMeta.tone}
        title={document.title}
        onAction={onHeaderAction}
        onBack={goBack}
        onTest={() => setTab('test')}
      />

      {showParseStatus && <KnowledgeParseStatusCard workspace={workspace} />}

      {showFailure && (
        <KnowledgeFailurePanel
          canReplace={Boolean(canEdit && workspace?.actions.canReplaceFile)}
          canRetry={Boolean(canParse && workspace?.actions.canRetry)}
          workspace={workspace}
          onReplace={() => setDialog('replace')}
          onRetry={() => parseMutation.mutate('restart')}
        />
      )}

      {showSearchable && (
        <KnowledgeSearchablePanel
          canReplace={Boolean(canEdit && workspace?.actions.canReplaceFile)}
          onBrowseOnly={() => usageModeMutation.mutate('BROWSE_ONLY')}
          onReplace={() => setDialog('replace')}
        />
      )}

      {showWorkspace && (
        <Tabs value={tab} onValueChange={(value) => setTab(value as TabKey)}>
          <TabsList>
            <TabsTrigger value='overview'>概览</TabsTrigger>
            <TabsTrigger value='gallery'>原文页面</TabsTrigger>
            <TabsTrigger value='recognition'>核对识别结果</TabsTrigger>
            {canTest && currentVersionId ? (
              <TabsTrigger value='test'>问答测试</TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value='overview'>
            <KnowledgeOverview
              canOpenPublish={canApprove || canPublish}
              canRebuildIndex={canParse}
              canTest={canTest}
              index={index}
              recognitionSummary={recognitionSummary}
              rebuilding={rebuildIndexMutation.isPending}
              versionStatus={versionStatus}
              workspace={workspace}
              onNavigate={(next) => {
                if (next === 'index') {
                  rebuildIndexMutation.mutate()
                  return
                }
                if (next === 'publish') {
                  setDialog('publish')
                  return
                }
                if (next === 'test') {
                  setTab('test')
                  return
                }
                if (next === 'recognition') {
                  setTab('recognition')
                  return
                }
                setTab('gallery')
              }}
              onPublish={() => setDialog('publish')}
              onRebuild={() => rebuildIndexMutation.mutate()}
              onTest={() => setTab('test')}
            />
          </TabsContent>

          <TabsContent value='gallery'>
            <KnowledgePageGallery
              canRecognize={canRecognize}
              enabled={Boolean(currentVersionId)}
              versionEditable={versionEditable}
              versionId={currentVersionId}
              onReviewPage={openReview}
            />
          </TabsContent>

          <TabsContent value='recognition'>
            <KnowledgeRecognitionReview
              canConfirm={canReview}
              canRecognize={canRecognize}
              enabled={Boolean(currentVersionId)}
              focusPhysicalPageNumber={focusPhysicalPageNumber}
              published={published}
              versionEditable={versionEditable}
              versionId={currentVersionId}
              onRefresh={() => void refresh()}
            />
          </TabsContent>

          {canTest && currentVersionId ? (
            <TabsContent value='test'>
              <KnowledgeTestPanel versionId={currentVersionId} />
            </TabsContent>
          ) : null}
        </Tabs>
      )}

      <KnowledgeEditDocumentDialog
        categories={categoriesQuery.data?.items ?? []}
        document={document}
        isSaving={editMutation.isPending}
        open={dialog === 'edit'}
        onOpenChange={(open) => !open && setDialog(null)}
        onSubmit={(values) => editMutation.mutate(values)}
      />

      <KnowledgeCloneDialog
        isSaving={cloneMutation.isPending}
        open={dialog === 'clone'}
        sourceVersion={cloneSource}
        onOpenChange={(open) => !open && setDialog(null)}
        onSubmit={(note) => cloneMutation.mutate(note)}
      />

      <KnowledgeReplaceFileDialog
        documentId={documentId}
        open={dialog === 'replace'}
        onOpenChange={(open) => !open && setDialog(null)}
        onReplaced={() => {
          setDialog(null)
          void refresh()
        }}
      />

      <KnowledgeVersionDrawer
        canClone={canEdit}
        canEnable={canPublish}
        currentVersionId={currentVersionId}
        open={dialog === 'versions'}
        versions={versions}
        onClone={() => setDialog('clone')}
        onEnable={(version) => enableMutation.mutate(version.id)}
        onOpenChange={(open) => !open && setDialog(null)}
      />

      <KnowledgePublishDrawer
        busy={
          approveMutation.isPending ||
          publishMutation.isPending ||
          disableMutation.isPending ||
          enableMutation.isPending ||
          usageModeMutation.isPending
        }
        canApprove={canApprove}
        canEdit={canEdit}
        canPublish={canPublish}
        index={index}
        open={dialog === 'publish'}
        workspace={workspace}
        onApprove={() => approveMutation.mutate()}
        onBrowseOnly={() => usageModeMutation.mutate('BROWSE_ONLY')}
        onDisable={() => setMoreConfirm('disable')}
        onEnable={() => setMoreConfirm('enable')}
        onOpenChange={(open) => !open && setDialog(null)}
        onPublish={() => publishMutation.mutate()}
      />

      <ConfirmDialog
        open={moreConfirm === 'disable' && Boolean(currentVersionId)}
        title='停用版本'
        desc='停用后该版本立即从问答检索中移除，原文页面与识别结果保留。'
        confirmText='停用'
        destructive
        isLoading={disableMutation.isPending}
        onOpenChange={(open) => !open && setMoreConfirm(null)}
        handleConfirm={() => {
          if (currentVersionId) {
            disableMutation.mutate(currentVersionId)
          }
        }}
      />

      <ConfirmDialog
        open={moreConfirm === 'enable' && Boolean(currentVersionId)}
        title='重新启用版本'
        desc='启用后该版本重新参与问答检索，若有内容问题会一并提示。'
        confirmText='启用'
        isLoading={enableMutation.isPending}
        onOpenChange={(open) => !open && setMoreConfirm(null)}
        handleConfirm={() => {
          if (currentVersionId) {
            enableMutation.mutate(currentVersionId)
          }
        }}
      />

      <ConfirmDialog
        open={dialog === 'delete'}
        title='删除知识库'
        desc={`确认删除「${document.title}」？解析内容和历史版本将一并清理。`}
        confirmText='删除'
        destructive
        isLoading={deleteMutation.isPending}
        onOpenChange={(open) => !open && setDialog(null)}
        handleConfirm={() => deleteMutation.mutate()}
      />
    </Page>
  )
}
