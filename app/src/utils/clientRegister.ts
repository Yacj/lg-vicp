import type { PasswordRegisterBody } from '@/api/types'

const PHONE_PATTERN = /^1[3-9]\d{9}$/

export interface ClientRegisterForm {
  phone: string
  password: string
  confirmPassword: string
  agreementChecked: boolean
  businessIdentity?: 'GENERAL' | 'DESIGNER'
  companyName?: string
}

export function buildRegisterPasswordBody(form: ClientRegisterForm): { ok: true, data: PasswordRegisterBody } | { ok: false, error: string } {
  const phone = form.phone.trim()
  if (!PHONE_PATTERN.test(phone)) {
    return { ok: false, error: '请输入正确的手机号' }
  }
  if (form.password.length < 5) {
    return { ok: false, error: '密码至少需要 5 位' }
  }
  if (form.password !== form.confirmPassword) {
    return { ok: false, error: '两次输入的密码不一致' }
  }
  if (!form.agreementChecked) {
    return { ok: false, error: '请先阅读并同意用户协议和隐私政策' }
  }
  const companyName = form.companyName?.trim()
  if (form.businessIdentity === 'DESIGNER' && !companyName) {
    return { ok: false, error: '设计师必须填写单位名称' }
  }

  return {
    ok: true,
    data: {
      clientType: 'C_APP',
      phone,
      password: form.password,
      ...(form.businessIdentity ? { businessIdentity: form.businessIdentity } : {}),
      ...(companyName ? { companyName } : {}),
    },
  }
}
