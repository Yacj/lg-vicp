import type { ReferenceCandidateResult, SolutionAction, SolutionActionBody, SolutionComparisonResult, SolutionSnapshotDto, SolutionStateDto, SolutionUpdate } from '@/api/solution-types'
import type { ApiEnvelope, CreateReportBody, CreateReportResult } from '@/api/types'
import type { SessionReport } from '@/utils/aiAgentUi'
import { confirmedReportBody, createdReportTask, reportErrorMessage, shouldPollReportStatus } from '@/utils/aiReportTask'
import { parseReferenceCandidates, solutionActionBody, solutionClientState, solutionErrorCode, solutionErrorMessages } from '@/utils/aiSolution'

export function solutionInitialState() {
  return {
    referenceCandidates: null as ReferenceCandidateResult | null,
    solutionState: null as SolutionStateDto | null,
    solutionComparison: null as SolutionComparisonResult | null,
    solutionSnapshot: null as SolutionSnapshotDto | null,
    solutionActionLoading: false,
    solutionActionCandidateIds: [] as string[],
    solutionPendingAction: null as SolutionAction | null,
    solutionSnapshotLoading: false,
    solutionNotice: '',
    solutionRequestRevision: 0,
    solutionRetiredStateIds: [] as string[],
    solutionReportCreating: false,
    solutionReportError: '',
    solutionReportRequestRevision: 0,
  }
}

interface SolutionContext extends ReturnType<typeof solutionInitialState> {
  conversation: { id: string, userId?: string } | null
  loadRevision: number
  clearSolution: () => void
  applySolutionState: (update: SolutionUpdate) => boolean
  restoreSolutionState: (state: SolutionStateDto | null) => void
  refreshSolutionState: () => Promise<void>
  refreshReferenceCandidates: () => Promise<void>
  invalidateSolutionReportRequest: () => void
  applyReportTask?: (report: SessionReport) => void
  startReportPolling?: (id: string) => void
  stopReportPolling?: () => void
}

interface SolutionApi {
  getSolutionCandidates?: (id: string) => { send: () => PromiseLike<unknown> }
  activateSolution?: (id: string, body: { candidateQueryRevision: number, action: 'ADD', candidateIds: string[] }) => { send: () => PromiseLike<unknown> }
  getSolution: (id: string) => { send: () => PromiseLike<unknown> }
  solutionAction: (id: string, body: SolutionActionBody) => { send: () => PromiseLike<unknown> }
  getSolutionSnapshot: (id: string, snapshotId: string) => { send: () => PromiseLike<unknown> }
}

interface SolutionReportDependencies {
  create: (body: CreateReportBody) => { send: () => PromiseLike<unknown> }
  currentUserId: () => string | null
  canCreate: () => boolean
}

