import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type { SystemDepartmentMember } from '@/types/system-user'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { fetchRoles } from '@/api/modules/system-org'
import { fetchUserDetail, setUserRoles } from '@/api/modules/users'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'

export interface UserRoleDialogProps {
  user: SystemDepartmentMember | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function UserRoleDialog({
  user,
  open,
  onOpenChange,
}: UserRoleDialogProps) {
  const queryClient = useQueryClient()
  // null 表示沿用详情返回的角色，避免在 effect 里同步 state
  const [override, setOverride] = useState<string[] | null>(null)

  const rolesQuery = useQuery({
    enabled: open,
    queryFn: ({ signal }) => fetchRoles(signal),
    queryKey: ['system-roles'],
  })

  const userId = user?.id ?? null

  const detailQuery = useQuery({
    enabled: open && Boolean(userId),
    queryFn: () => {
      if (!userId) {
        throw new Error('缺少用户')
      }
      return fetchUserDetail(userId)
    },
    queryKey: ['system-user-detail', userId],
  })

  const selected = useMemo(
    () => override ?? detailQuery.data?.roles.map((role) => role.id) ?? [],
    [detailQuery.data, override]
  )

  const roles = useMemo(
    () => (rolesQuery.data?.items ?? []).filter((role) => role.enabled),
    [rolesQuery.data]
  )

  const mutation = useMutation({
    mutationFn: () => {
      if (!userId) {
        throw new Error('缺少用户')
      }
      return setUserRoles(userId, selected)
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
      await queryClient.invalidateQueries({ queryKey: ['system-user-detail'] })
      await queryClient.invalidateQueries({ queryKey: ['system-users'] })
    },
  })

  const toggle = (id: string) => {
    setOverride(
      selected.includes(id)
        ? selected.filter((item) => item !== id)
        : [...selected, id]
    )
  }

  const handleOpenChange = (next: boolean) => {
    if (mutation.isPending) {
      return
    }
    if (!next) {
      setOverride(null)
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>分配角色</DialogTitle>
        </DialogHeader>

        {rolesQuery.isPending || detailQuery.isPending ? (
          <p className='flex items-center gap-2 py-6 text-sm text-muted-foreground'>
            <Loader2 className='animate-spin' />
            加载中
          </p>
        ) : rolesQuery.isError ? (
          <p className='py-6 text-sm text-destructive'>角色加载失败</p>
        ) : roles.length === 0 ? (
          <p className='py-6 text-sm text-muted-foreground'>暂无可分配角色</p>
        ) : (
          <ScrollArea className='max-h-72'>
            <ul className='space-y-3 pe-3'>
              {roles.map((role) => (
                <li key={role.id} className='flex items-start gap-3'>
                  <Checkbox
                    id={`role-${role.id}`}
                    checked={selected.includes(role.id)}
                    onCheckedChange={() => toggle(role.id)}
                  />
                  <label htmlFor={`role-${role.id}`} className='grid gap-0.5'>
                    <span className='text-sm font-medium'>{role.name}</span>
                    {role.description && (
                      <span className='text-xs text-muted-foreground'>
                        {role.description}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}

        <DialogFooter>
          <Button
            disabled={mutation.isPending}
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            disabled={mutation.isPending || rolesQuery.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && <Loader2 className='animate-spin' />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
