import { useQuery } from '@tanstack/react-query'
import type { SystemDepartmentTreeNode } from '@/types/system-org'
import { Loader2 } from 'lucide-react'
import { fetchDepartmentTree } from '@/api/modules/system-org'
import { cn } from '@/lib/utils'

/** 层级缩进用固定档位，避免内联样式 */
const INDENT = ['ps-2', 'ps-5', 'ps-8', 'ps-11', 'ps-14'] as const

function indentClass(depth: number): string {
  return INDENT[Math.min(depth, INDENT.length - 1)] ?? 'ps-2'
}

interface TreeRowProps {
  node: SystemDepartmentTreeNode
  depth: number
  value: string
  onChange: (id: string) => void
}

function TreeRow({ node, depth, value, onChange }: TreeRowProps) {
  const active = value === node.id
  return (
    <li>
      <button
        type='button'
        onClick={() => onChange(node.id)}
        className={cn(
          'flex h-8 w-full items-center rounded-md pe-2 text-start text-sm transition-colors',
          indentClass(depth),
          active
            ? 'bg-primary/10 font-medium text-primary'
            : 'text-foreground/80 hover:bg-accent hover:text-accent-foreground'
        )}
        aria-current={active ? 'true' : undefined}
      >
        <span className='truncate'>{node.name}</span>
      </button>
      {node.children.length > 0 && (
        <ul className='mt-0.5 space-y-0.5'>
          {node.children.map((child) => (
            <TreeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              value={value}
              onChange={onChange}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

export interface DepartmentTreeProps {
  value: string
  onChange: (id: string) => void
}

export function DepartmentTree({ value, onChange }: DepartmentTreeProps) {
  const { data, isPending, isError } = useQuery({
    queryFn: ({ signal }) => fetchDepartmentTree(signal),
    queryKey: ['system-department-tree'],
    staleTime: 5 * 60 * 1000,
  })

  if (isPending) {
    return (
      <p className='flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground'>
        <Loader2 className='animate-spin' />
        加载中
      </p>
    )
  }

  if (isError) {
    return <p className='px-2 py-3 text-sm text-destructive'>部门加载失败</p>
  }

  return (
    <nav aria-label='部门筛选' className='py-1'>
      <ul className='space-y-0.5'>
        <li>
          <button
            type='button'
            onClick={() => onChange('')}
            className={cn(
              'flex h-8 w-full items-center rounded-md ps-2 pe-2 text-start text-sm transition-colors',
              value === ''
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-foreground/80 hover:bg-accent hover:text-accent-foreground'
            )}
            aria-current={value === '' ? 'true' : undefined}
          >
            全部部门
          </button>
        </li>
        {(data?.items ?? []).map((node) => (
          <TreeRow
            key={node.id}
            depth={0}
            node={node}
            value={value}
            onChange={onChange}
          />
        ))}
      </ul>
    </nav>
  )
}
