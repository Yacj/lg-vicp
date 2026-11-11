import { useNavigate, useRouter } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { ErrorShell } from './error-shell'

export function ForbiddenError() {
  const navigate = useNavigate()
  const { history } = useRouter()

  return (
    <ErrorShell code='403' title='无权访问'>
      <div className='flex gap-3'>
        <Button variant='outline' onClick={() => history.go(-1)}>
          返回上一页
        </Button>
        <Button onClick={() => navigate({ to: '/' })}>回到工作台</Button>
      </div>
    </ErrorShell>
  )
}
