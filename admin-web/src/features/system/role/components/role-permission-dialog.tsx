import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemRole } from '@/types/system-org'
import { ChevronRight, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import {
  fetchPermissionResources,
  fetchRolePermissions,
  setRolePermissions,
} from '@/api/modules/system-org'
import { useMenuStore } from '@/stores/menu-store'
import {
  buildPermissionTree,
  collectNodeCodes,
  collectPermissionCodes,
  mapCodesToIds,
  mapIdsToCodes,
  type PermissionNode,
} from '@/lib/permission-tree'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'

function filterTree(
  nodes: readonly PermissionNode[],
  keyword: string
): PermissionNode[] {
  const normalized = keyword.trim().toLocaleLowerCase()
  if (!normalized) {
    return [...nodes]
  }
  return nodes.flatMap<PermissionNode>((node) => {
    if (!node.children) {
      return node.label.toLocaleLowerCase().includes(normalized) ||
        (node.code ?? '').toLocaleLowerCase().includes(normalized)
        ? [node]
        : []
    }
    const children = filterTree(node.children, normalized)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

interface TreeProps {
  nodes: readonly PermissionNode[]
  selected: ReadonlySet<string>
  onToggle: (codes: string[], next: boolean) => void
}

function PermissionTree({ nodes, selected, onToggle }: TreeProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  return (
    <ul className='space-y-1'>
      {nodes.map((node) => {
        const codes = collectNodeCodes(node)
        const checkedCount = codes.filter((code) => selected.has(code)).length
        const allChecked = codes.length > 0 && checkedCount === codes.length
        const isOpen = !collapsed.has(node.key)

        if (!node.children) {
          return (
            <li key={node.key} className='flex items-start gap-2 py-1 ps-6'>
              <Checkbox
                id={node.key}
                checked={selected.has(node.code ?? '')}
                onCheckedChange={(value) => onToggle(codes, value === true)}
              />
              <label
                htmlFor={node.key}
                className='grid cursor-pointer gap-0.5 text-sm'
              >
                <span>{node.label}</span>
                {node.description && (
                  <span className='text-xs text-muted-foreground'>
                    {node.description}
                  </span>
                )}
              </label>
            </li>
          )
        }

        return (
          <li key={node.key}>
            <div className='flex items-center gap-2 py-1'>
              <button
                type='button'
                className='grid size-5 place-items-center rounded hover:bg-accent'
                aria-label={isOpen ? '收起' : '展开'}
                onClick={() =>
                  setCollapsed((prev) => {
                    const next = new Set(prev)
                    if (next.has(node.key)) {
                      next.delete(node.key)
                    } else {
                      next.add(node.key)
                    }
                    return next
                  })
                }
              >
                <ChevronRight
                  className={cn(
                    'size-4 text-muted-foreground transition-transform',
                    isOpen && 'rotate-90'
                  )}
                />
              </button>
              <Checkbox
                id={node.key}
                checked={allChecked}
                indeterminate={!allChecked && checkedCount > 0}
                onCheckedChange={(value) => onToggle(codes, value === true)}
              />
              <label
                htmlFor={node.key}
                className='cursor-pointer text-sm font-medium'
              >
                {node.label}
              </label>
              <span className='text-xs text-muted-foreground'>
                {checkedCount}/{codes.length}
              </span>
            </div>
            {isOpen && (
              <div className='ms-3 border-s ps-2'>
                <PermissionTree
                  nodes={node.children}
                  selected={selected}
                  onToggle={onToggle}
                />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export interface RolePermissionDialogProps {
  role: SystemRole | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function RolePermissionDialog({
  role,
  open,
  onOpenChange,
}: RolePermissionDialogProps) {
  const queryClient = useQueryClient()
  const routers = useMenuStore((state) => state.routers)
  const roleId = role?.id ?? null
  const [override, setOverride] = useState<Set<string> | null>(null)
  const [keyword, setKeyword] = useState('')

  const resourcesQuery = useQuery({
    enabled: open,
    queryFn: ({ signal }) => fetchPermissionResources(signal),
    queryKey: ['permission-resources'],
    staleTime: 5 * 60 * 1000,
  })

  const rolePermissionQuery = useQuery({
    enabled: open && Boolean(roleId),
    queryFn: () => {
      if (!roleId) {
        throw new Error('缺少角色')
      }
      return fetchRolePermissions(roleId)
    },
    queryKey: ['role-permissions', roleId],
  })

  const resources = resourcesQuery.data?.items ?? []

  const tree = useMemo(
    () => buildPermissionTree(routers, resources),
    [resources, routers]
  )

  const selected = useMemo(() => {
    if (override) {
      return override
    }
    const ids = rolePermissionQuery.data?.permissionIds ?? []
    return new Set(mapIdsToCodes(ids, resources))
  }, [override, resources, rolePermissionQuery.data])

  const filtered = useMemo(() => filterTree(tree, keyword), [keyword, tree])

  const toggle = (codes: string[], next: boolean) => {
    setOverride(() => {
      const base = new Set(selected)
      codes.forEach((code) => {
        if (next) {
          base.add(code)
        } else {
          base.delete(code)
        }
      })
      return base
    })
  }

  const mutation = useMutation({
    mutationFn: () => {
      if (!roleId) {
        throw new Error('缺少角色')
      }
      return setRolePermissions(roleId, mapCodesToIds(selected, resources))
    },
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '保存失败，请稍后重试'
      )
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['role-permissions'] })
      await queryClient.invalidateQueries({ queryKey: ['system-roles-manage'] })
    },
  })

  const loading = resourcesQuery.isPending || rolePermissionQuery.isPending
  const allCodes = useMemo(() => collectPermissionCodes(tree), [tree])
  const selectedCount = useMemo(
    () => allCodes.filter((code) => selected.has(code)).length,
    [allCodes, selected]
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (mutation.isPending) {
          return
        }
        if (!next) {
          setOverride(null)
          setKeyword('')
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>分配权限 · {role?.name ?? ''}</DialogTitle>
        </DialogHeader>

        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative flex-1'>
            <Search className='absolute inset-s-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
            <Input
              className='ps-8'
              placeholder='搜索权限'
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setOverride(new Set(allCodes))}
          >
            全选
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setOverride(new Set())}
          >
            清空
          </Button>
        </div>

        {loading ? (
          <p className='flex items-center gap-2 py-10 text-sm text-muted-foreground'>
            <Loader2 className='animate-spin' />
            加载中
          </p>
        ) : resourcesQuery.isError || rolePermissionQuery.isError ? (
          <p className='py-10 text-sm text-destructive'>权限加载失败</p>
        ) : filtered.length === 0 ? (
          <p className='py-10 text-sm text-muted-foreground'>没有匹配的权限</p>
        ) : (
          <ScrollArea className='h-80 rounded-md border p-3'>
            <PermissionTree
              nodes={filtered}
              selected={selected}
              onToggle={toggle}
            />
          </ScrollArea>
        )}

        <DialogFooter className='items-center sm:justify-between'>
          <span className='text-xs text-muted-foreground'>
            已选 {selectedCount} / {allCodes.length}
          </span>
          <div className='flex gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              disabled={mutation.isPending || loading}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending && <Loader2 className='animate-spin' />}
              保存
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
