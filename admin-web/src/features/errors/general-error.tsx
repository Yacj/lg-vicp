import { useNavigate, useRouter } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ErrorShell } from './error-shell'

type GeneralErrorProps = React.HTMLAttributes<HTMLDivElement> & {
  minimal?: boolean
}

export function GeneralError({
  className,
  minimal = false,
}: GeneralErrorProps) {
  const navigate = useNavigate()
  const { history } = useRouter()

  if (minimal) {
    return (
      <div
        className={cn(
          'flex h-svh flex-col items-center justify-center',
          className
        )}
      >
        <span className='text-xl font-semibold tracking-tight'>服务器出错</span>
      </div>
    )
  }

  return (
    <ErrorShell className={className} code='500' title='服务器出错'>
      <div className='flex gap-3'>
        <Button variant='outline' onClick={() => history.go(-1)}>
          返回上一页
        </Button>
        <Button onClick={() => navigate({ to: '/' })}>回到工作台</Button>
      </div>
    </ErrorShell>
  )
}
