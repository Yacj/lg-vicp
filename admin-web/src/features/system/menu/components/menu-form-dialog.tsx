import { useEffect, useMemo } from 'react'
import { z } from 'zod'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusinessError, HttpRequestError } from '@/types/error'
import type {
  SystemMenu,
  SystemMenuTreeNode,
  SystemMenuType,
} from '@/types/system-org'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createMenu, updateMenu } from '@/api/modules/system-org'
import { useMenuStore } from '@/stores/menu-store'
import {
  collectMenuSubtreeIds,
  emptyMenuForm,
  menuComponentOptions,
  menuTypeLabels,
  toMenuForm,
  toMenuInput,
  toMenuParentOptions,
  validateMenuInput,
  type MenuFormValues,
} from '@/lib/system-menu'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { MenuIconPicker } from './menu-icon-picker'
import { MenuParentPicker } from './menu-parent-picker'

const schema = z.object({
  component: z.string(),
  enabled: z.boolean(),
  icon: z.string().nullable(),
  isExternal: z.boolean(),
  menuType: z.enum(['DIRECTORY', 'MENU', 'BUTTON']),
  name: z
    .string()
    .trim()
    .min(1, '请输入菜单名称')
    .max(120, '名称不超过 120 个字符'),
  parentId: z.string(),
  permissionCode: z.string().trim().max(120, '权限码不超过 120 个字符'),
  routePath: z.string().trim(),
  sortOrder: z
    .string()
    .trim()
    .regex(/^-?\d+$/, '排序值必须是整数'),
  visible: z.boolean(),
})

type Values = z.infer<typeof schema>

const MENU_TYPE_OPTIONS: SystemMenuType[] = ['DIRECTORY', 'MENU', 'BUTTON']

export interface MenuFormDialogProps {
  open: boolean
  menu: SystemMenu | null
  /** 平铺菜单，用于上级排除与路径去重 */
  items: readonly SystemMenu[]
  /** 菜单树，用于上级选项 */
  tree: readonly SystemMenuTreeNode[]
  /** 新增子级/同级时预置的上级 id */
  defaultParentId: string
  onOpenChange: (open: boolean) => void
}

