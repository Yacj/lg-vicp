import type { SelectionSystemOption, SelectionTaskPatchBody, SelectionTaskView } from '@/api/selection-types'
import type { ApiEnvelope } from '@/api/types'
import { selectionApi } from '@/api/modules/selection'
import { parseSelectionReply } from '@/utils/selectionDialogue'
import { parseSelectionTask } from '@/utils/selectionTask'
import { defineStore } from 'pinia'

interface SelectionTaskState {
  conversationId: string | null
  task: SelectionTaskView | null
  followUp: string
  loading: boolean
  comparisonDecided: boolean
  pendingResistance: number | null
  awaitingMode: boolean
}

export const useSelectionTaskStore = defineStore('selection-task', {
  state: (): SelectionTaskState => ({
    conversationId: null,
    task: null,
    followUp: '',
    loading: false,
    comparisonDecided: false,
    pendingResistance: null,
    awaitingMode: false,
  }),
  getters: {
    collecting(): boolean {
      return Boolean(this.task && !this.task.progress.canEnterStep4)
    },
  },
  actions: {
    apply(task: SelectionTaskView | null, followUp?: string, conversationId?: string) {
      if (conversationId && this.conversationId && conversationId !== this.conversationId)
        return
      if (task && this.task && task.revision < this.task.revision)
        return
      this.task = task
      if (followUp)
        this.followUp = followUp
      else if (followUp === '')
        this.followUp = ''
    },
    async align(conversationId: string) {
      if (this.conversationId !== conversationId) {
        this.task = null
        this.followUp = ''
        this.comparisonDecided = false
        this.pendingResistance = null
        this.awaitingMode = false
      }
      this.conversationId = conversationId
      this.loading = true
      try {
        const response = await selectionApi.get(conversationId).send() as ApiEnvelope<SelectionTaskView | null>
        const task = parseSelectionTask(response.data)
        if (this.conversationId === conversationId) {
          this.task = task
          if (task?.comparisonRequested)
            this.comparisonDecided = true
        }
      }
      finally {
        if (this.conversationId === conversationId)
          this.loading = false
      }
    },
    async patch(patch: Omit<SelectionTaskPatchBody, 'expectedRevision'>) {
      if (!this.task || !this.conversationId)
        return
      const response = await selectionApi.patch(this.conversationId, {
        expectedRevision: this.task.revision,
        ...patch,
      }).send() as ApiEnvelope<unknown>
      const next = parseSelectionTask(response.data)
      if (next && this.conversationId)
        this.apply(next, '', this.conversationId)
    },
    /** 用户在输入框里的下一句。只消化当前这一问，系统和推荐型号留给点选。 */
    async consumeReply(conversationId: string, text: string) {
      const content = text.trim()
      if (!content)
        return
      this.conversationId = conversationId
      try {
        if (!this.task) {
          const started = await selectionApi.start(conversationId).send() as ApiEnvelope<unknown>
          const task = parseSelectionTask(started.data)
          if (!task)
            return
          this.task = task
        }
        let systems: SelectionSystemOption[] = []
        if (this.task.progress.nextMissingFields.some(item => item.field === 'applicationPart' || item.field === 'systemScope')) {
          const listed = await selectionApi.listSystems().send() as ApiEnvelope<{ items: SelectionSystemOption[] }>
          systems = listed.data?.items ?? []
        }
        if (this.awaitingMode && this.pendingResistance != null) {
          const equivalent = content.includes('当量')
          const layered = content.includes('分层')
          if (equivalent && layered) {
            this.followUp = '当量计算和分层计算只能选一种。'
            return
          }
          if (equivalent || layered) {
            const part = this.task.parts.find(item => item.targetK == null) ?? this.task.parts[0]
            if (part) {
              await this.patch({
                parts: [{
                  applicationPart: part.applicationPart,
                  targetK: this.pendingResistance,
                  targetKComparator: 'LTE',
                  targetKSource: 'USER_INPUT',
                  calculationMode: equivalent ? 'EQUIVALENT' : 'LAYERED',
                }],
              })
            }
            this.pendingResistance = null
            this.awaitingMode = false
            return
          }
          this.followUp = '按分层计算，还是当量计算？'
          return
        }
        if (this.pendingResistance != null && /^(是|是的|对|对的|没错)$/.test(content.replace(/[。！!？?\s]/g, ''))) {
          this.awaitingMode = true
          this.followUp = '好的，传热系数记下了。接下来按当量计算，还是分层计算？'
          return
        }
        const reply = parseSelectionReply(this.task, content, { comparisonDecided: this.comparisonDecided, systems })
        if (reply.type === 'ignore')
          return
        if (reply.type === 'clarify') {
          this.followUp = reply.text
          const pending = /这个(\d+(?:\.\d+)?)[，,]?\s*是不是传热(?:阻|系数)/.exec(reply.text)
          this.pendingResistance = pending ? Number(pending[1]) : this.pendingResistance
          this.awaitingMode = false
          return
        }
        if (reply.type === 'confirm') {
          const confirmed = await selectionApi.confirmReport(conversationId).send() as ApiEnvelope<{ status?: string }>
          this.followUp = confirmed.data?.status === 'QUEUED' ? '方案已提交生成。' : '这一版方案已经有了。'
          await this.align(conversationId)
          return
        }
        if (reply.type === 'searchCity') {
          const found = await selectionApi.searchRegions(reply.keyword).send() as ApiEnvelope<{ items: Array<{ code: string, name: string }> }>
          const items = found.data?.items ?? []
          if (items.length === 1) {
            await this.patch({
              regionCode: items[0].code,
              regionResolution: 'RESOLVED',
              ...(reply.buildingType ? { buildingType: reply.buildingType } : {}),
            })
            return
          }
          if (reply.buildingType)
            await this.patch({ buildingType: reply.buildingType })
          this.followUp = items.length > 1
            ? `「${reply.keyword}」有多个城市：${items.slice(0, 5).map(item => item.name).join('、')}。请说具体是哪一个。`
            : `没有找到已发布城市「${reply.keyword}」。请换一个城市名。`
          return
        }
        if (reply.comparisonDecided)
          this.comparisonDecided = true
        await this.patch(reply.patch)
      }
      catch (error) {
        this.followUp = error instanceof Error ? error.message : '这句没有写进选型条件'
      }
    },
    reset() {
      this.conversationId = null
      this.task = null
      this.followUp = ''
      this.comparisonDecided = false
      this.pendingResistance = null
      this.awaitingMode = false
    },
  },
})
