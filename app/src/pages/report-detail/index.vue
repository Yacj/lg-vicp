<script setup lang="ts">
import type { ApiEnvelope, ApiPage, CreateShareResult, DownloadUrlResult, ProjectRecord, ReportDetail, ReportTaskResult } from '@/api/types'
import type { PdfPageImage } from '@/composables/usePdfPages'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { projectApi } from '@/api/modules/projects'
import { reportApi } from '@/api/modules/reports'
import FileKindIcon from '@/components/FileKindIcon.vue'
import PdfPagesViewer from '@/components/PdfPagesViewer.vue'
import ReportSharePanel from '@/components/report/ReportSharePanel.vue'
import { useAuthGate } from '@/composables/useAuthGate'
import { useBackNavigation } from '@/composables/useBackNavigation'
import { useReportDetail } from '@/composables/useReportDetail'
import { formatReportDate, reportTypeLabel } from '@/constants/reports'
import { openOriginalFile } from '@/services/files/openOriginalFile'
import { getPlatformInfo } from '@/services/platform'
import { useAuthStore } from '@/store/auth'
import { useReportTypeStore } from '@/store/reportTypes'
import { reportDetailPresentation, reportErrorMessage } from '@/utils/aiReportTask'

definePage({
  name: 'report-detail',
  layout: 'default',
  style: {
    navigationStyle: 'custom',
  },
})

interface ReportSection {
  heading?: string
  content?: string
}

const router = useRouter()
const { goBack } = useBackNavigation()
const { requireLogin } = useAuthGate()
const { error: showError, success: showSuccess } = useGlobalToast()
const globalDialog = useGlobalDialog()

