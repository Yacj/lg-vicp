import { ArrowLeft, ChevronDown, PlayCircle } from 'lucide-react'
import { knowledgeDocTypeLabel, type BadgeTone } from '@/lib/knowledge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageBreadcrumb } from '@/components/layout/page-breadcrumb'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export interface WorkspaceHeaderAction {
  key: string
  label: string
  destructive?: boolean
}

export interface KnowledgeWorkspaceHeaderProps {
  title: string
  docType: string | null | undefined
  categoryName: string | null | undefined
  statusLabel: string
  statusTone: BadgeTone
  canTest: boolean
  actions: readonly WorkspaceHeaderAction[]
  onBack: () => void
  onTest: () => void
  onAction: (key: string) => void
}

/**
 * 资料工作区头部：返回知识库 + 标题 + 「类型 · 分类」+ 状态 + 测试问答 + 更多。
 * 状态取后端折叠后的用户状态；停用版本优先显示版本状态，避免「已停用」看成「已准备好」。
 */
export function KnowledgeWorkspaceHeader({
  title,
  docType,
  categoryName,
  statusLabel,
  statusTone,
  canTest,
  actions,
  onBack,
  onTest,
  onAction,
}: KnowledgeWorkspaceHeaderProps) {
  const subtitle = [knowledgeDocTypeLabel(docType), categoryName]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className='flex flex-wrap items-start justify-between gap-4'>
      {/* <PageBreadcrumb className='w-full' tail={title} /> */}
      <div className='flex min-w-0 items-start gap-1.5'>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label='返回知识库'
                className='-ms-2 size-7 shrink-0 text-muted-foreground'
                size='icon'
                variant='ghost'
                onClick={onBack}
              />
            }
          >
            <ArrowLeft />
          </TooltipTrigger>
          <TooltipContent side='bottom'>返回知识库</TooltipContent>
        </Tooltip>
        <div className='min-w-0'>
          <h1 className='truncate text-xl font-semibold'>{title}</h1>
          {subtitle ? (
            <p className='mt-1 truncate text-sm text-muted-foreground'>
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>

      <div className='flex shrink-0 flex-wrap items-center gap-2'>
        <Badge dot variant={statusTone}>
          {statusLabel}
        </Badge>
        {canTest && (
          <Button variant='outline' onClick={onTest}>
            <PlayCircle />
            测试问答
          </Button>
        )}
        {actions.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant='outline' />}
            >
              更多
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-44'>
              {actions.map((action) => (
                <DropdownMenuItem
                  key={action.key}
                  variant={action.destructive ? 'destructive' : 'default'}
                  onClick={() => onAction(action.key)}
                >
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}
