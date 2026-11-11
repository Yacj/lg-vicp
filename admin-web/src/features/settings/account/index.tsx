import { ContentSection } from '../components/content-section'
import { AccountForm } from './account-form'

export function SettingsAccount() {
  return (
    <ContentSection
      title='账号安全'
      desc='查看登录凭证与安全策略，密码由平台统一策略管理。'
    >
      <AccountForm />
    </ContentSection>
  )
}
