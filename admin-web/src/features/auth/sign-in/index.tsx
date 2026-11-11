import { useSearch } from '@tanstack/react-router'
import { AuthLayout } from '../auth-layout'
import { UserAuthForm } from './components/user-auth-form'

export function SignIn() {
  const { redirect } = useSearch({ from: '/(auth)/sign-in' })

  return (
    <AuthLayout>
      <div className='space-y-8'>
        <h1 className='text-2xl font-semibold tracking-tight'>登录</h1>
        <UserAuthForm redirectTo={redirect} />
      </div>
    </AuthLayout>
  )
}
