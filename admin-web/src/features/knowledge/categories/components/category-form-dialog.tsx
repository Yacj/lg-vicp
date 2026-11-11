import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createKnowledgeCategory,
  updateKnowledgeCategory,
} from '@/api/modules/knowledge'
import type { KnowledgeCategory } from '@/types/knowledge'
import { buildCategoryOptions } from '@/lib/knowledge'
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
import { Textarea } from '@/components/ui/textarea'

const CODE_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/

interface Values {
  name: string
  code: string
  parentId: string
  sortOrder: string
  description: string
  enabled: boolean
}

function errorMessage(error: unknown): string {
  if (error instanceof BusinessError || error instanceof HttpRequestError) {
    return error.message
  }
  return '保存失败，请稍后重试'
}

export interface CategoryFormDialogProps {
  categories: readonly KnowledgeCategory[]
  category: KnowledgeCategory | null
  open: boolean
  defaultParentId?: string
  onOpenChange: (open: boolean) => void
}

export function CategoryFormDialog({
  categories,
  category,
  open,
  defaultParentId = '',
  onOpenChange,
}: CategoryFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <CategoryForm
          // 每次打开都用新实例，避免 effect 重置表单
          key={`${category?.id ?? 'new'}-${defaultParentId}-${open}`}
          categories={categories}
          category={category}
          defaultParentId={defaultParentId}
          onCancel={() => onOpenChange(false)}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function CategoryForm({
  categories,
  category,
  defaultParentId,
  onCancel,
  onSaved,
}: {
  categories: readonly KnowledgeCategory[]
  category: KnowledgeCategory | null
  defaultParentId: string
  onCancel: () => void
  onSaved: () => void
}) {
  const queryClient = useQueryClient()
  const [values, setValues] = useState<Values>(() => ({
    code: category?.code ?? '',
    description: category?.description ?? '',
    enabled: category?.enabled ?? true,
    name: category?.name ?? '',
    parentId: category?.parentId ?? defaultParentId,
    sortOrder: String(category?.sortOrder ?? 0),
  }))

  const parentOptions = buildCategoryOptions(categories, category?.id)
  const codeInvalid = values.code.trim()
    ? !CODE_PATTERN.test(values.code.trim())
    : false

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        code: values.code.trim(),
        description: values.description.trim() || null,
        enabled: values.enabled,
        name: values.name.trim(),
        parentId: values.parentId || null,
        sortOrder: Number(values.sortOrder) || 0,
      }
      return category
        ? updateKnowledgeCategory(category.id, payload)
        : createKnowledgeCategory(payload)
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSuccess: async () => {
      toast.success(category ? '分类已更新' : '分类已创建')
      await queryClient.invalidateQueries({
        queryKey: ['knowledge-categories'],
      })
      onSaved()
    },
  })

  const canSubmit =
    values.name.trim().length > 0 &&
    values.code.trim().length > 0 &&
    !codeInvalid &&
    !mutation.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>{category ? '编辑分类' : '新增分类'}</DialogTitle>
        <DialogDescription>
          编码创建后不建议修改，检索与筛选会引用它。
        </DialogDescription>
      </DialogHeader>

      <div className='grid gap-4'>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='category-name'>分类名称</Label>
            <Input
              id='category-name'
              placeholder='例如：外墙保温图集'
              value={values.name}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='category-code'>编码</Label>
            <Input
              id='category-code'
              className='font-mono'
              disabled={Boolean(category)}
              placeholder='例如：atlas-insulation'
              value={values.code}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, code: event.target.value }))
              }
            />
            {codeInvalid && (
              <span className='text-xs text-destructive'>
                编码需以小写字母开头，可含数字、下划线和短横线
              </span>
            )}
          </div>
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label>上级分类</Label>
            <Select
              items={[
                { label: '顶级分类', value: 'root' },
                ...parentOptions.map((option) => ({
                  label: option.label,
                  value: option.value,
                })),
              ]}
              value={values.parentId || 'root'}
              onValueChange={(value) =>
                setValues((prev) => ({
                  ...prev,
                  parentId: value === 'root' ? '' : (value ?? ''),
                }))
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='root'>顶级分类</SelectItem>
                {parentOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='category-sort'>排序</Label>
            <Input
              id='category-sort'
              inputMode='numeric'
              value={values.sortOrder}
              onChange={(event) =>
                setValues((prev) => ({
                  ...prev,
                  sortOrder: event.target.value,
                }))
              }
            />
          </div>
        </div>

        <div className='grid gap-1.5'>
          <Label htmlFor='category-description'>说明</Label>
          <Textarea
            id='category-description'
            placeholder='这个分类收录什么资料'
            rows={3}
            value={values.description}
            onChange={(event) =>
              setValues((prev) => ({
                ...prev,
                description: event.target.value,
              }))
            }
          />
        </div>

        <div className='flex items-center justify-between rounded-md border px-3 py-2'>
          <Label className='m-0' htmlFor='category-enabled'>
            启用
          </Label>
          <Switch
            checked={values.enabled}
            id='category-enabled'
            onCheckedChange={(checked) =>
              setValues((prev) => ({ ...prev, enabled: checked }))
            }
          />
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
