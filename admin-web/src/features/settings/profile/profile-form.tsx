import { useState } from 'react'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useProfileAvatar } from '@/hooks/use-profile-avatar'
import { readProfileOverride, writeProfileOverride } from '@/lib/local-profile'
import { accountRoleLabels, userStatusLabels } from '@/lib/system-user'
import { dataScopeLabels } from '@/lib/system-role'
import { useAuthStore } from '@/stores/auth-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { FileUpload, type UploadedFile } from '@/components/upload'

const MAX_AVATAR_BYTES = 2 * 1024 * 1024

const profileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, '请输入姓名')
    .max(20, '姓名不能超过 20 个字符'),
  phone: z
    .string()
    .trim()
    .regex(/^1[3-9]\d{9}$/, '请输入 11 位手机号')
    .or(z.literal('')),
  email: z.string().trim().email('邮箱格式不正确').or(z.literal('')),
})

type ProfileValues = z.infer<typeof profileSchema>

function ReadonlyRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className='grid grid-cols-[6rem_1fr] items-center gap-4 py-2.5'>
      <dt className='text-sm leading-5 text-muted-foreground'>{label}</dt>
      <dd className='min-w-0 text-sm leading-5 text-foreground'>{children}</dd>
    </div>
  )
}

export function ProfileForm() {
  const user = useAuthStore((state) => state.user)
  const departments = useAuthStore((state) => state.departments)
  const dataScopes = useAuthStore((state) => state.dataScopes)
  const updateLocalProfile = useAuthStore((state) => state.updateLocalProfile)

  const { fileId: avatarFileId, url: avatarUrl } = useProfileAvatar()
  const override = readProfileOverride()
  // 上传或移除后重挂载，让 compact 上传器拿到新的初值
  const [avatarKey, setAvatarKey] = useState(0)

  const form = useForm<ProfileValues>({
    defaultValues: {
      displayName: user?.displayName ?? '',
      email: user?.email ?? '',
      phone: user?.phone ?? '',
    },
    resolver: zodResolver(profileSchema),
  })

  const scope = dataScopes[0]?.dataScope

  const avatarPreview = avatarUrl ?? override.avatar ?? undefined
  const avatarValue: UploadedFile[] = avatarPreview
    ? [
        {
          file: null,
          fileId: avatarFileId ?? undefined,
          id: avatarFileId ?? 'legacy-avatar',
          mime: 'image/png',
          name: '头像',
          phase: 'success',
          previewUrl: avatarPreview,
          progress: 100,
          size: 0,
        },
      ]
    : []

  const handleAvatarUploaded = (file: UploadedFile) => {
    if (!file.fileId) {
      return
    }
    writeProfileOverride({
      ...readProfileOverride(),
      avatar: undefined,
      avatarFileId: file.fileId,
    })
    setAvatarKey((prev) => prev + 1)
    toast.success('头像已更新')
  }

  const handleAvatarRemove = () => {
    writeProfileOverride({
      ...readProfileOverride(),
      avatar: undefined,
      avatarFileId: undefined,
    })
    setAvatarKey((prev) => prev + 1)
    toast.success('头像已移除')
  }

  const onSubmit = (values: ProfileValues) => {
    updateLocalProfile({
      displayName: values.displayName,
      email: values.email,
      phone: values.phone,
    })
    toast.success('资料已保存到当前浏览器')
  }

  return (
    <div className='space-y-6'>
      {/* 头像：走文件中心真实上传，本地即时预览，只把 fileId 写进本地资料 */}
      <div className='flex items-center gap-4'>
        <FileUpload
          key={avatarKey}
          variant='compact'
          multiple={false}
          accept={['image/png', 'image/jpeg']}
          maxSize={MAX_AVATAR_BYTES}
          pollStatus={false}
          defaultValue={avatarValue}
          labels={{ select: '更换头像' }}
          onError={(file) => toast.error(file.error ?? '头像上传失败')}
          onUploaded={handleAvatarUploaded}
          title='更换头像'
        />

        <div className='min-w-0'>
          <p className='text-sm leading-5 font-medium text-foreground'>
            头像
          </p>
          <p className='mt-1 text-xs leading-5 text-fg-tertiary'>
            点击头像上传，支持 JPG / PNG，建议 256×256，不超过 2MB
          </p>
          {avatarPreview ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='mt-1.5 h-7 px-2 text-xs'
              onClick={handleAvatarRemove}
            >
              <Trash2 />
              移除头像
            </Button>
          ) : null}
        </div>
      </div>

      <Separator />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className='space-y-5'>
          <FormField
            control={form.control}
            name='displayName'
            render={({ field }) => (
              <FormItem>
                <FormLabel>姓名</FormLabel>
                <FormControl>
                  <Input
                    placeholder='请输入姓名'
                    className='max-w-sm'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='phone'
            render={({ field }) => (
              <FormItem>
                <FormLabel>手机号</FormLabel>
                <FormControl>
                  <Input
                    placeholder='请输入手机号'
                    className='max-w-sm'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='email'
            render={({ field }) => (
              <FormItem>
                <FormLabel>邮箱</FormLabel>
                <FormControl>
                  <Input
                    type='email'
                    placeholder='请输入邮箱'
                    className='max-w-sm'
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className='flex items-center gap-2 pt-1'>
            <Button type='submit'>保存</Button>
            <Button type='button' variant='outline' onClick={() => form.reset()}>
              重置
            </Button>
          </div>
          <FormDescription>
            修改仅保存在当前浏览器，不会同步到平台账号。
          </FormDescription>
        </form>
      </Form>

      <Separator />

      <div>
        <h3 className='mb-2 text-sm leading-5 font-semibold text-foreground'>
          账号信息
        </h3>
        <dl className='divide-y divide-split'>
          <ReadonlyRow label='角色'>
            {user ? accountRoleLabels[user.role] : '—'}
          </ReadonlyRow>
          <ReadonlyRow label='所属部门'>
            {departments.length > 0
              ? departments.map((department) => department.name).join('、')
              : '—'}
          </ReadonlyRow>
          <ReadonlyRow label='数据范围'>
            {scope ? dataScopeLabels[scope] : '—'}
          </ReadonlyRow>
          <ReadonlyRow label='账号状态'>
            {user ? (
              <Badge
                dot
                variant={user.status === 'ACTIVE' ? 'success' : 'warning'}
              >
                {userStatusLabels[user.status]}
              </Badge>
            ) : (
              '—'
            )}
          </ReadonlyRow>
        </dl>
        <p className='mt-3 text-xs leading-5 text-fg-tertiary'>
          角色、部门与数据范围由平台管理员维护，如需调整请联系系统管理员。
        </p>
      </div>
    </div>
  )
}
