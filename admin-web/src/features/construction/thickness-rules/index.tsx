import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  createThicknessRule,
  fetchInsulationSystems,
  fetchThicknessRules,
} from '@/api/modules/construction'
import { Page, PageCard, PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export default function ThicknessRulesPage() {
  const queryClient = useQueryClient()
  const systems = useQuery({ queryKey: ['insulation-systems'], queryFn: ({ signal }) => fetchInsulationSystems(signal) })
  const rules = useQuery({ queryKey: ['thickness-rules'], queryFn: ({ signal }) => fetchThicknessRules(signal) })
  const [systemId, setSystemId] = useState('')
  const [part, setPart] = useState<'ALL' | 'EXTERNAL_WALL' | 'ROOF'>('ALL')
  const [mode, setMode] = useState<'ALL' | 'EQUIVALENT' | 'LAYERED'>('ALL')
  const [minThickness, setMinThickness] = useState('')
  const names = new Map((systems.data?.items ?? []).map((item) => [item.id, item.name]))
  const save = useMutation({
    mutationFn: () => createThicknessRule(systemId, {
      applicationPart: part === 'ALL' ? null : part,
      calculationMode: mode === 'ALL' ? null : mode,
      minThicknessMm: Number(minThickness),
    }),
    onSuccess: async () => {
      toast.success('已保存草稿。未配置的体系仍显示待核验，不会写成 0。')
      setMinThickness('')
      await queryClient.invalidateQueries({ queryKey: ['thickness-rules'] })
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : '保存失败'),
  })

  return (
    <Page>
      <PageHeader title='体系最低厚度' description='只展示已配置规则。没有规则就是待核验，不能用 0 代替。' />
      <PageCard>
        <div className='mb-4 flex flex-wrap items-end gap-3'>
          <Select items={(systems.data?.items ?? []).map((item) => ({ label: item.name, value: item.id }))} value={systemId} onValueChange={(value) => setSystemId(value ?? '')}>
            <SelectTrigger className='w-64'><SelectValue placeholder='选择体系' /></SelectTrigger>
            <SelectContent>{(systems.data?.items ?? []).map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select items={[{ label: '全部位', value: 'ALL' }, { label: '外墙', value: 'EXTERNAL_WALL' }, { label: '屋面', value: 'ROOF' }]} value={part} onValueChange={(value) => setPart((value as typeof part) ?? 'ALL')}>
            <SelectTrigger className='w-32'><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>全部位</SelectItem>
              <SelectItem value='EXTERNAL_WALL'>外墙</SelectItem>
              <SelectItem value='ROOF'>屋面</SelectItem>
            </SelectContent>
          </Select>
          <Select items={[{ label: '两种算法通用', value: 'ALL' }, { label: '当量', value: 'EQUIVALENT' }, { label: '分层', value: 'LAYERED' }]} value={mode} onValueChange={(value) => setMode((value as typeof mode) ?? 'ALL')}>
            <SelectTrigger className='w-40'><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value='ALL'>两种算法通用</SelectItem>
              <SelectItem value='EQUIVALENT'>当量</SelectItem>
              <SelectItem value='LAYERED'>分层</SelectItem>
            </SelectContent>
          </Select>
          <Input className='w-32' value={minThickness} placeholder='最小厚度 mm' onChange={(event) => setMinThickness(event.target.value)} />
          <Button disabled={!systemId || !(Number(minThickness) > 0) || save.isPending} onClick={() => save.mutate()}>新增草稿</Button>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>体系</TableHead>
              <TableHead>部位</TableHead>
              <TableHead>算法</TableHead>
              <TableHead>最小厚度</TableHead>
              <TableHead>状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rules.data?.items ?? []).map((rule) => (
              <TableRow key={rule.id}>
                <TableCell>{names.get(rule.systemId) ?? rule.systemId}</TableCell>
                <TableCell>{rule.applicationPart === 'ROOF' ? '屋面' : rule.applicationPart === 'EXTERNAL_WALL' ? '外墙' : '通用'}</TableCell>
                <TableCell>{rule.calculationMode === 'EQUIVALENT' ? '当量' : rule.calculationMode === 'LAYERED' ? '分层' : '通用'}</TableCell>
                <TableCell>{rule.minThicknessMm ?? '待核验'}</TableCell>
                <TableCell>{rule.status === 'PUBLISHED' ? '已发布' : '未发布'}</TableCell>
              </TableRow>
            ))}
            {!rules.data?.items.length && (
              <TableRow><TableCell colSpan={5}>还没有最低厚度规则，相关体系显示为待核验。</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </PageCard>
    </Page>
  )
}
