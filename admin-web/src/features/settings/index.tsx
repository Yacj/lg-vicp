import { Outlet } from '@tanstack/react-router'
import { ShieldCheck, UserRound } from 'lucide-react'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { SidebarNav } from './components/sidebar-nav'

const sidebarNavItems = [
  {
    title: '个人资料',
    href: '/settings',
    icon: <UserRound size={16} />,
  },
  {
    title: '账号安全',
    href: '/settings/account',
    icon: <ShieldCheck size={16} />,
  },
]

export function Settings() {
  return (
    <Page>
      <PageHeader title='账号设置' />

      <div className='flex min-h-0 flex-1 flex-col gap-4 lg:flex-row'>
        <PageCard className='shrink-0 p-2 lg:w-52'>
          <SidebarNav items={sidebarNavItems} />
        </PageCard>

        <PageCard className='min-w-0 flex-1 p-6'>
          <Outlet />
        </PageCard>
      </div>
    </Page>
  )
}
