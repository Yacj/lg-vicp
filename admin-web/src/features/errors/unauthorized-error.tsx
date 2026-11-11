import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { ErrorShell } from './error-shell'

export function UnauthorisedError() {
  const navigate = useNavigate()

  return (
    <ErrorShell code='401' title='登录状态已过期'>
      <Button onClick={() => navigate({ to: '/sign-in' })}>重新登录</Button>
    </ErrorShell>
  )
}
