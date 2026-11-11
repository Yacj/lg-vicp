import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  batchThermalRowSettings,
  fetchThermalRows,
  fetchThermalSets,
} from '@/api/modules/thermal'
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

const modeItems = [
  { label: '不改计算方式', value: 'keep' },
  { label: '当量', value: 'EQUIVALENT' },
  { label: '分层', value: 'LAYERED' },
]
export default function ThermalRecordSettingsPage() {
  const queryClient = useQueryClient()
  const [setId, setSetId] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [mode, setMode] = useState('keep')
  const [priority, setPriority] = useState('')
  const [verified, setVerified] = useState<'keep' | 'yes' | 'no'>('keep')
  const sets = useQuery({ queryKey: ['thermal-sets'], queryFn: ({ signal }) => fetchThermalSets(signal) })
  const rows = useQuery({
    enabled: Boolean(setId),
    queryKey: ['thermal-rows', setId],
    queryFn: ({ signal }) => fetchThermalRows(setId, signal),
  })
  const save = useMutation({
    mutationFn: () => {
      const priorityText = priority.trim()
      const recommendPriority = priorityText === '' ? undefined : Number(priorityText)
      if (recommendPriority !== undefined && (!Number.isInteger(recommendPriority) || recommendPriority < 0)) {
        throw new Error('优先推荐填 0 或更大的整数，数字越大越优先')
      }
      return batchThermalRowSettings({
        ids: selected,
        ...(mode === 'keep' ? {} : { calculationMode: mode as 'EQUIVALENT' | 'LAYERED' }),
        ...(recommendPriority === undefined ? {} : { recommendPriority }),
        ...(verified === 'keep' ? {} : { pageLabelVerified: verified === 'yes' }),
      })
    },
    onSuccess: async (result) => {
      toast.success(`已更新 ${result.updated} 条。当量和分层必须各占一行，不能互相覆盖。`)
      setSelected([])
      await queryClient.invalidateQueries({ queryKey: ['thermal-rows', setId] })
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : '保存失败'),
  })

  return (
    <Page>
      <PageHeader title='知识库记录设置' description='在知识库热工记录上区分当量或分层，并填写优先推荐。从 0 起，数字越大越优先。当量和分层必须各占一行，不能互相覆盖。' />
      <PageCard>
        <div className='mb-4 flex flex-wrap items-end gap-3'>
          <Select items={(sets.data?.items ?? []).map((item) => ({ label: `${item.name} v${item.version}`, value: item.id }))} value={setId} onValueChange={(value) => { setSetId(value ?? ''); setSelected([]) }}>
            <SelectTrigger className='w-72'><SelectValue placeholder='选择参考集' /></SelectTrigger>
            <SelectContent>
              {(sets.data?.items ?? []).map((item) => <SelectItem key={item.id} value={item.id}>{item.name} · v{item.version}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select items={modeItems} value={mode} onValueChange={(value) => setMode(value ?? 'keep')}>
            <SelectTrigger className='w-40'><SelectValue /></SelectTrigger>
            <SelectContent>{modeItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
          </Select>
          <Input className='w-40' inputMode='numeric' value={priority} placeholder='优先推荐，空着不改' onChange={(event) => setPriority(event.target.value)} />
          <Select items={[{ label: '页次不改', value: 'keep' }, { label: '页次已核验', value: 'yes' }, { label: '页次未核验', value: 'no' }]} value={verified} onValueChange={(value) => setVerified((value as 'keep' | 'yes' | 'no') ?? 'keep')}>
            <SelectTrigger className='w-36'><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value='keep'>页次不改</SelectItem>
              <SelectItem value='yes'>页次已核验</SelectItem>
              <SelectItem value='no'>页次未核验</SelectItem>
            </SelectContent>
          </Select>
          <Button disabled={!selected.length || save.isPending} onClick={() => save.mutate()}>应用到已选</Button>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-10' />
              <TableHead>页次</TableHead>
              <TableHead>厚度</TableHead>
              <TableHead>K</TableHead>
              <TableHead>计算方式</TableHead>
              <TableHead>优先级</TableHead>
              <TableHead>页次核验</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rows.data?.items ?? []).map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <input type='checkbox' checked={selected.includes(row.id)} onChange={() => setSelected((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} />
                </TableCell>
                <TableCell>{row.sourcePageLabel || '未标页次'}</TableCell>
                <TableCell>{row.thicknessMm}</TableCell>
                <TableCell>{row.kValue}</TableCell>
                <TableCell>{row.calculationMode === 'EQUIVALENT' ? '当量' : row.calculationMode === 'LAYERED' ? '分层' : '未设置'}</TableCell>
                <TableCell>{row.recommendPriority ?? '—'}</TableCell>
                <TableCell>{row.pageLabelVerified ? '已核验' : '待核验'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </PageCard>
    </Page>
  )
}
