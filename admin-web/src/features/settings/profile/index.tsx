import { ContentSection } from '../components/content-section'
import { ProfileForm } from './profile-form'

export function SettingsProfile() {
  return (
    <ContentSection
      title='个人资料'
      desc='查看并维护个人资料，修改仅保存在当前浏览器；角色与数据范围由管理员维护。'
    >
      <ProfileForm />
    </ContentSection>
  )
}