/** 与 assistant 同属一个 Pinia store；拆出动作以便独立验证会话隔离和并发。 */
export function createSolutionActions(api: SolutionApi, reports?: SolutionReportDependencies) {
  return {
    async refreshReferenceCandidates(this: SolutionContext) {
      const id = this.conversation?.id
      if (!id || !api.getSolutionCandidates)
        return
      const revision = this.solutionRequestRevision
      const loadRevision = this.loadRevision
      const response = await api.getSolutionCandidates(id).send() as ApiEnvelope<ReferenceCandidateResult | null>
      if (this.conversation?.id === id && revision === this.solutionRequestRevision && loadRevision === this.loadRevision) {
        const result = parseReferenceCandidates(response.data)
        if (!result || !this.referenceCandidates || result.queryRevision >= this.referenceCandidates.queryRevision)
          this.referenceCandidates = result
      }
    },

    /** 批量加入方案：客户一句「外墙A3-4」或「全都」时一次提交，不用逐档点 */
    async activateReferenceCandidates(this: SolutionContext, candidateIds: string[]) {
      const id = this.conversation?.id
      const result = this.referenceCandidates
      const eligible = new Set(result?.candidates.filter(item => item.confirmationEligible).map(item => item.candidateId) ?? [])
      const ids = [...new Set(candidateIds)].filter(candidateId => eligible.has(candidateId))
      if (!id || !result || !api.activateSolution || this.solutionActionLoading || !ids.length)
        return false
      const revision = this.solutionRequestRevision
      const loadRevision = this.loadRevision
      const isCurrent = () => this.conversation?.id === id && revision === this.solutionRequestRevision && loadRevision === this.loadRevision
      this.solutionActionLoading = true
      this.solutionNotice = ''
      try {
        const response = await api.activateSolution(id, { candidateQueryRevision: result.queryRevision, action: 'ADD', candidateIds: ids }).send() as ApiEnvelope<SolutionUpdate>
        if (!isCurrent())
          return false
        return this.applySolutionState(response.data)
      }
      catch (error) {
        if (isCurrent()) {
          this.solutionNotice = error instanceof Error ? error.message : '候选已变化，请重新查询后选择'
          await this.refreshReferenceCandidates().catch(() => undefined)
        }
        return false
      }
      finally {
        if (isCurrent())
          this.solutionActionLoading = false
      }
    },

    async activateReferenceCandidate(this: SolutionContext, candidateId: string) {
      const id = this.conversation?.id
      const result = this.referenceCandidates
      if (!id || !result || !api.activateSolution || this.solutionActionLoading
        || !result.candidates.some(candidate => candidate.candidateId === candidateId && candidate.confirmationEligible))
        return false
      const revision = this.solutionRequestRevision
      const loadRevision = this.loadRevision
      const isCurrent = () => this.conversation?.id === id && revision === this.solutionRequestRevision && loadRevision === this.loadRevision
      this.solutionActionLoading = true
      this.solutionNotice = ''
      try {
        const response = await api.activateSolution(id, { candidateQueryRevision: result.queryRevision, action: 'ADD', candidateIds: [candidateId] }).send() as ApiEnvelope<SolutionUpdate>
        if (!isCurrent())
          return false
        return this.applySolutionState(response.data)
      }
      catch (error) {
        if (isCurrent()) {
          this.solutionNotice = error instanceof Error ? error.message : '候选已变化，请重新查询后选择'
          await this.refreshReferenceCandidates().catch(() => undefined)
        }
        return false
      }
      finally {
        if (isCurrent())
          this.solutionActionLoading = false
      }
    },

    clearSolution(this: SolutionContext) {
      const revision = this.solutionRequestRevision + 1
      const reportRevision = this.solutionReportRequestRevision + 1
      Object.assign(this, solutionInitialState(), { solutionRequestRevision: revision, solutionReportRequestRevision: reportRevision })
    },

    invalidateSolutionReportRequest(this: SolutionContext) {
      this.solutionReportRequestRevision++
      this.solutionReportCreating = false
      this.solutionReportError = ''
    },

    applySolutionState(this: SolutionContext, update: SolutionUpdate) {
      const state = solutionClientState(update.solutionState)
      if (state.conversationId !== this.conversation?.id)
        return false
      if (this.solutionRetiredStateIds.includes(state.id))
        return false
      // REST 迟到响应不能倒退已由 SSE 更新的版本。
      const current = this.solutionState
      if (current?.id === state.id && current.version > state.version)
        return false
      if (current?.id !== state.id || current?.confirmedSnapshotId !== state.confirmedSnapshotId || current?.stage !== state.stage)
        this.invalidateSolutionReportRequest()
      if (current && current.id !== state.id)
        this.solutionRetiredStateIds = [...this.solutionRetiredStateIds, current.id]
      if (current?.id !== state.id || current.version !== state.version || current.candidateSetRevision !== state.candidateSetRevision) {
        this.solutionComparison = null
        this.solutionNotice = ''
      }
      if (current?.id !== state.id || !state.confirmedSnapshotId)
        this.solutionSnapshot = null
      this.solutionState = state
      if (update.comparison)
        this.solutionComparison = update.comparison
      if (update.snapshot?.conversationId === state.conversationId && update.snapshot.id === state.confirmedSnapshotId)
        this.solutionSnapshot = update.snapshot
      return true
    },

    restoreSolutionState(this: SolutionContext, state: SolutionStateDto | null) {
      this.clearSolution()
      if (state)
        this.applySolutionState({ solutionState: state })
    },

    async refreshSolutionState(this: SolutionContext) {
      const id = this.conversation?.id
      if (!id)
        return
      const revision = this.solutionRequestRevision
      const loadRevision = this.loadRevision
      const stateId = this.solutionState?.id
      const response = await api.getSolution(id).send() as ApiEnvelope<SolutionStateDto | null>
      if (this.conversation?.id !== id || revision !== this.solutionRequestRevision || loadRevision !== this.loadRevision)
        return
      if (this.solutionState?.id !== stateId)
        return
      if (response.data)
        this.applySolutionState({ solutionState: response.data })
      else if (this.solutionState)
        this.restoreSolutionState(null)
      await this.refreshReferenceCandidates()
    },

    async performSolutionAction(this: SolutionContext, action: SolutionAction, candidateIds: string[] = []) {
      const state = this.solutionState
      const id = this.conversation?.id
      if (!state || !id || state.conversationId !== id || this.solutionActionLoading)
        return false
      if (action === 'REVISE' || action === 'START_NEW')
        this.invalidateSolutionReportRequest()
      const revision = this.solutionRequestRevision
      const loadRevision = this.loadRevision
      const isCurrent = () => this.conversation?.id === id && revision === this.solutionRequestRevision && loadRevision === this.loadRevision
      this.solutionActionLoading = true
      this.solutionPendingAction = action
      this.solutionActionCandidateIds = [...candidateIds]
      this.solutionNotice = ''
      try {
        const response = await api.solutionAction(id, solutionActionBody(state, action, candidateIds)).send() as ApiEnvelope<SolutionUpdate>
        if (!isCurrent())
          return false
        // REVISE/START_NEW 明确返回新的 active id。其他动作不能覆盖 SSE 已切换的新一轮。
        if (this.solutionState?.id !== state.id)
          return false
        return this.applySolutionState(response.data)
      }
      catch (error) {
        if (!isCurrent())
          return false
        const code = solutionErrorCode(error)
        const versionConflict = ['SOLUTION_VERSION_CONFLICT', 'SOLUTION_REVISION_CONFLICT'].includes(code)
          || (error instanceof Error && error.message.includes('候选列表已变化'))
        if (versionConflict || code === 'SOLUTION_SOURCE_CHANGED') {
          this.solutionNotice = versionConflict ? '方案已更新，正在刷新…' : solutionErrorMessages.SOLUTION_SOURCE_CHANGED
          try {
            await this.refreshSolutionState()
            if (isCurrent())
              this.solutionNotice = versionConflict ? '方案已更新，请重新确认刚才的操作' : solutionErrorMessages.SOLUTION_SOURCE_CHANGED
          }
          catch {
            if (isCurrent())
              this.solutionNotice = '方案刷新失败，请点击刷新方案后重新操作'
          }
        }
        else {
          this.solutionNotice = solutionErrorMessages[code] || (error instanceof Error ? error.message : '方案操作失败，请重试')
        }
        return false
      }
      finally {
        if (isCurrent()) {
          this.solutionActionLoading = false
          this.solutionActionCandidateIds = []
          this.solutionPendingAction = null
        }
      }
    },

    /** 只由工作区显式按钮调用；仍使用 assistant 的同一 sessionReport/轮询。 */
    async createConfirmedReport(this: SolutionContext, title?: string | null) {
      const body = confirmedReportBody(this.solutionState, this.conversation?.id, title)
      const userId = reports?.currentUserId()
      if (!body || !userId || this.conversation?.userId !== userId || !reports?.canCreate()
        || this.solutionActionLoading || this.solutionReportCreating || !this.applyReportTask) {
        return false
      }
      const revision = ++this.solutionReportRequestRevision
      const loadRevision = this.loadRevision
      const stateId = this.solutionState!.id
      const isCurrent = () => this.solutionReportRequestRevision === revision && this.loadRevision === loadRevision
        && reports.currentUserId() === userId && this.conversation?.id === body.conversationId
        && this.solutionState?.id === stateId && this.solutionState.stage === 'CONFIRMED'
        && this.solutionState.confirmedSnapshotId === body.solutionSnapshotId
      this.solutionReportCreating = true
      this.solutionReportError = ''
      try {
        const response = await reports.create(body).send() as ApiEnvelope<CreateReportResult>
        if (!isCurrent())
          return false
        const result = response.data
        if (!result.report.id || !result.taskId || result.report.conversationId !== body.conversationId
          || result.solutionSnapshotId !== body.solutionSnapshotId || result.report.reportType !== body.reportType
          || result.report.createdById !== userId) {
          throw new Error('报告响应与当前确认方案不一致，请刷新后重试')
        }
        this.stopReportPolling?.()
        const task = createdReportTask(result)
        this.applyReportTask(task)
        if (shouldPollReportStatus(task.status))
          this.startReportPolling?.(result.report.id)
        return true
      }
      catch (error) {
        if (isCurrent())
          this.solutionReportError = reportErrorMessage(error, '报告创建失败，请重试')
        return false
      }
      finally {
        if (this.solutionReportRequestRevision === revision)
          this.solutionReportCreating = false
      }
    },

    async loadSolutionSnapshot(this: SolutionContext) {
      const id = this.conversation?.id
      const snapshotId = this.solutionState?.confirmedSnapshotId
      if (!id || !snapshotId || this.solutionSnapshotLoading)
        return false
      const revision = this.solutionRequestRevision
      const isCurrent = () => this.conversation?.id === id && this.solutionRequestRevision === revision && this.solutionState?.confirmedSnapshotId === snapshotId
      this.solutionSnapshotLoading = true
      try {
        const response = await api.getSolutionSnapshot(id, snapshotId).send() as ApiEnvelope<SolutionSnapshotDto>
        if (!isCurrent() || response.data.conversationId !== id || response.data.id !== snapshotId)
          return false
        this.solutionSnapshot = response.data
        return true
      }
      catch (error) {
        if (isCurrent())
          this.solutionNotice = error instanceof Error ? error.message : '已确认方案加载失败，请重试'
        return false
      }
      finally {
        if (this.conversation?.id === id && this.solutionRequestRevision === revision)
          this.solutionSnapshotLoading = false
      }
    },
  }
}