// ID绑定本页面的实际加载参数；全局路由在同路径切换query时可能仍保留上一份报告。
const reportId = ref('')
onLoad((options) => {
  reportId.value = typeof options?.id === 'string' ? options.id : ''
})
const auth = useAuthStore()
const resource = useReportDetail(() => ({ id: reportId.value, userId: auth.user?.id ?? null }), {
  get: async id => (await reportApi.getDetail(id).send(true) as ApiEnvelope<ReportDetail>).data,
  retry: async id => (await reportApi.retry(id).send() as ApiEnvelope<ReportTaskResult>).data,
})
const { detail, status, errorMessage, refreshing, retrying } = resource
const presentation = computed(() => detail.value ? reportDetailPresentation(detail.value) : null)
const fileAction = ref<'preview' | 'download' | null>(null)
const fileError = ref('')
const platform = getPlatformInfo().platform
// #ifdef H5
// 浏览器同页只切换query时，uni-app可能复用页面而不再触发onLoad。
// 仅同步当前报告详情的真实地址；资源层会清空旧数据、作废旧请求并重新授权。
function syncReportLocation() {
  const [path, query = ''] = window.location.hash.slice(1).split('?')
  if (path === '/pages/report-detail/index')
    reportId.value = new URLSearchParams(query).get('id') ?? ''
}
onMounted(() => {
  if (platform === 'h5')
    window.addEventListener('hashchange', syncReportLocation)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', syncReportLocation))
// #endif
// 页面可见性同时是内嵌阅读器的取数开关；隐藏后迟到的页面响应不再落地。
const visible = ref(false)
let fileRevision = 0
let projectRevision = 0
let deleteRevision = 0
const moreVisible = ref(false)
const projectPickerVisible = ref(false)
const sharePanelVisible = ref(false)
const linking = ref(false)
const deleting = ref(false)
const projects = ref<ProjectRecord[]>([])
const contentExpanded = ref<boolean | null>(null)
const shareToken = ref('')
const shareTitle = ref('')
const shareReportId = ref('')

const report = computed(() => detail.value?.report)
const project = computed(() => detail.value?.project ?? null)
const content = computed(() => {
  const display = detail.value?.displayContent
  if (!display)
    return (report.value?.contentJson || {}) as Record<string, unknown>
  return {
    title: display.标题,
    summary: display.摘要,
    sections: Array.isArray(display.报告章节) ? display.报告章节.map((section: Record<string, unknown>) => ({ heading: section.章节标题, content: section.内容 })) : [],
    risks: display.注意事项,
    disclaimer: display.免责声明,
  }
})
const title = computed(() => typeof content.value.title === 'string' && content.value.title.trim()
  ? content.value.title
  : reportTypeLabel(report.value?.reportType || '', Boolean(project.value)))
const summary = computed(() => typeof content.value.summary === 'string' ? content.value.summary : '')
const sections = computed(() => Array.isArray(content.value.sections) ? content.value.sections as ReportSection[] : [])
const risks = computed(() => Array.isArray(content.value.risks) ? content.value.risks.filter((item): item is string => typeof item === 'string') : [])
const disclaimer = computed(() => typeof content.value.disclaimer === 'string' ? content.value.disclaimer : '')
const canPreviewPdf = computed(() => Boolean(presentation.value?.canPreviewPdf))
const canLinkProject = computed(() => Boolean(report.value && !project.value))
// App 端拿不到 H5 站点地址，给不出可打开的公开链接，因此不提供分享入口。
const canShare = computed(() => platform !== 'app' && presentation.value?.status === 'READY' && canPreviewPdf.value)
const shareLinks = computed(() => (detail.value?.shareLinks ?? []).filter(item => item.enabled && item.targetType === 'REPORT_ARTIFACT'))
const moreActions = computed(() => {
  if (!report.value)
    return []
  const actions: Array<{ name: string, value: string, color?: string }> = []
  if (canPreviewPdf.value)
    actions.push({ name: '下载 PDF', value: 'download' })
  if (canShare.value)
    actions.push({ name: '分享 PDF', value: 'share' })
  if (canLinkProject.value)
    actions.push({ name: '关联项目', value: 'link' })
  actions.push({ name: '删除报告', value: 'delete', color: 'var(--app-danger)' })
  return actions
})
const hasTextContent = computed(() => Boolean(summary.value || sections.value.length || risks.value.length || disclaimer.value))
// 有 PDF 时文字内容默认收起；没有 PDF 时它就是唯一正文，默认展开。
const textExpanded = computed(() => contentExpanded.value ?? !canPreviewPdf.value)
const showTextContent = computed(() => hasTextContent.value
  && (!presentation.value?.formal || Boolean(report.value?.contentJson && !detail.value?.solutionSnapshotId)))
const inlinePdfActive = computed(() => platform === 'h5' && visible.value && canPreviewPdf.value)
// 微信胶囊固定在导航栏右上角，右侧操作会被挡住，改放到标题行。
const moreInHeader = computed(() => platform === 'mp-weixin')
const pdfOpenHint = computed(() => platform === 'app'
  ? '使用系统阅读器打开，保存后可在阅读器中导出。'
  : '使用小程序文档阅读器打开，打开后可在阅读器菜单中导出。')
// READY 且有 PDF 时状态不言自明，只保留需要注意的审核信息；生成进度由状态卡承载。
const statusChips = computed(() => {
  const view = presentation.value
  if (!view)
    return []
  const chips: Array<{ text: string, tone: 'danger' | 'primary' | 'muted' }> = []
  if (view.status !== 'READY')
    chips.push({ text: view.progress != null ? `${view.title} ${view.progress}%` : view.title, tone: view.status === 'FAILED' || view.status === 'CANCELLED' ? 'danger' : 'primary' })
  if (view.reviewLabel)
    chips.push({ text: view.reviewLabel, tone: view.reviewLabel === '审核未通过' ? 'danger' : 'muted' })
  return chips
})

onShow(() => {
  visible.value = true
  if (requireLogin({ showToast: false })) {
    void useReportTypeStore().ensureLoaded()
    void resource.start()
  }
  else {
    resource.reset()
    status.value = 'error'
    errorMessage.value = '请登录后查看报告'
  }
})

function stopPage() {
  visible.value = false
  fileRevision++
  fileAction.value = null
  projectRevision++
  linking.value = false
  deleteRevision++
  deleting.value = false
  moreVisible.value = false
  projectPickerVisible.value = false
  sharePanelVisible.value = false
  shareReportId.value = ''
  projects.value = []
  resource.stop()
}
onHide(stopPage)
onUnload(stopPage)
onBeforeUnmount(stopPage)

watch([reportId, () => auth.user?.id], () => {
  fileRevision++
  fileAction.value = null
  fileError.value = ''
  projectRevision++
  linking.value = false
  deleteRevision++
  deleting.value = false
  projectPickerVisible.value = false
  sharePanelVisible.value = false
  shareReportId.value = ''
  shareToken.value = ''
  shareTitle.value = ''
  contentExpanded.value = null
  projects.value = []
  resource.reset()
  if (visible.value)
    void resource.start()
})

async function loadDetail() {
  if (requireLogin({ showToast: false }))
    await resource.refresh()
}

async function fetchReportPdfPage(id: string, page: number): Promise<PdfPageImage> {
  return (await reportApi.getPdfPage(id, page).send(true) as ApiEnvelope<PdfPageImage>).data
}

function toggleText() {
  contentExpanded.value = !textExpanded.value
}

async function openPdf(mode: 'preview' | 'download') {
  if (!requireLogin() || fileAction.value || !canPreviewPdf.value)
    return
  const id = reportId.value
  const userId = auth.user?.id
  const revision = ++fileRevision
  const current = () => visible.value && fileRevision === revision && reportId.value === id && auth.user?.id === userId
  fileAction.value = mode
  fileError.value = ''
  try {
    await openOriginalFile({
      mimeType: 'application/pdf',
      mode,
      isCurrent: current,
      getUrl: async () => {
        const method = mode === 'preview' ? reportApi.getArtifactPreviewUrl(id, 'PDF') : reportApi.getArtifactDownloadUrl(id, 'PDF')
        return (await method.send(true) as ApiEnvelope<DownloadUrlResult>).data
      },
    })
    if (current() && mode === 'download')
      showSuccess(platform === 'h5' ? 'PDF 已开始下载' : 'PDF 已保存到应用并打开，可通过阅读器导出')
  }
  catch (error) {
    if (current()) {
      fileError.value = reportErrorMessage(error, '文件操作失败，请重试')
      void resource.refresh()
    }
  }
  finally {
    if (current())
      fileAction.value = null
  }
}

function openProject() {
  if (!project.value) {
    return
  }
  router.push({ name: 'project-detail', params: { id: project.value.id } })
}

async function openProjectPicker() {
  if (!visible.value || !requireLogin())
    return
  const id = reportId.value
  const userId = auth.user?.id
  const revision = ++projectRevision
  const current = () => visible.value && revision === projectRevision && reportId.value === id && auth.user?.id === userId
  try {
    const response = await projectApi.getMy({ page: 1, pageSize: 50 }).send() as ApiEnvelope<ApiPage<ProjectRecord>>
    if (!current())
      return
    projects.value = response.data?.items || []
    if (!projects.value.length) {
      showError('暂无可关联的项目')
      return
    }
    projectPickerVisible.value = true
  }
  catch (error) {
    if (current())
      showError(error instanceof Error ? error.message : '项目列表加载失败')
  }
}

function handleProjectSelect(event: { item: { value?: string } }) {
  const target = projects.value.find(item => item.id === event.item.value)
  if (target) {
    void linkProject(target)
  }
}

async function linkProject(item: ProjectRecord) {
  if (!visible.value || !report.value || linking.value || !requireLogin())
    return
  linking.value = true
  const id = report.value.id
  const userId = auth.user?.id
  const revision = ++projectRevision
  const current = () => visible.value && revision === projectRevision && reportId.value === id && auth.user?.id === userId
  try {
    const response = await reportApi.linkProject(id, { projectId: item.id }).send() as ApiEnvelope<{ report: ReportDetail['report'], project: { id: string, name: string } }>
    if (!current())
      return
    if (detail.value) {
      detail.value.report = response.data.report
      detail.value.project = response.data.project
    }
    projectPickerVisible.value = false
    showSuccess('报告已关联项目')
  }
  catch (error) {
    if (current())
      showError(error instanceof Error ? error.message : '关联项目失败')
  }
  finally {
    if (current())
      linking.value = false
  }
}

function openSharePanel() {
  if (!visible.value || !canShare.value || !requireLogin())
    return
  shareReportId.value = reportId.value
  shareToken.value = ''
  shareTitle.value = ''
  sharePanelVisible.value = true
}

function handleShareCreated(result: CreateShareResult) {
  if (reportId.value !== shareReportId.value)
    return
  shareToken.value = result.share.token
  shareTitle.value = result.share.title
  if (detail.value)
    detail.value.shareLinks = [result.share, ...(detail.value.shareLinks ?? [])]
}

function handleShareDisabled(id: string) {
  if (reportId.value !== shareReportId.value || !detail.value)
    return
  detail.value.shareLinks = (detail.value.shareLinks ?? []).filter(item => item.id !== id)
}

function handleMoreSelect(event: { item: { value?: string } }) {
  moreVisible.value = false
  switch (event.item.value) {
    case 'download':
      void openPdf('download')
      break
    case 'share':
      openSharePanel()
      break
    case 'link':
      void openProjectPicker()
      break
    case 'delete':
      confirmDelete()
      break
  }
}

function confirmDelete() {
  if (!visible.value || !report.value || deleting.value || !requireLogin())
    return
  globalDialog.confirm({
    title: '删除报告',
    msg: `确定删除「${title.value}」？删除后无法恢复。`,
    confirmButtonText: '删除',
    cancelButtonText: '取消',
    confirmButtonProps: { type: 'danger' },
    success: () => {
      void deleteReport()
    },
  })
}

async function deleteReport() {
  if (!visible.value || !report.value || deleting.value)
    return
  deleting.value = true
  const id = report.value.id
  const userId = auth.user?.id
  const revision = ++deleteRevision
  const current = () => visible.value && revision === deleteRevision && reportId.value === id && auth.user?.id === userId
  try {
    await reportApi.remove(id).send()
    if (!current())
      return
    showSuccess('报告已删除')
    goBack()
  }
  catch (error) {
    if (current())
      showError(reportErrorMessage(error, '删除失败，请重试'))
  }
  finally {
    if (current())
      deleting.value = false
  }
}

onShareAppMessage(() => ({
  title: shareTitle.value || title.value || '报告分享',
  path: shareToken.value
    ? `/pages/share/index?token=${shareToken.value}`
    : `/pages/report-detail/index?id=${reportId.value}`,
}))
</script>

<template>
  <view class="app-page app-page--immersive min-h-screen">
    <wd-navbar
      custom-class="app-navbar"
      safe-area-inset-top
      left-arrow
      placeholder
      fixed
      title="报告详情"
      @click-left="goBack"
    >
      <template v-if="report && !moreInHeader" #right>
        <view class="report-detail__nav-more" aria-label="更多" @click="moreVisible = true">
          <wd-icon name="more" size="36rpx" color="var(--app-text-primary)" />
        </view>
      </template>
    </wd-navbar>

    <view class="app-enter report-detail box-border px-4 py-4">
      <view v-if="status === 'loading'" class="flex flex-col items-center justify-center py-16">
        <wd-loading size="48rpx" color="var(--app-action-primary)" />
        <view class="app-muted mt-3 text-3">
          正在加载报告
        </view>
      </view>

      <view v-else-if="status === 'error' || !report" class="app-panel-flat flex flex-col items-center justify-center px-6 py-16 text-center">
        <wd-icon name="warning" size="56rpx" color="var(--app-danger)" />
        <text class="mt-3 text-3.5 font-medium">
          报告加载失败
        </text>
        <text class="app-muted mt-1 text-2.5">
          {{ errorMessage || '请检查网络后重试' }}
        </text>
        <wd-button size="small" custom-class="mt-4!" @click="loadDetail">
          重新加载
        </wd-button>
      </view>

      <template v-else>
        <view class="report-detail__header">
          <view class="report-detail__title-row">
            <view class="report-detail__title">
              {{ title }}
            </view>
            <view
              v-if="moreInHeader"
              class="report-detail__more app-pressable"
              aria-label="更多"
              @click="moreVisible = true"
            >
              <wd-icon name="more" size="36rpx" color="var(--app-text-secondary)" />
            </view>
          </view>
          <view class="app-muted mt-1.5 text-3.5">
            {{ formatReportDate(report.createdAt) }}
            <template v-if="project">
              · <text class="app-primary-text app-pressable" @click="openProject">
                {{ project.name }}
              </text>
            </template>
          </view>
          <view v-if="statusChips.length" class="mt-2 flex flex-wrap gap-2">
            <text v-for="chip in statusChips" :key="chip.text" class="report-chip" :class="`report-chip--${chip.tone}`">
              {{ chip.text }}
            </text>
          </view>
          <view v-if="presentation?.reference" class="app-muted mt-2 text-2.5 leading-4.5">
            参考方案：已保留原资料、来源和需要核对的问题，尚未确认为正式方案。
          </view>
        </view>

        <view v-if="!canPreviewPdf && presentation" class="app-panel-flat mt-3 p-4">
          <view class="app-muted text-3">
            {{ presentation.pdfLabel }}
          </view>
          <view v-if="presentation.errorMessage" class="app-danger-text mt-2 text-3">
            {{ presentation.errorMessage }}
          </view>
          <view v-if="errorMessage" class="app-danger-text mt-2 text-3">
            {{ errorMessage }}
          </view>
          <view class="mt-3 flex flex-wrap gap-2">
            <wd-button size="small" variant="plain" :loading="refreshing" :disabled="refreshing || retrying" @click="loadDetail">
              刷新状态
            </wd-button>
            <wd-button v-if="presentation.canRetry" size="small" :loading="retrying" :disabled="retrying || refreshing" @click="resource.retry()">
              重新生成
            </wd-button>
          </view>
        </view>

        <template v-else-if="presentation">
          <PdfPagesViewer
            v-if="platform === 'h5'"
            class="mt-3"
            :active="inlinePdfActive"
            :resource-id="reportId"
            :user-id="auth.user?.id ?? null"
            :fetch-page="fetchReportPdfPage"
          />
          <view v-else class="report-file app-panel-flat">
            <view class="report-file__main">
              <FileKindIcon mime-type="application/pdf" size="88rpx" />
              <view class="report-file__copy">
                <text class="report-file__name">
                  PDF 报告文件
                </text>
                <text class="report-file__hint">
                  {{ pdfOpenHint }}
                </text>
              </view>
            </view>
            <view class="report-file__action">
              <wd-button block :loading="fileAction === 'preview'" :disabled="Boolean(fileAction)" @click="openPdf('preview')">
                打开 PDF
              </wd-button>
            </view>
          </view>
          <view v-if="fileError" class="app-danger-text mt-2 px-1 text-3">
            {{ fileError }}
          </view>
        </template>

        <!-- <view v-if="showTextContent" class="app-panel-flat mt-3 p-4">
          <view class="app-pressable flex items-center justify-between" @click="toggleText">
            <text class="text-3.5 font-semibold">
              报告文字内容
            </text>
            <wd-icon :name="textExpanded ? 'arrow-up' : 'arrow-down'" size="28rpx" color="var(--app-text-tertiary)" />
          </view>

          <template v-if="textExpanded">
            <view v-if="summary" class="mt-3">
              <view class="text-3 font-semibold">
                摘要
              </view>
              <view class="app-muted mt-1.5 text-3 leading-5.5">
                {{ summary }}
              </view>
            </view>

            <view
              v-for="(section, index) in sections"
              :key="`${section.heading || 'section'}-${index}`"
              class="mt-3"
            >
              <view class="text-3 font-semibold">
                {{ section.heading || `章节 ${index + 1}` }}
              </view>
              <view class="app-muted mt-1.5 whitespace-pre-wrap text-3 leading-5.5">
                {{ section.content }}
              </view>
            </view>

            <view v-if="risks.length" class="mt-3">
              <view class="text-3 font-semibold">
                风险提示
              </view>
              <view v-for="(risk, index) in risks" :key="index" class="app-muted mt-1.5 text-3 leading-5.5">
                {{ risk }}
              </view>
            </view>

            <view v-if="disclaimer" class="app-tertiary mt-3 text-2.5 leading-4.5">
              {{ disclaimer }}
            </view>
          </template>
        </view> -->
      </template>
    </view>

    <ReportSharePanel
      v-model="sharePanelVisible"
      :report-id="reportId"
      :default-title="title"
      :links="shareLinks"
      @created="handleShareCreated"
      @disabled="handleShareDisabled"
    />

    <wd-action-sheet
      v-model="moreVisible"
      title="更多"
      cancel-text="取消"
      :actions="moreActions"
      @select="handleMoreSelect"
    />

    <wd-action-sheet
      v-model="projectPickerVisible"
      title="关联项目"
      cancel-text="取消"
      :actions="projects.map(item => ({ name: item.name, value: item.id }))"
      @select="handleProjectSelect"
    />
  </view>
</template>

<style lang="scss" scoped>
.report-detail {
  width: 100%;
  max-width: 960px;
  margin: 0 auto;
  padding-bottom: calc(48rpx + env(safe-area-inset-bottom));
}

.report-detail__nav-more,
.report-detail__more {
  display: flex;
  align-items: center;
  justify-content: center;
}

.report-detail__nav-more {
  width: 64rpx;
  height: 64rpx;
}

.report-detail__title-row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
}

.report-detail__title {
  min-width: 0;
  flex: 1;
  color: var(--app-text-primary);
  font-size: 36rpx;
  font-weight: 700;
  line-height: 52rpx;
}

.report-detail__more {
  flex: none;
  width: 64rpx;
  height: 64rpx;
  margin-top: -6rpx;
  border: 0.5px solid var(--app-border-default);
  border-radius: var(--app-radius-pill);
  background: var(--app-bg-surface);
}

.report-file {
  margin-top: var(--app-space-3);
  padding: 28rpx;
}

.report-file__main {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
}

.report-file__copy {
  min-width: 0;
  flex: 1;
  padding-top: 4rpx;
}

.report-file__name {
  display: block;
  color: var(--app-text-primary);
  font-size: 30rpx;
  font-weight: 600;
  line-height: 44rpx;
}

.report-file__hint {
  display: block;
  margin-top: 8rpx;
  color: var(--app-text-tertiary);
  font-size: 24rpx;
  line-height: 38rpx;
}

.report-file__action {
  margin-top: 28rpx;
}

.report-chip {
  padding: 6rpx 16rpx;
  font-size: 22rpx;
  border-radius: 999rpx;
  background: var(--app-bg-drawer);
  color: var(--app-text-secondary);
}

.report-chip--primary {
  background: var(--app-action-primary-soft);
  color: var(--app-action-primary);
}

.report-chip--danger {
  background: var(--app-danger-soft, var(--app-bg-drawer));
  color: var(--app-danger);
}
</style>
