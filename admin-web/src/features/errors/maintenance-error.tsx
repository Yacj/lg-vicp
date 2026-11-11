import { Button } from '@/components/ui/button'
import { ErrorShell } from './error-shell'

export function MaintenanceError() {
  return (
    <ErrorShell code='503' title='服务暂不可用'>
      <Button variant='outline' onClick={() => window.location.reload()}>
        重新加载
      </Button>
    </ErrorShell>
  )
}
