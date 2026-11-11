import { Logo } from '@/assets/logo'
import { getAppTitle } from '@/lib/env'

type AuthLayoutProps = {
  children: React.ReactNode
}

/**
 * 登录页外壳：大屏左侧品牌区、右侧表单区；小屏只留表单与轻量品牌头。
 * 不放大段说明文案，信息只保留产品名与操作本身。
 */
export function AuthLayout({ children }: AuthLayoutProps) {
  const appTitle = getAppTitle()

  return (
    <div className='grid min-h-svh bg-card lg:grid-cols-2'>
      <aside className='relative hidden overflow-hidden bg-primary p-12 text-primary-foreground lg:flex lg:flex-col lg:items-center lg:justify-center'>
        <Logo className='pointer-events-none absolute -end-28 -top-28 size-[26rem] opacity-10' />
        <div className='relative flex flex-col items-center gap-5 text-center'>
          <span className='grid size-16 place-items-center rounded-2xl bg-primary-foreground/15'>
            <Logo className='size-8' />
          </span>
          <span className='text-2xl font-semibold tracking-tight'>
            {appTitle}
          </span>
        </div>
      </aside>

      <main className='flex items-center justify-center p-6 sm:p-10'>
        <div className='w-full max-w-sm'>
          <div className='mb-10 flex items-center gap-3 lg:hidden'>
            <span className='grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground'>
              <Logo className='size-5' />
            </span>
            <span className='text-sm font-semibold tracking-tight'>
              {appTitle}
            </span>
          </div>
          {children}
        </div>
      </main>
    </div>
  )
}
