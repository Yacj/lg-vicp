import { ConfigDrawer } from '@/components/config-drawer'
import { MiniProgramEntry } from '@/components/mini-program-entry'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { Header } from './header'

/**
 * 全局固定顶栏：搜索、小程序码、主题、外观设置、账号。
 * 由 `AuthenticatedLayout` 统一渲染，页面自身不再重复渲染 Header。
 */
export function TopBar() {
  return (
    <Header fixed className='border-b'>
      <Search className='me-auto max-w-md' />
      <MiniProgramEntry />
      <ThemeSwitch />
      <ConfigDrawer />
      <ProfileDropdown />
    </Header>
  )
}
