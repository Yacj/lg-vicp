import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, ArrowRight, Cpu } from 'lucide-react'
import { fetchAiModels } from '@/api/modules/ai'
import { usePermissions } from '@/hooks/use-permissions'
import { resolveErrorMessage } from '@/features/ai-config/lib/format'
import { aiReasoningLevelLabel } from '@/features/ai-config/lib/labels'
import { useLooseNavigate } from '@/features/ai-config/lib/navigation'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

/** 服务端环境变量默认值，本页只读展示，不假装实时读取运行配置。 */
const AGENT_RUNTIME_LIMITS = [
  { key: 'maxSteps', label: '最大步骤数', unit: '步', value: 8 },
  { key: 'toolTimeoutMs', label: '单工具超时', unit: 'ms', value: 20000 },
  { key: 'overallTimeoutMs', label: '总超时', unit: 'ms', value: 120000 },
] as const

/** 与后端 AGENT_TOOL_NAMES 对齐，仅展示业务用途，不暴露 Schema 或代码。 */
const AGENT_TOOL_CATALOG = [
  {
    name: 'search_knowledge',
    label: '知识检索',
    purpose: '检索已发布且当前用户有权访问的知识资料（图集 / 标准 / 构造）。',
  },
  {
    name: 'get_project_context',
    label: '项目资料',
    purpose: '读取当前会话关联项目的结构化档案（名称 / 地区 / 建筑类型）。',
  },
  {
    name: 'get_project_memory',
    label: '项目记忆',
    purpose: '读取当前项目已确认的长期记忆，不含未核实假设。',
  },
  {
    name: 'thermal_calculate',
    label: '热工计算',
    purpose: '调用系统确定性热工计算引擎，禁止自行估算传热系数。',
  },
  {
    name: 'compare_products',
    label: '产品对比',
    purpose: '对已明确产品做结构化对比，返回动态维度与证据；不打分、不排名。',
  },
  {
    name: 'get_report_types',
    label: '报告类型',
    purpose: '列出可生成的报告类型及是否必须关联项目。',
  },
  {
    name: 'generate_report',
    label: '生成报告',
    purpose: '仅在用户明确要求生成报告时调用，基于已确认选择生成结构化报告。',
  },
] as const

/**
 * 高级设置：模型概览 + 运行限制 + 专业工具目录，全部只读。
 * 运行限制与工具由系统统一管理，管理员只查看，不提供编辑入口。
 */
