import { describe, expect, it } from 'vitest'
import type { ProjectItem } from '@/types/project'
import {
  canDeleteProjectRow,
  formatProjectVisibilityScope,
  isProjectManager,
  normalizeVisibilityFilter,
  projectDetailTabs,
  projectMemoryStatusTone,
  projectStatusMeta,
  toStatisticsDisplay,
} from './project'

function project(extra: Partial<ProjectItem> = {}): ProjectItem {
  return {
    buildingType: null,
    canDelete: undefined,
    canManage: undefined,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdById: 'u-1',
    createdByName: '王小明',
    deletedAt: null,
    description: null,
    id: 'p-1',
    includeChildDepartments: true,
    metadata: null,
    name: '测试项目',
    ownerDepartmentId: 'd-1',
    ownerDepartmentName: '技术中心',
    region: null,
    status: 'active',
    updatedAt: '2026-01-01T00:00:00.000Z',
    visibility: 'PUBLIC',
    visibilityPolicy: 'OWNER',
    ...extra,
  }
}

describe('formatProjectVisibilityScope', () => {
  it('keeps private and public wording', () => {
    expect(formatProjectVisibilityScope(project({ visibility: 'PRIVATE' }))).toBe('私有')
    expect(formatProjectVisibilityScope(project({ visibility: 'PUBLIC' }))).toBe('公开')
  })

  it('appends the child-department suffix only when included', () => {
    expect(
      formatProjectVisibilityScope(project({ visibility: 'DEPARTMENT' }))
    ).toBe('技术中心（包含子部门）')
    expect(
      formatProjectVisibilityScope(
        project({ visibility: 'DEPARTMENT', includeChildDepartments: false })
      )
    ).toBe('技术中心')
  })

  it('falls back to a generic department label when the name is missing', () => {
    expect(
      formatProjectVisibilityScope(
        project({ visibility: 'DEPARTMENT', ownerDepartmentName: null })
      )
    ).toBe('部门（包含子部门）')
  })
})

describe('project permission helpers', () => {
  it('prefers the server-projected flag', () => {
    expect(isProjectManager(project({ canManage: true }), null, false)).toBe(true)
    expect(isProjectManager(project({ canManage: false }), 'u-1', true)).toBe(false)
  })

  it('falls back to creator or super admin', () => {
    expect(isProjectManager(project(), 'u-1', false)).toBe(true)
    expect(isProjectManager(project(), 'u-2', false)).toBe(false)
    expect(isProjectManager(project(), null, true)).toBe(true)
  })

  it('uses canDelete before manage permission', () => {
    expect(canDeleteProjectRow(project({ canDelete: false }), 'u-1', true)).toBe(false)
    expect(canDeleteProjectRow(project({ canDelete: true }), 'u-9', false)).toBe(true)
    expect(canDeleteProjectRow(project(), 'u-1', false)).toBe(true)
  })
})

describe('statistics display', () => {
  it('omits department when the backend does not return it', () => {
    expect(toStatisticsDisplay({ total: 3, public: 1, private: 2 })).toEqual({
      total: 3,
      public: 1,
      private: 2,
      department: null,
    })
  })

  it('keeps a real zero department count', () => {
    expect(
      toStatisticsDisplay({ total: 0, public: 0, private: 0, department: 0 })
        .department
    ).toBe(0)
  })
})

describe('detail tabs', () => {
  it('always keeps overview and conversations, others follow permission', () => {
    expect(
      projectDetailTabs({
        canViewAiMemory: false,
        canViewAuditLogs: false,
        canViewReports: false,
      }).map((tab) => tab.key)
    ).toEqual(['overview', 'conversations'])

    expect(
      projectDetailTabs({
        canViewAiMemory: true,
        canViewAuditLogs: true,
        canViewReports: true,
      }).map((tab) => tab.key)
    ).toEqual(['overview', 'conversations', 'reports', 'memory', 'audit'])
  })
})

describe('meta helpers', () => {
  it('maps status and memory tone to badge variants', () => {
    expect(projectStatusMeta('active')).toEqual({ label: '正常', tone: 'success' })
    expect(projectStatusMeta('deleted')).toEqual({ label: '已删除', tone: 'secondary' })
    expect(projectMemoryStatusTone('PENDING')).toBe('warning')
    expect(projectMemoryStatusTone('REJECTED')).toBe('destructive-soft')
  })

  it('normalizes visibility filter values', () => {
    expect(normalizeVisibilityFilter('PUBLIC')).toBe('PUBLIC')
    expect(normalizeVisibilityFilter('all')).toBeUndefined()
    expect(normalizeVisibilityFilter(undefined)).toBeUndefined()
  })
})
