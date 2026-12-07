import logoUrl from '@/assets/login-logo.png'
import { getAppTitle } from '@/lib/env'

type AuthLayoutProps = {
  children: React.ReactNode
}


export function AuthLayout({ children }: AuthLayoutProps) {
  const appTitle = getAppTitle()

  return (
    <div className='grid min-h-svh bg-card lg:grid-cols-2'>
      <aside className='relative hidden overflow-hidden bg-primary p-12 text-primary-foreground lg:flex lg:flex-col lg:items-center lg:justify-center'>
        <img
          src={logoUrl}
          alt=''
          className='pointer-events-none absolute -end-28 -top-28 h-96 w-auto opacity-10'
        />
        <div className='relative flex flex-col items-center gap-5 text-center'>
          <img
            src={logoUrl}
            alt='Longer'
            className='h-14 w-auto'
          />
          <span className='text-2xl font-semibold tracking-tight'>
            {appTitle}
          </span>
        </div>
      </aside>

      <main className='flex items-center justify-center p-6 sm:p-10'>
        <div className='w-full max-w-sm'>
          <div className='mb-10 flex items-center gap-3 lg:hidden'>
            <img
              src={logoUrl}
              alt='Longer'
              className='h-8 w-auto rounded-lg bg-primary px-2 py-1'
            />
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