export function MenuFormDialog({
  open,
  menu,
  items,
  tree,
  defaultParentId,
  onOpenChange,
}: MenuFormDialogProps) {
  const isEdit = Boolean(menu)
  const queryClient = useQueryClient()

  const form = useForm<Values>({
    defaultValues: emptyMenuForm(defaultParentId) as Values,
    resolver: zodResolver(schema),
  })

  useEffect(() => {
    if (!open) {
      return
    }
    const next = menu ? toMenuForm(menu) : emptyMenuForm(defaultParentId)
    form.reset(next as Values)
  }, [defaultParentId, form, menu, open])

  const menuType = useWatch({ control: form.control, name: 'menuType' })
  const isExternal = useWatch({ control: form.control, name: 'isExternal' })
  const iconValue = useWatch({ control: form.control, name: 'icon' })
  const componentValue = useWatch({ control: form.control, name: 'component' })

  const parentOptions = useMemo(() => {
    const excluded = menu
      ? collectMenuSubtreeIds(items, menu.id)
      : new Set<string>()
    return toMenuParentOptions(tree, excluded)
  }, [items, menu, tree])

  /** 白名单之外的历史值也要能显示出来，避免编辑时被悄悄清空 */
  const componentOptions = useMemo(() => {
    const keys = menuComponentOptions()
    return componentValue && !keys.includes(componentValue)
      ? [...keys, componentValue]
      : keys
  }, [componentValue])

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const input = toMenuInput(values as MenuFormValues)
      return menu ? updateMenu(menu.id, input) : createMenu(input)
    },
    onError: (error) => {
      toast.error(
        error instanceof BusinessError || error instanceof HttpRequestError
          ? error.message
          : '操作失败，请稍后重试'
      )
    },
    onSuccess: async (result) => {
      toast.success(result.message)
      onOpenChange(false)
      await queryClient.invalidateQueries({ queryKey: ['system-menus'] })
      try {
        await useMenuStore.getState().load()
      } catch {
        toast.warning('菜单已保存，但侧栏菜单刷新失败，请刷新页面')
      }
    },
  })

  const handleTypeChange = (next: SystemMenuType) => {
    form.setValue('menuType', next)
    if (next === 'BUTTON') {
      form.setValue('routePath', '')
      form.setValue('component', '')
      form.setValue('icon', null)
      form.setValue('isExternal', false)
      return
    }
    if (next === 'DIRECTORY') {
      form.setValue('component', '')
      form.setValue('isExternal', false)
    }
  }

  const submit = form.handleSubmit((values) => {
    const issues = validateMenuInput(
      values as MenuFormValues,
      items,
      menu?.id ?? null
    )
    if (issues.length > 0) {
      toast.error(issues.join('；'))
      return
    }
    mutation.mutate(values)
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => mutation.isPending || onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑菜单' : '新增菜单'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form className='grid gap-4' onSubmit={submit}>
            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='parentId'
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel>上级菜单</FormLabel>
                    <FormControl>
                      <MenuParentPicker
                        invalid={Boolean(fieldState.error)}
                        options={parentOptions}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='menuType'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>菜单类型</FormLabel>
                    <Select
                      items={MENU_TYPE_OPTIONS.map((type) => ({
                        label: menuTypeLabels[type],
                        value: type,
                      }))}
                      value={field.value}
                      onValueChange={(value) =>
                        handleTypeChange(value as SystemMenuType)
                      }
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {MENU_TYPE_OPTIONS.map((type) => (
                          <SelectItem key={type} value={type}>
                            {menuTypeLabels[type]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>菜单名称</FormLabel>
                    <FormControl>
                      <Input autoComplete='off' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {menuType === 'BUTTON' ? (
                <FormField
                  control={form.control}
                  name='permissionCode'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>权限码</FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          placeholder='system:dept:add'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : (
                <FormItem>
                  <FormLabel>图标</FormLabel>
                  <MenuIconPicker
                    disabled={mutation.isPending}
                    value={iconValue}
                    onChange={(next) => form.setValue('icon', next)}
                  />
                </FormItem>
              )}
            </div>

            {menuType === 'DIRECTORY' && (
              <FormField
                control={form.control}
                name='routePath'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>目录路径</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder='/system'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            {menuType === 'MENU' && (
              <>
                <FormField
                  control={form.control}
                  name='isExternal'
                  render={({ field }) => (
                    <FormItem className='flex items-center justify-between rounded-md border px-3 py-2'>
                      <FormLabel className='m-0'>外链菜单</FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='routePath'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {isExternal ? '外链地址' : '路由路径'}
                      </FormLabel>
                      <FormControl>
                        <Input
                          autoComplete='off'
                          placeholder={
                            isExternal ? 'https://example.com' : '/system/menu'
                          }
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {!isExternal && (
                  <FormField
                    control={form.control}
                    name='component'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>组件白名单</FormLabel>
                        <Select
                          items={componentOptions.map((key) => ({
                            label: key,
                            value: key,
                          }))}
                          value={field.value || undefined}
                          onValueChange={(value) => field.onChange(value ?? '')}
                        >
                          <FormControl>
                            <SelectTrigger className='w-full'>
                              <SelectValue placeholder='选择已迁移的页面组件' />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {componentOptions.map((key) => (
                              <SelectItem key={key} value={key}>
                                {key}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </>
            )}

            {menuType !== 'BUTTON' && (
              <FormField
                control={form.control}
                name='permissionCode'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>访问权限编码</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete='off'
                        placeholder='system:menu:list'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <div className='grid gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='sortOrder'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>排序</FormLabel>
                    <FormControl>
                      <Input inputMode='numeric' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {menuType !== 'BUTTON' && (
                <FormField
                  control={form.control}
                  name='visible'
                  render={({ field }) => (
                    <FormItem className='flex min-w-0 items-center justify-between self-end rounded-md border px-3 py-2'>
                      <FormLabel className='m-0'>在侧栏显示</FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}
            </div>

            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <FormItem className='flex items-center justify-between rounded-md border px-3 py-2'>
                  <FormLabel className='m-0'>启用</FormLabel>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button
                disabled={mutation.isPending}
                type='button'
                variant='outline'
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button disabled={mutation.isPending} type='submit'>
                {mutation.isPending && <Loader2 className='animate-spin' />}
                保存
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