export function AiConfigAdvancedPage() {
  const { can } = usePermissions()
  const navigate = useLooseNavigate()
  const canUseDebug = can(['system:ai:debug:use'])

  const modelsQuery = useQuery({
    queryFn: ({ signal }) => fetchAiModels(signal),
    queryKey: ['ai-models'],
  })

  const models = useMemo(() => modelsQuery.data?.items ?? [], [modelsQuery.data])
  const defaultModel = models.find((item) => item.isDefault) ?? null
  const enabledModels = models.filter((item) => item.enabled)
  const visionModels = models.filter((item) => item.supportsVision)
  const toolsAvailable = enabledModels.length > 0

  return (
    <Page>
      <PageHeader
        title='高级设置'
        actions={
          canUseDebug ? (
            <Button
              variant='outline'
              onClick={() => void navigate({ to: '/ai-ops/debug' })}
            >
              去调试台
              <ArrowRight />
            </Button>
          ) : null
        }
      />

      <PageCard className='grid gap-4 p-4'>
        <div className='flex items-center gap-2'>
          <Cpu className='size-4 text-muted-foreground' />
          <h2 className='text-sm font-semibold text-foreground'>模型概览</h2>
        </div>

        {modelsQuery.isError ? (
          <div className='rounded-md border border-destructive-border bg-destructive-bg px-3 py-2 text-sm text-destructive'>
            {resolveErrorMessage(modelsQuery.error)}
          </div>
        ) : null}

        <div className='grid gap-3 sm:grid-cols-3'>
          <div className='rounded-md border border-input px-3 py-2'>
            <p className='text-xs text-muted-foreground'>默认模型</p>
            <p className='mt-1 text-sm text-foreground'>
              {defaultModel ? (
                <>
                  {defaultModel.displayName}
                  <span className='text-muted-foreground'>
                    （{aiReasoningLevelLabel(defaultModel.reasoningLevel)}推理强度）
                  </span>
                </>
              ) : (
                <span className='text-muted-foreground'>未设置</span>
              )}
            </p>
          </div>
          <div className='rounded-md border border-input px-3 py-2'>
            <p className='text-xs text-muted-foreground'>已启用模型</p>
            <p className='mt-1 text-sm text-foreground tabular-nums'>
              {enabledModels.length} 个
            </p>
          </div>
          <div className='rounded-md border border-input px-3 py-2'>
            <p className='text-xs text-muted-foreground'>支持图片输入</p>
            <p className='mt-1 text-sm text-foreground tabular-nums'>
              {visionModels.length} 个
            </p>
          </div>
        </div>

        <p className='text-xs leading-5 text-muted-foreground'>
          模型启用后可用于系统支持的 AI 场景。建议先在「模型管理」完成准入检测，确认当前模型配置可正常调用。
        </p>

        {!defaultModel && !modelsQuery.isPending ? (
          <div className='flex items-start gap-2 rounded-md border border-info-border bg-info-bg px-3 py-2 text-sm text-info'>
            <AlertCircle className='mt-0.5 size-4 shrink-0' />
            <p>尚未设置默认模型。可在模型配置中，将已启用且检测正常的模型设为默认。</p>
          </div>
        ) : null}
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <div className='border-b border-split px-4 py-3'>
          <h2 className='text-sm font-semibold text-foreground'>运行限制</h2>
          <p className='text-xs text-muted-foreground'>
            由服务端配置决定，B 端仅展示
          </p>
        </div>
        <Table fixed className='min-w-2xl'>
          <TableHeader>
            <TableRow>
              <TableHead className='w-48'>项目</TableHead>
              <TableHead className='w-40'>取值</TableHead>
              <TableHead>来源</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {AGENT_RUNTIME_LIMITS.map((item) => (
              <TableRow key={item.key}>
                <TableCell className='text-sm text-foreground'>{item.label}</TableCell>
                <TableCell className='text-sm text-foreground tabular-nums'>
                  {item.value} {item.unit}
                </TableCell>
                <TableCell className='text-sm text-muted-foreground'>
                  系统默认，只读
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageCard>

      <PageCard className='overflow-hidden p-0'>
        <div className='border-b border-split px-4 py-3'>
          <h2 className='text-sm font-semibold text-foreground'>专业工具</h2>
          <p className='text-xs text-muted-foreground'>
            工具由系统注册，管理员只查看用途和状态，不能编辑工具定义或调用逻辑。
          </p>
        </div>
        <Table
          fixed
          className='min-w-4xl'
          containerClassName='max-h-(--table-max-height) overflow-y-auto'
        >
          <TableHeader>
            <TableRow>
              <TableHead className='w-40'>工具</TableHead>
              <TableHead>用途</TableHead>
              <TableHead className='w-24'>状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {AGENT_TOOL_CATALOG.map((tool) => (
              <TableRow key={tool.name}>
                <TableCell>
                  <p className='text-sm text-foreground'>{tool.label}</p>
                  <p className='font-mono text-xs text-muted-foreground'>{tool.name}</p>
                </TableCell>
                <TableCell className='text-sm whitespace-normal text-muted-foreground'>
                  {tool.purpose}
                </TableCell>
                <TableCell>
                  <Badge variant={toolsAvailable ? 'success' : 'secondary'}>
                    {toolsAvailable ? '可用' : '不可用'}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageCard>
    </Page>
  )
}

export default AiConfigAdvancedPage
