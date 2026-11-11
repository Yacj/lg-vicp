import { describe, expect, it } from 'vitest'
import type { SystemDepartmentTreeNode } from '@/types/system-org'
import {
  collectDepartmentParentIds,
  collectDepartmentSubtreeIds,
  filterDepartmentTree,
  findDepartmentTreeNode,
  flattenDepartmentOptions,
  flattenDepartmentTree,
  flattenVisibleDepartmentTree,
} from './system-org'

function node(
  id: string,
  name: string,
  children: SystemDepartmentTreeNode[] = [],
  extra: Partial<SystemDepartmentTreeNode> = {}
): SystemDepartmentTreeNode {
  return {
    children,
    code: `${id}_code`,
    createdAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    email: null,
    enabled: true,
    id,
    leader: null,
    name,
    parentId: null,
    phone: null,
    sortOrder: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  }
}

const tree: SystemDepartmentTreeNode[] = [
  node('1', '总公司', [
    node('1-1', '技术部', [
      node('1-1-1', '前端组'),
      node('1-1-2', '后端组'),
    ]),
    node('1-2', '销售部'),
  ]),
  node('2', '分公司'),
]

describe('filterDepartmentTree', () => {
  it('returns a deep copy when keyword is blank', () => {
    const result = filterDepartmentTree(tree, '   ')
    expect(result).toHaveLength(2)
    expect(result[0]).not.toBe(tree[0])
    expect(result[0]?.children[0]).not.toBe(tree[0]?.children[0])
  })

  it('keeps the whole subtree of a matched node', () => {
    const result = filterDepartmentTree(tree, '技术')
    expect(result.map((item) => item.id)).toEqual(['1'])
    expect(result[0]?.children.map((item) => item.id)).toEqual(['1-1'])
    expect(result[0]?.children[0]?.children).toHaveLength(2)
  })

  it('keeps ancestors only as path when a child matches', () => {
    const result = filterDepartmentTree(tree, '后端')
    expect(result.map((item) => item.id)).toEqual(['1'])
    expect(result[0]?.children.map((item) => item.id)).toEqual(['1-1'])
    expect(result[0]?.children[0]?.children.map((item) => item.id)).toEqual([
      '1-1-2',
    ])
  })

  it('matches leader names case-insensitively', () => {
    const withLeader = [node('9', '采购部', [], { leader: 'Zhang San' })]
    expect(filterDepartmentTree(withLeader, 'zhang')).toHaveLength(1)
    expect(filterDepartmentTree(withLeader, 'li')).toHaveLength(0)
  })
})

describe('flattenDepartmentTree', () => {
  it('walks depth-first', () => {
    expect(flattenDepartmentTree(tree).map((item) => item.id)).toEqual([
      '1',
      '1-1',
      '1-1-1',
      '1-1-2',
      '1-2',
      '2',
    ])
  })
})

describe('flattenVisibleDepartmentTree', () => {
  it('hides children of collapsed nodes', () => {
    const rows = flattenVisibleDepartmentTree(tree, new Set())
    expect(rows.map((row) => row.node.id)).toEqual(['1', '2'])
    expect(rows.map((row) => row.hasChildren)).toEqual([true, false])
  })

  it('expands only the requested branch and tracks depth', () => {
    const rows = flattenVisibleDepartmentTree(tree, new Set(['1']))
    expect(rows.map((row) => `${row.node.id}@${row.depth}`)).toEqual([
      '1@0',
      '1-1@1',
      '1-2@1',
      '2@0',
    ])
  })
})

describe('department helpers', () => {
  it('finds a nested node and returns null when missing', () => {
    expect(findDepartmentTreeNode(tree, '1-1-2')?.name).toBe('后端组')
    expect(findDepartmentTreeNode(tree, '404')).toBeNull()
  })

  it('collects the whole subtree of an edited node', () => {
    const target = findDepartmentTreeNode(tree, '1-1')
    expect(target).not.toBeNull()
    expect([...collectDepartmentSubtreeIds(target!)].sort()).toEqual([
      '1-1',
      '1-1-1',
      '1-1-2',
    ])
  })

  it('lists parent ids only', () => {
    expect(collectDepartmentParentIds(tree)).toEqual(['1', '1-1'])
  })

  it('flattens options with indent and honours exclusions', () => {
    const options = flattenDepartmentOptions(tree)
    expect(options[0]?.label).toBe('总公司')
    expect(options[1]?.label).toBe('\u3000技术部')
    const withoutTech = flattenDepartmentOptions(tree, 0, new Set(['1-1']))
    expect(withoutTech.map((option) => option.id)).toEqual([
      '1',
      '1-2',
      '2',
    ])
  })
})
