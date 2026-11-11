import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createKnowledgeAlias,
  updateKnowledgeAlias,
} from '@/api/modules/knowledge'
import { knowledgeTermTypes, type KnowledgeAlias, type KnowledgeTermType } from '@/types/knowledge'
import { knowledgeTermTypeLabel } from '@/lib/knowledge'
import { BusinessError, HttpRequestError } from '@/types/error'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '保存失败，请稍后重试'
}

export interface AliasFormDialogProps {
  alias: KnowledgeAlias | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AliasFormDialog({
  alias,
  open,
  onOpenChange,
}: AliasFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <AliasForm
          key={`${alias?.id ?? 'new'}-${open}`}
          alias={alias}
          onCancel={() => onOpenChange(false)}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function AliasForm({
  alias,
  onCancel,
  onSaved,
}: {
  alias: KnowledgeAlias | null
  onCancel: () => void
  onSaved: () => void
}) {
  const queryClient = useQueryClient()
  const [term, setTerm] = useState(alias?.term ?? '')
  const [aliasValue, setAliasValue] = useState(alias?.alias ?? '')
  const [termType, setTermType] = useState<KnowledgeTermType>(
    alias?.termType ?? 'SYNONYM'
  )
  const [scope, setScope] = useState(alias?.scope ?? '')
  const [enabled, setEnabled] = useState(alias?.enabled ?? true)

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        alias: aliasValue.trim(),
        enabled,
        scope: scope.trim() || undefined,
        term: term.trim(),
        termType,
      }
      return alias
        ? updateKnowledgeAlias(alias.id, payload)
        : createKnowledgeAlias(payload)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success(alias ? '别名已更新' : '别名已创建')
      await queryClient.invalidateQueries({ queryKey: ['knowledge-aliases'] })
      onSaved()
    },
  })

  const canSubmit =
    term.trim().length > 0 &&
    aliasValue.trim().length > 0 &&
    !mutation.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>{alias ? '编辑别名' : '新增别名'}</DialogTitle>
        <DialogDescription>
          别名会扩展检索词，不改变原文；作用域留空表示全局生效。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='alias-term'>标准术语</Label>
            <Input
              id='alias-term'
              placeholder='检索时使用的正式说法'
              value={term}
              onChange={(event) => setTerm(event.target.value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='alias-value'>别名</Label>
            <Input
              id='alias-value'
              placeholder='用户可能输入的说法'
              value={aliasValue}
              onChange={(event) => setAliasValue(event.target.value)}
            />
          </div>
          <div className='grid gap-1.5'>
            <Label>类型</Label>
            <Select
              items={knowledgeTermTypes.map((value) => ({
                label: knowledgeTermTypeLabel(value),
                value,
              }))}
              value={termType}
              onValueChange={(value) =>
                setTermType((value ?? 'SYNONYM') as KnowledgeTermType)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {knowledgeTermTypes.map((value) => (
                  <SelectItem key={value} value={value}>
                    {knowledgeTermTypeLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='alias-scope'>作用域</Label>
            <Input
              id='alias-scope'
              placeholder='留空为全局'
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            />
          </div>
        </div>

        <div className='flex items-center justify-between rounded-md border px-3 py-2'>
          <Label className='m-0' htmlFor='alias-enabled'>
            启用
          </Label>
          <Switch checked={enabled} id='alias-enabled' onCheckedChange={setEnabled} />
        </div>
      </div>

      <DialogFooter>
        <Button variant='outline' onClick={onCancel}>
          取消
        </Button>
        <Button disabled={!canSubmit} onClick={() => mutation.mutate()}>
          保存
        </Button>
      </DialogFooter>
    </>
  )
}
