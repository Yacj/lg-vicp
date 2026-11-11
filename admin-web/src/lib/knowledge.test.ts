import { describe, expect, it } from 'vitest'
import type { KnowledgeCategory } from '@/types/knowledge'
import {
  buildCategoryOptions,
  buildKnowledgeFlowSteps,
  buildOverviewFacts,
  canCloneKnowledgeVersion,
  flattenCategoryTree,
  getOverviewNextStep,
  isKnowledgeIndexReady,
  isRecognitionConfirmed,
  isRecognitionSettled,
  knowledgeIndexMeta,
  recognitionResolvedCount,
  remainingOverviewBlockers,
  isKnowledgeVersionEditable,
  knowledgeCrawlerStatusMeta,
  knowledgeDocTypeLabel,
  knowledgeEvaluationJudgementMeta,
  knowledgeHealthMessages,
  knowledgeParseStatusMeta,
  knowledgeUserStatusMeta,
  knowledgeVersionStatusMeta,
} from './knowledge'

function category(
  partial: Partial<KnowledgeCategory> & { id: string; name: string }
): KnowledgeCategory {
  return {
    code: partial.id,
    createdAt: '2026-01-01T00:00:00.000Z',
    description: null,
    enabled: true,
    parentId: null,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

describe('状态文案', () => {
  it('知识类型与未知值兜底', () => {
    expect(knowledgeDocTypeLabel('DETAIL_ATLAS')).toBe('图集')
    expect(knowledgeDocTypeLabel('UNKNOWN')).toBe('其他')
  })

  it('用户状态按后端折叠口径', () => {
    expect(knowledgeUserStatusMeta('READY')).toEqual({
      label: '内容已准备',
      tone: 'success',
    })
    expect(knowledgeUserStatusMeta('SEARCHABLE_FILE_REQUIRED').tone).toBe(
      'warning'
    )
    expect(knowledgeUserStatusMeta(null).label).toBe('待解析')
  })

  it('版本与解析状态不互相推导', () => {
    expect(knowledgeVersionStatusMeta('APPROVED').label).toBe('已审核')
    expect(knowledgeParseStatusMeta('OCR_REQUIRED').label).toBe('需要识别文字')
    expect(knowledgeParseStatusMeta(undefined).label).toBe('未知')
  })

  it('评测判定四态齐全', () => {
    expect(knowledgeEvaluationJudgementMeta.PARTIAL.label).toBe('部分通过')
    expect(knowledgeEvaluationJudgementMeta.REJECTED.tone).toBe(
      'destructive-soft'
    )
  })

  it('采集源状态优先看启停', () => {
    expect(
      knowledgeCrawlerStatusMeta({ enabled: false, lastCrawlStatus: 'SUCCESS' })
        .label
    ).toBe('已停用')
    expect(
      knowledgeCrawlerStatusMeta({ enabled: true, lastCrawlStatus: 'FAILED' })
        .label
    ).toBe('最近失败')
    expect(
      knowledgeCrawlerStatusMeta({ enabled: true, lastCrawlStatus: null }).label
    ).toBe('未运行')
  })

  it('健康提示去空去重', () => {
    expect(
      knowledgeHealthMessages(['缺少可搜索文件', ' ', null, '缺少可搜索文件'])
    ).toEqual(['缺少可搜索文件'])
    expect(knowledgeHealthMessages(null)).toEqual([])
  })
})

describe('分类树', () => {
  const items = [
    category({ id: 'b', name: '标准', sortOrder: 2 }),
    category({ id: 'a', name: '图集', sortOrder: 1 }),
    category({ id: 'a-1', name: '外墙', parentId: 'a', sortOrder: 2 }),
    category({ id: 'a-2', name: '屋面', parentId: 'a', sortOrder: 1 }),
  ]

  it('按 sortOrder 深度优先展开', () => {
    expect(flattenCategoryTree(items).map((row) => [row.id, row.depth])).toEqual(
      [
        ['a', 0],
        ['a-2', 1],
        ['a-1', 1],
        ['b', 0],
      ]
    )
    expect(
      flattenCategoryTree(items).find((row) => row.id === 'a')?.childCount
    ).toBe(2)
  })

  it('孤儿节点按根节点兜底，不丢数据', () => {
    const withOrphan = [...items, category({ id: 'x', name: '孤立', parentId: 'missing' })]
    const rows = flattenCategoryTree(withOrphan)
    expect(rows).toHaveLength(5)
    expect(rows.find((row) => row.id === 'x')?.depth).toBe(0)
  })

  it('选项排除自身与后代，避免挂到自己下面', () => {
    const values = buildCategoryOptions(items, 'a').map((option) => option.value)
    expect(values).toEqual(['b'])
  })

  it('没有排除项时给出全部并带缩进', () => {
    const options = buildCategoryOptions(items)
    expect(options.map((option) => option.value)).toEqual([
      'a',
      'a-2',
      'a-1',
      'b',
    ])
    expect(options[1]?.label.startsWith('　')).toBe(true)
  })
})

describe('版本可编辑与派生', () => {
  it('只有草稿可编辑', () => {
    expect(isKnowledgeVersionEditable('DRAFT')).toBe(true)
    expect(isKnowledgeVersionEditable('APPROVED')).toBe(false)
    expect(isKnowledgeVersionEditable(null)).toBe(false)
  })

  it('已有草稿时不再派生新草稿', () => {
    expect(
      canCloneKnowledgeVersion({
        currentVersionStatus: 'DRAFT',
        hasPublishedOrRetained: true,
      })
    ).toBe(false)
    expect(
      canCloneKnowledgeVersion({
        currentVersionStatus: 'PUBLISHED',
        hasPublishedOrRetained: true,
      })
    ).toBe(true)
    expect(
      canCloneKnowledgeVersion({
        currentVersionStatus: 'PUBLISHED',
        hasPublishedOrRetained: false,
      })
    ).toBe(false)
  })
})

describe('生命周期与概览', () => {
  const rec = (over: Partial<Record<string, number>> = {}) => ({
    confirmed: 0,
    failed: 0,
    missingImage: 0,
    pending: 0,
    processing: 0,
    reviewRequired: 0,
    total: 0,
    ...over,
  })

  it('索引过期按 revision 判定，不按状态猜', () => {
    expect(
      isKnowledgeIndexReady({
        contentRevision: 2,
        indexBuiltAt: null,
        indexDirty: false,
        indexRevision: 2,
        indexStatus: 'INDEX_READY',
        versionId: 'v1',
      })
    ).toBe(true)
    expect(
      knowledgeIndexMeta({
        contentRevision: 3,
        indexBuiltAt: '2026-10-01T00:00:00.000Z',
        indexDirty: false,
        indexRevision: 2,
        indexStatus: 'INDEX_READY',
        versionId: 'v1',
      }).label
    ).toBe('需要更新')
    expect(
      knowledgeIndexMeta({
        contentRevision: 1,
        indexBuiltAt: null,
        indexDirty: true,
        indexRevision: 1,
        indexStatus: 'INDEX_PENDING',
        versionId: 'v1',
      }).label
    ).toBe('待更新')
  })

  it('文件流程五步按解析状态推进', () => {
    const steps = buildKnowledgeFlowSteps({
      index: {
        contentRevision: 1,
        indexBuiltAt: null,
        indexDirty: false,
        indexRevision: 1,
        indexStatus: 'INDEX_READY',
        versionId: 'v1',
      },
      recognitionSummary: null,
      workspace: {
        actions: {
          canBindSearchSource: false,
          canReplaceFile: false,
          canRetry: false,
        },
        currentVersion: {
          id: 'v1',
          parseStatus: 'PARSED',
          pipelineStatus: 'REVIEW_PENDING',
          status: 'DRAFT',
          userStatus: 'READY_TO_VERIFY',
          versionNo: 1,
        },
        document: {
          categoryId: null,
          currentVersionId: 'v1',
          docType: 'SPECIFICATION',
          id: 'd1',
          publishedVersionId: null,
          title: '资料',
        },
        parsing: { lastJob: null },
        primaryFile: { id: 'f1', name: 'a.pdf' },
        summary: {
          canAskAi: true,
          canPublish: false,
          canRetry: true,
          contentSource: 'ORIGINAL_FILE',
          pageCount: 12,
          sectionCount: 3,
          tocCount: 2,
        },
      },
    })
    expect(steps.map((step) => [step.label, step.state])).toEqual([
      ['上传文件', 'done'],
      ['解析内容', 'done'],
      ['查看资料', 'done'],
      ['准备问答内容', 'done'],
      ['发布', 'todo'],
    ])
  })

  it('页面流程：待核对优先提示核对', () => {
    expect(recognitionResolvedCount(rec({ confirmed: 2, failed: 1, reviewRequired: 3, total: 9 }))).toBe(6)
    expect(isRecognitionSettled(rec({ confirmed: 9, total: 9 }))).toBe(true)
    expect(isRecognitionConfirmed(rec({ confirmed: 9, total: 9 }))).toBe(true)
    expect(isRecognitionConfirmed(rec({ confirmed: 8, total: 9 }))).toBe(false)
  })

  it('概览下一步：待核对 / 索引 / 发布依次收敛', () => {
    const base = {
      canAskAi: false,
      canOpenPublish: true,
      canPublish: false,
      canRebuildIndex: true,
      canTest: true,
      index: null,
      isPageDriven: true,
      pageCount: 9,
      parseStatus: 'PARSED',
      published: false,
    }
    expect(
      getOverviewNextStep({ ...base, recognitionSummary: rec({ reviewRequired: 3, total: 9 }) })
        .reason
    ).toBe('review')
    expect(
      getOverviewNextStep({
        ...base,
        index: {
          contentRevision: 1,
          indexBuiltAt: null,
          indexDirty: false,
          indexRevision: 0,
          indexStatus: 'INDEX_PENDING',
          versionId: 'v1',
        },
        recognitionSummary: rec({ confirmed: 9, total: 9 }),
      }).reason
    ).toBe('index')
    expect(
      getOverviewNextStep({
        ...base,
        canPublish: true,
        index: {
          contentRevision: 1,
          indexBuiltAt: '2026-10-01T00:00:00.000Z',
          indexDirty: false,
          indexRevision: 1,
          indexStatus: 'INDEX_READY',
          versionId: 'v1',
        },
        recognitionSummary: rec({ confirmed: 9, total: 9 }),
      }).reason
    ).toBe('publish')
    expect(
      getOverviewNextStep({
        ...base,
        canAskAi: true,
        index: {
          contentRevision: 1,
          indexBuiltAt: '2026-10-01T00:00:00.000Z',
          indexDirty: false,
          indexRevision: 1,
          indexStatus: 'INDEX_READY',
          versionId: 'v1',
        },
        published: true,
        recognitionSummary: rec({ confirmed: 9, total: 9 }),
      }).reason
    ).toBe('published')
  })

  it('已解释的阻断原因不重复列出', () => {
    expect(
      remainingOverviewBlockers(
        ['还有 3 页待核对', '问答内容尚未更新', '还有 3 页待核对'],
        'review'
      )
    ).toEqual(['问答内容尚未更新'])
  })

  it('事实卡只在页面驱动时给出待核对/已确认', () => {
    expect(buildOverviewFacts(0, rec({ total: 0 }), true)).toEqual([])
    expect(buildOverviewFacts(10, null, false)).toEqual([
      { key: 'pages', label: '资料页数', tone: 'default', value: '10 页' },
    ])
    expect(
      buildOverviewFacts(10, rec({ confirmed: 8, reviewRequired: 2, total: 10 }), true)
    ).toEqual([
      { key: 'pages', label: '资料页数', tone: 'default', value: '10 页' },
      { key: 'review', label: '待核对', tone: 'warning', value: '2 页' },
      { key: 'confirmed', label: '已确认', tone: 'default', value: '8 页' },
    ])
  })
})
