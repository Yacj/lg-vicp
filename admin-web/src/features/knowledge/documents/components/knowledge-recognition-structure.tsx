import { useState } from 'react'
import {
  pageRecognitionThermalFields,
  type PageRecognitionLayer,
  type PageRecognitionOption,
  type PageRecognitionSourceColumn,
  type PageRecognitionSystem,
  type PageRecognitionThermalField,
} from '@/types/knowledge'
import { CircleAlert, Plus, Trash2 } from 'lucide-react'
import {
  buildThermalRows,
  formatPlainNumber,
  formatThermalNumber,
  layerLabel,
  systemDiagramNotes,
  systemLabel,
  tableTextHeaders,
  thermalCellValue,
  thermalColumnHeader,
  thermalGroupHeader,
} from '@/lib/knowledge-thermal-table'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { Textarea } from '@/components/ui/textarea'

const FIELD_LABELS: Record<PageRecognitionThermalField, string> = {
  thicknessMm: '厚度',
  lambda: '导热系数',
  alpha: '修正系数',
  rValue: '材料层热阻',
  productThermalResistance: '产品热阻',
  totalThermalResistance: '整构造传热阻',
  kValue: '传热系数',
}

const SCOPE_LABELS: Record<PageRecognitionSourceColumn['scope'], string> = {
  LAYER: '材料层',
  PRODUCT: '完整产品',
  CONSTRUCTION: '整构造',
  UNKNOWN: '待核验',
}

const PART_LABELS: Record<string, string> = {
  EXTERNAL_WALL: '外墙',
  ROOF: '屋面',
  SLOPED: '坡屋面',
  FLAT: '平屋面',
  UPRIGHT: '正置',
  INVERTED: '倒置',
}

const SPEC_CLASS_LABELS: Record<string, string> = {
  I: 'I 型',
  II: 'II 型',
  III: 'III 型',
}

const EMPTY = 'NONE'

/** 构造属性：型号、部位、基层做法，与热工表分开呈现 */
function systemAttributes(system: PageRecognitionSystem): string[] {
  return [
    system.specClass
      ? `${SPEC_CLASS_LABELS[system.specClass] ?? system.specClass} VICP`
      : null,
    system.applicationPart ? PART_LABELS[system.applicationPart] : null,
    system.roofForm ? PART_LABELS[system.roofForm] : null,
    system.placement ? PART_LABELS[system.placement] : null,
    system.waterproofGrade ||
      (system.applicationPart === 'ROOF' ? '防水等级待核对' : null),
    system.baseMaterial
      ? `${system.baseMaterial}${
          system.baseThicknessMm != null
            ? ` ${system.baseThicknessMm}mm`
            : '（厚度待核）'
        }`
      : null,
  ].filter((item): item is string => Boolean(item))
}

function columnHeaderCell(
  header: { label: string; unit: string },
  className?: string,
  rowSpan?: number
) {
  return (
    <TableHead
      className={cn('h-auto px-2 py-1.5 align-bottom', className)}
      rowSpan={rowSpan}
    >
      {header.label}
      {header.unit ? (
        <span className='block text-[10px] font-normal text-muted-foreground'>
          {header.unit}
        </span>
      ) : null}
    </TableHead>
  )
}

export interface RecognitionStructureTableProps {
  systems: PageRecognitionSystem[]
  notes?: string[]
  className?: string
}

/**
 * 识别构造只读表：与 admin-web 的构造热工表一致——
 * 一个构造内逐档展开厚度行，编号 / 简图整列合并，材料名 / λ / α 按档合并。
 */
export function RecognitionStructureTable({
  systems,
  notes,
  className,
}: RecognitionStructureTableProps) {
  const rows = buildThermalRows(systems)
  const headers = tableTextHeaders(systems)
  const hasProductResistance = systems.some((system) =>
    (system.options ?? []).some(
      (option) => option.productThermalResistance != null
    )
  )
  const groupHeader = thermalGroupHeader(systems)
  const thicknessHeader = thermalColumnHeader(systems, 'thicknessMm')
  const lambdaHeader = thermalColumnHeader(systems, 'lambda')
  const alphaHeader = thermalColumnHeader(systems, 'alpha')
  const resistanceHeader = thermalColumnHeader(systems, 'rValue')
  const productHeader = thermalColumnHeader(systems, 'productThermalResistance')
  const totalHeader = thermalColumnHeader(systems, 'totalThermalResistance')
  const kHeader = thermalColumnHeader(systems, 'kValue')

  const incompleteHeaders = pageRecognitionThermalFields.some((field) =>
    systems.some(
      (system) =>
        (system.sourceColumns ?? []).filter(
          (column) => column.fieldKey === field
        ).length !== 1
    )
  )
  const hasWarnings = systems.some((system) =>
    (system.options ?? []).some(
      (option) =>
        option.thicknessMm == null ||
        option.productThermalResistance == null ||
        option.totalThermalResistance == null ||
        option.kValue == null
    )
  )
  const regionUnknown = systems.some((system) =>
    (system.layers ?? []).some(
      (layer) => !layer.sourceRegion || layer.sourceRegion === 'UNKNOWN'
    )
  )

  const totalColumns = 2 + 4 + (hasProductResistance ? 1 : 0) + 2

  if (systems.length === 0) {
    return (
      <p
        className={cn(
          'rounded-md border border-dashed border-split px-3 py-6 text-center text-xs text-muted-foreground',
          className
        )}
      >
        这一页没有识别出构造数据，可在下方表单补录，或切换「原文」核对文字。
      </p>
    )
  }

  return (
    <div className={cn('grid gap-3', className)}>
      {incompleteHeaders ? (
        <p className='text-xs leading-5 text-muted-foreground'>
          部分表头尚未与原页核对，当前按字段名称展示，请结合原始页面查看。
        </p>
      ) : null}
      {hasWarnings ? (
        <p className='text-xs leading-5 text-muted-foreground'>
          部分档位有缺项或待核对提示，请结合原页核对；表内保留原值和缺失标记。
        </p>
      ) : null}
      {regionUnknown ? (
        <p className='text-xs leading-5 text-muted-foreground'>
          部分材料行的来源区域尚未核对，请结合原图查看；需重新审核后才能调整材料行及热阻归属。
        </p>
      ) : null}

      <details className='text-xs text-muted-foreground'>
        <summary className='cursor-pointer'>
          查看构造属性（型号、基层及屋面做法）
        </summary>
        <div className='mt-1.5 grid gap-1'>
          {systems.map((system, index) => (
            <p className='leading-5' key={`attr-${index}`}>
              <strong className='text-foreground'>
                {systemLabel(system, index)}
              </strong>{' '}
              · {systemAttributes(system).join(' · ') || '暂无附加属性'}
              {systemDiagramNotes(system).length > 0
                ? ` · 简图标注：${systemDiagramNotes(system).join('；')}`
                : ''}
            </p>
          ))}
        </div>
      </details>

      <div className='overflow-x-auto rounded-md border border-split'>
        <Table className='min-w-[64rem] text-xs tabular-nums'>
          <TableHeader>
            <TableRow className='hover:bg-transparent'>
              <TableHead
                className='w-28 border-e border-split text-center'
                rowSpan={2}
              >
                {headers.identifier}
              </TableHead>
              <TableHead
                className='min-w-40 border-e border-split whitespace-normal'
                rowSpan={2}
              >
                {headers.layers}
              </TableHead>
              {columnHeaderCell(
                thicknessHeader,
                'w-20 border-e border-split text-end',
                2
              )}
              {columnHeaderCell(
                lambdaHeader,
                'w-24 border-e border-split text-end',
                2
              )}
              {columnHeaderCell(
                alphaHeader,
                'w-20 border-e border-split text-end',
                2
              )}
              {columnHeaderCell(
                resistanceHeader,
                'w-24 border-e border-split text-end',
                2
              )}
              {hasProductResistance
                ? columnHeaderCell(
                    productHeader,
                    'w-24 border-e border-split text-end',
                    2
                  )
                : null}
              <TableHead
                className='border-e border-split text-center'
                colSpan={2}
              >
                {groupHeader || '外墙主断面'}
              </TableHead>
            </TableRow>
            <TableRow className='hover:bg-transparent'>
              {columnHeaderCell(
                totalHeader,
                'w-24 border-e border-split text-end'
              )}
              {columnHeaderCell(kHeader, 'w-20 text-end')}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  className='text-center text-muted-foreground'
                  colSpan={totalColumns}
                >
                  暂无材料行
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, index) => {
                const isSystemStart = index === row.systemStart
                const isSystemEnd =
                  row.systemStart + row.systemLength - 1 === index
                return (
                  <TableRow
                    className={cn(
                      'align-middle',
                      isSystemEnd && 'border-b-2 border-b-split'
                    )}
                    key={row.key}
                  >
                    {isSystemStart ? (
                      <TableCell
                        className='border-e border-split text-center font-semibold'
                        rowSpan={row.systemLength}
                      >
                        {systemLabel(
                          systems[row.systemIndex] ?? {},
                          row.systemIndex
                        )}
                      </TableCell>
                    ) : null}
                    {row.kind === 'layer' ? (
                      <TableCell className='border-e border-split whitespace-normal'>
                        {row.layer?.sourceGroupLabel ? (
                          <span className='block text-[10px] text-muted-foreground'>
                            {row.layer.sourceGroupLabel}
                          </span>
                        ) : null}
                        {layerLabel(row)}
                      </TableCell>
                    ) : index === row.groupStart ? (
                      <TableCell
                        className='border-e border-split whitespace-normal'
                        rowSpan={row.groupLength}
                      >
                        {layerLabel(row)}
                      </TableCell>
                    ) : null}
                    <TableCell className='border-e border-split text-end'>
                      {formatPlainNumber(thermalCellValue(row, 'thicknessMm'))}
                    </TableCell>
                    {row.kind === 'option' ? (
                      index === row.groupStart ? (
                        <TableCell
                          className='border-e border-split text-end'
                          rowSpan={row.groupLength}
                        >
                          {formatThermalNumber(row.layer?.lambda)}
                        </TableCell>
                      ) : null
                    ) : (
                      <TableCell className='border-e border-split text-end'>
                        {formatThermalNumber(row.layer?.lambda)}
                      </TableCell>
                    )}
                    {row.kind === 'option' ? (
                      index === row.groupStart ? (
                        <TableCell
                          className='border-e border-split text-end'
                          rowSpan={row.groupLength}
                        >
                          {formatThermalNumber(row.layer?.alpha, 2)}
                        </TableCell>
                      ) : null
                    ) : (
                      <TableCell className='border-e border-split text-end'>
                        {formatThermalNumber(row.layer?.alpha, 2)}
                      </TableCell>
                    )}
                    <TableCell className='border-e border-split text-end'>
                      {formatThermalNumber(thermalCellValue(row, 'rValue'))}
                    </TableCell>
                    {hasProductResistance ? (
                      <TableCell className='border-e border-split text-end'>
                        {row.kind === 'option'
                          ? formatThermalNumber(
                              row.option?.productThermalResistance
                            )
                          : '—'}
                      </TableCell>
                    ) : null}
                    <TableCell className='border-e border-split text-end'>
                      {row.kind === 'option'
                        ? formatThermalNumber(
                            row.option?.totalThermalResistance
                          )
                        : ''}
                    </TableCell>
                    <TableCell className='text-end'>
                      {row.kind === 'option'
                        ? formatThermalNumber(row.option?.kValue)
                        : ''}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      {notes?.length ? (
        <div className='rounded-md border border-split px-3 py-2'>
          <p className='text-xs font-medium text-muted-foreground'>页面备注</p>
          <ul className='mt-1 grid gap-1 text-xs'>
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** 数字输入：允许「1.」这类中间态，外部值变化时才回写 */
function NumberField({
  value,
  onCommit,
  className,
  placeholder,
  disabled,
  ariaLabel,
}: {
  value: number | null | undefined
  onCommit: (value: number | null) => void
  className?: string
  placeholder?: string
  disabled?: boolean
  ariaLabel: string
}) {
  const [text, setText] = useState(value == null ? '' : String(value))
  const [syncedValue, setSyncedValue] = useState(value)

  // 外部值变化时对齐输入框；正在输入的中间态（如「1.」）保持不变
  if (value !== syncedValue) {
    setSyncedValue(value)
    const parsed = text.trim() === '' ? null : Number(text)
    if (parsed !== (value ?? null)) {
      setText(value == null ? '' : String(value))
    }
  }

  return (
    <Input
      aria-label={ariaLabel}
      className={cn('h-7 px-1.5 text-end text-xs tabular-nums', className)}
      disabled={disabled}
      inputMode='decimal'
      placeholder={placeholder}
      value={text}
      onChange={(event) => {
        const next = event.target.value
        setText(next)
        if (next.trim() === '') {
          onCommit(null)
          return
        }
        const parsed = Number(next)
        if (Number.isFinite(parsed)) {
          onCommit(parsed)
        }
      }}
    />
  )
}

function TextField({
  value,
  onCommit,
  className,
  placeholder,
  disabled,
  ariaLabel,
}: {
  value: string | null | undefined
  onCommit: (value: string | null) => void
  className?: string
  placeholder?: string
  disabled?: boolean
  ariaLabel: string
}) {
  return (
    <Input
      aria-label={ariaLabel}
      className={cn('h-7 px-1.5 text-xs', className)}
      disabled={disabled}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(event) => onCommit(event.target.value || null)}
    />
  )
}

function EnumSelect({
  value,
  options,
  onCommit,
  disabled,
  ariaLabel,
  className,
}: {
  value: string | null | undefined
  options: { label: string; value: string }[]
  onCommit: (value: string | null) => void
  disabled?: boolean
  ariaLabel: string
  className?: string
}) {
  const items = [{ label: '未核对', value: EMPTY }, ...options]
  return (
    <Select
      disabled={disabled}
      items={items}
      value={value ?? EMPTY}
      onValueChange={(next) => onCommit(next === EMPTY ? null : next)}
    >
      <SelectTrigger aria-label={ariaLabel} className={cn('h-7', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export interface RecognitionStructureEditorProps {
  systems: PageRecognitionSystem[]
  onChange: (systems: PageRecognitionSystem[]) => void
  disabled?: boolean
  className?: string
}

/**
 * 识别构造表单：构造块 / 材料行 / 厚度档位 / 原表栏目逐项修正。
 * 只改草稿；保存时由后端按 v2 证据规则校验，缺原文证据的数值会被留空。
 */
/**
 * 单个厚度档位的编辑卡片。
 * 层下折叠区与底部统一区共用同一套控件：同一份数据、同样的字段，避免两处口径不一致。
 */
function OptionCard({
  option,
  optionIndex,
  disabled,
  labelPrefix = '',
  showEvidence = true,
  productResistanceHint = null,
  onChange,
  onDelete,
}: {
  option: PageRecognitionOption
  optionIndex: number
  disabled?: boolean
  labelPrefix?: string
  /** 原表行标签与逐字段原文数字：只在底部补录区显示，层下折叠区只留四个数值 */
  showEvidence?: boolean
  /** 该档的层热阻；产品热阻为空时标在字段名后面，提示值在层热阻里 */
  productResistanceHint?: number | null
  onChange: (patch: Partial<PageRecognitionOption>) => void
  onDelete: () => void
}) {
  return (
    <div className='grid gap-1.5 rounded-sm border border-split p-2'>
      <div className='flex items-center justify-between gap-1'>
        <span className='text-xs text-muted-foreground'>
          第 {optionIndex + 1} 档
        </span>
        <Button
          aria-label={`${labelPrefix}删除第 ${optionIndex + 1} 档`}
          disabled={disabled}
          size='icon'
          variant='ghost'
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      </div>
      <div className='grid grid-cols-2 gap-1.5'>
        {(
          [
            ['thicknessMm', '厚度 mm'],
            ['productThermalResistance', '产品热阻'],
            ['totalThermalResistance', '整构造传热阻'],
            ['kValue', '传热系数 K'],
          ] as const
        ).map(([field, label]) => (
          <div className='grid min-w-0 gap-1' key={field}>
            <Label className='text-[10px] text-muted-foreground'>
              {label}
              {field === 'productThermalResistance' &&
              option[field] == null &&
              productResistanceHint != null
                ? `（层热阻 ${productResistanceHint}）`
                : ''}
            </Label>
            <NumberField
              ariaLabel={`${labelPrefix}第 ${optionIndex + 1} 档${label}`}
              disabled={disabled}
              value={option[field]}
              onCommit={(value) =>
                onChange({ [field]: value } as Partial<PageRecognitionOption>)
              }
            />
          </div>
        ))}
      </div>
      {showEvidence ? (
        <div className='grid grid-cols-2 gap-1.5 border-t border-dashed border-split pt-1.5'>
        <div className='grid min-w-0 gap-1'>
          <Label className='text-[10px] text-muted-foreground'>
            原表行标签
          </Label>
          <TextField
            ariaLabel={`${labelPrefix}第 ${optionIndex + 1} 档原表行标签`}
            disabled={disabled}
            placeholder='原表行标签'
            value={option.sourceRowLabel}
            onCommit={(value) => onChange({ sourceRowLabel: value })}
          />
        </div>
        {(
          [
            'thicknessMm',
            'productThermalResistance',
            'totalThermalResistance',
            'kValue',
          ] as const
        ).map((field) => (
          <div className='grid min-w-0 gap-1' key={field}>
            <Label className='text-[10px] text-muted-foreground'>
              {FIELD_LABELS[field]}原文
            </Label>
            <TextField
              ariaLabel={`${labelPrefix}${FIELD_LABELS[field]}原文数字`}
              disabled={disabled}
              placeholder='原图无则留空'
              value={option.fieldEvidence?.[field] ?? ''}
              onCommit={(value) =>
                onChange({
                  fieldEvidence: { ...option.fieldEvidence, [field]: value },
                })
              }
            />
          </div>
        ))}
        </div>
      ) : null}
    </div>
  )
}

export function RecognitionStructureEditor({
  systems,
  onChange,
  disabled,
  className,
}: RecognitionStructureEditorProps) {
  const updateSystem = (
    index: number,
    patch: Partial<PageRecognitionSystem>
  ) => {
    onChange(
      systems.map((system, itemIndex) =>
        itemIndex === index ? { ...system, ...patch } : system
      )
    )
  }

  const updateLayers = (index: number, layers: PageRecognitionLayer[]) =>
    updateSystem(index, { layers })

  const updateOptions = (index: number, options: PageRecognitionOption[]) =>
    updateSystem(index, { options })

  return (
    <div className={cn('grid gap-3', className)}>
      {systems.map((system, index) => {
        const layers = system.layers ?? []
        const options = system.options ?? []
        /**
         * 档位归属哪一层：
         * 1) 识别结果给了 layerValues.layerIndex，就用它；
         * 2) 否则当这组构造「恰好只有一个层没填厚度」时，认定它就是随档位变厚的那层
         *    —— 图集里保温板层不写死厚度，这种情况无歧义；
         * 3) 有多个空厚度层时不猜，档位留在下面补录区等人指定。
         *
         * 线上 data 里带 layerValues 的档位只有 4%，缺这层推断的话「表单放层下」基本用不上。
         */
        const blankThicknessLayers = layers
          .map((layer, layerIndex) => ({ layer, layerIndex }))
          .filter(({ layer }) => layer.thicknessMm == null)
        const implicitLayerIndex =
          blankThicknessLayers.length === 1
            ? blankThicknessLayers[0]!.layerIndex
            : null
        const layerIndexOf = (option: PageRecognitionOption) => {
          const explicit = (option.layerValues ?? []).find(
            (value) =>
              value.layerIndex >= 0 && value.layerIndex < layers.length
          )
          return explicit ? explicit.layerIndex : implicitLayerIndex
        }
        /**
         * 已挂到某个材料层的档位，在那一层下面编辑；这里只留「没有归属」或「层序号已失效」的，
         * 避免同一个厚度档在两处各出现一份输入框。
         */
        const unassignedOptions = options
          .map((option, optionIndex) => ({ option, optionIndex }))
          .filter(({ option }) => layerIndexOf(option) == null)
        return (
          <section
            className='rounded-md border border-split'
            key={`system-${index}`}
          >
            <header className='flex flex-wrap items-center gap-2 border-b border-split bg-muted/40 px-3 py-2'>
              <strong className='text-sm'>{systemLabel(system, index)}</strong>
              <span className='text-xs text-muted-foreground'>
                第 {index + 1} / {systems.length} 组
              </span>
              <Button
                className='ms-auto'
                disabled={disabled}
                size='sm'
                variant='outline'
                onClick={() =>
                  updateOptions(index, [
                    ...options,
                    { fieldEvidence: {}, layerValues: [] },
                  ])
                }
              >
                <Plus />
                新增档位
              </Button>
              <Button
                disabled={disabled}
                size='sm'
                variant='ghost'
                onClick={() =>
                  onChange(
                    systems.filter((_, itemIndex) => itemIndex !== index)
                  )
                }
              >
                <Trash2 />
                删除构造
              </Button>
            </header>

            <div className='grid gap-3 px-3 py-3'>
              <div className='grid gap-2'>
                <div className='grid gap-1'>
                  <Label className='text-xs'>体系</Label>
                  <TextField
                    ariaLabel='体系'
                    disabled={disabled}
                    placeholder='原图标明的体系名称'
                    value={system.systemName}
                    onCommit={(value) =>
                      updateSystem(index, { systemName: value })
                    }
                  />
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>规格类型</Label>
                  <EnumSelect
                    ariaLabel='规格类型'
                    disabled={disabled}
                    options={[
                      { label: 'I 型', value: 'I' },
                      { label: 'II 型', value: 'II' },
                      { label: 'III 型', value: 'III' },
                    ]}
                    value={system.specClass}
                    onCommit={(value) =>
                      updateSystem(index, {
                        specClass: (value as 'I' | 'II' | 'III' | null) ?? null,
                      })
                    }
                  />
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>构造编号</Label>
                  <TextField
                    ariaLabel='构造编号'
                    disabled={disabled}
                    placeholder='原图未印编号可留空'
                    value={system.constructionCode}
                    onCommit={(value) =>
                      updateSystem(index, { constructionCode: value })
                    }
                  />
                </div>
                <div className='grid grid-cols-2 gap-2'>
                  <div className='grid gap-1'>
                    <Label className='text-xs'>部位</Label>
                    <EnumSelect
                      ariaLabel='部位'
                      disabled={disabled}
                      options={[
                        { label: '外墙', value: 'EXTERNAL_WALL' },
                        { label: '屋面', value: 'ROOF' },
                      ]}
                      value={system.applicationPart}
                      onCommit={(value) =>
                        updateSystem(index, {
                          applicationPart:
                            (value as 'EXTERNAL_WALL' | 'ROOF' | null) ?? null,
                        })
                      }
                    />
                  </div>
                  <div className='grid gap-1'>
                    <Label className='text-xs'>屋面形式</Label>
                    <EnumSelect
                      ariaLabel='屋面形式'
                      disabled={disabled}
                      options={[
                        { label: '坡屋面', value: 'SLOPED' },
                        { label: '平屋面', value: 'FLAT' },
                      ]}
                      value={system.roofForm}
                      onCommit={(value) =>
                        updateSystem(index, {
                          roofForm: (value as 'SLOPED' | 'FLAT' | null) ?? null,
                        })
                      }
                    />
                  </div>
                </div>
                <div className='grid grid-cols-2 gap-2'>
                  <div className='grid gap-1'>
                    <Label className='text-xs'>构造位置</Label>
                    <EnumSelect
                      ariaLabel='构造位置'
                      disabled={disabled}
                      options={[
                        { label: '正置', value: 'UPRIGHT' },
                        { label: '倒置', value: 'INVERTED' },
                      ]}
                      value={system.placement}
                      onCommit={(value) =>
                        updateSystem(index, {
                          placement:
                            (value as 'UPRIGHT' | 'INVERTED' | null) ?? null,
                        })
                      }
                    />
                  </div>
                  <div className='grid gap-1'>
                    <Label className='text-xs'>基层厚度 mm</Label>
                    <NumberField
                      ariaLabel='基层厚度'
                      disabled={disabled}
                      value={system.baseThicknessMm}
                      onCommit={(value) =>
                        updateSystem(index, { baseThicknessMm: value })
                      }
                    />
                  </div>
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>防水等级原文</Label>
                  <TextField
                    ariaLabel='防水等级原文'
                    disabled={disabled}
                    placeholder='等级字形不清时留空，不从型号推'
                    value={system.waterproofGrade}
                    onCommit={(value) =>
                      updateSystem(index, { waterproofGrade: value })
                    }
                  />
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>基层材料</Label>
                  <TextField
                    ariaLabel='基层材料'
                    disabled={disabled}
                    value={system.baseMaterial}
                    onCommit={(value) =>
                      updateSystem(index, { baseMaterial: value })
                    }
                  />
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>原始构造标签</Label>
                  <TextField
                    ariaLabel='原始构造标签'
                    disabled={disabled}
                    placeholder='逐字保留原图分组标签'
                    value={system.rawConstructionLabel}
                    onCommit={(value) =>
                      updateSystem(index, { rawConstructionLabel: value })
                    }
                  />
                </div>
                <div className='grid gap-1'>
                  <Label className='text-xs'>构造编号原文证据</Label>
                  <TextField
                    ariaLabel='构造编号原文证据'
                    disabled={disabled}
                    placeholder='抄编号栏，不填材料层号'
                    value={system.constructionCodeEvidence}
                    onCommit={(value) =>
                      updateSystem(index, { constructionCodeEvidence: value })
                    }
                  />
                </div>
              </div>

              <div className='grid gap-2'>
                <div className='flex items-center justify-between gap-2'>
                  <p className='text-xs font-medium'>
                    材料行
                    <span className='ms-1 font-normal text-muted-foreground'>
                      {layers.length} 层
                    </span>
                  </p>
                  <Button
                    disabled={disabled}
                    size='sm'
                    variant='outline'
                    onClick={() =>
                      updateLayers(index, [
                        ...layers,
                        {
                          name: '',
                          order: layers.length + 1,
                          sourceRegion: 'THERMAL_TABLE',
                        },
                      ])
                    }
                  >
                    <Plus />
                    新增一层
                  </Button>
                </div>

                {layers.length === 0 ? (
                  <p className='rounded-sm border border-dashed border-split px-3 py-3 text-center text-xs text-muted-foreground'>
                    还没有材料行
                  </p>
                ) : (
                  <div className='grid gap-2'>
                    {layers.map((layer, layerIndex) => (
                      <div
                        className='grid gap-1.5 rounded-sm border border-split p-2'
                        key={`layer-${layerIndex}`}
                      >
                        <div className='flex items-center gap-1'>
                          <span className='w-4 shrink-0 text-center text-xs text-muted-foreground tabular-nums'>
                            {layer.order ?? layerIndex + 1}
                          </span>
                          <TextField
                            ariaLabel={`第 ${layerIndex + 1} 层材料`}
                            className='flex-1'
                            disabled={disabled}
                            placeholder='单个材料名，按原表录入'
                            value={layer.name}
                            onCommit={(value) =>
                              updateLayers(
                                index,
                                layers.map((item, itemIndex) =>
                                  itemIndex === layerIndex
                                    ? { ...item, name: value ?? '' }
                                    : item
                                )
                              )
                            }
                          />
                          <Button
                            aria-label={`删除第 ${layerIndex + 1} 层`}
                            disabled={disabled}
                            size='icon'
                            variant='ghost'
                            onClick={() =>
                              updateLayers(
                                index,
                                layers.filter(
                                  (_, itemIndex) => itemIndex !== layerIndex
                                )
                              )
                            }
                          >
                            <Trash2 />
                          </Button>
                        </div>
                        <div className='grid grid-cols-4 gap-1.5'>
                          {(
                            [
                              ['thicknessMm', '厚度 mm'],
                              ['lambda', 'λ'],
                              ['alpha', 'α'],
                              ['rValue', '层热阻'],
                            ] as const
                          ).map(([field, label]) => (
                            <div className='grid min-w-0 gap-1' key={field}>
                              <Label className='text-[10px] text-muted-foreground'>
                                {label}
                              </Label>
                              <NumberField
                                ariaLabel={`第 ${layerIndex + 1} 层${label}`}
                                disabled={disabled}
                                value={layer[field]}
                                onCommit={(value) =>
                                  updateLayers(
                                    index,
                                    layers.map((item, itemIndex) =>
                                      itemIndex === layerIndex
                                        ? { ...item, [field]: value }
                                        : item
                                    )
                                  )
                                }
                              />
                            </div>
                          ))}
                        </div>
                        {(() => {
                          // 这一层随档位变厚（如 I型VICP复合保温板 15–50mm）：把它的档位表单直接折叠在下面
                          const related = options
                            .map((option, optionIndex) => ({
                              option,
                              optionIndex,
                            }))
                            .filter(
                              ({ option }) =>
                                layerIndexOf(option) === layerIndex
                            )
                          if (!related.length) return null
                          const thicknesses = [
                            ...new Set(
                              related
                                .map(({ option }) => option.thicknessMm)
                                .filter(
                                  (value): value is number => value != null
                                )
                            ),
                          ].sort((left, right) => left - right)
                          return (
                            <details className='rounded-sm border border-dashed border-split px-2 py-1.5'>
                              <summary className='cursor-pointer text-xs text-muted-foreground'>
                                这层的厚度档位（{related.length} 档
                                {thicknesses.length
                                  ? `：${thicknesses
                                      .map((value) => `${value}mm`)
                                      .join(' / ')}`
                                  : ''}
                                ）
                              </summary>
                              <div className='mt-1.5 grid gap-1.5'>
                                {/* 该层只有这块板本身时，层热阻就是产品热阻：一键补空缺，不覆盖已填的值 */}
                                {related.some(
                                  ({ option }) =>
                                    option.productThermalResistance == null &&
                                    (option.layerValues ?? []).some(
                                      (value) =>
                                        value.layerIndex === layerIndex &&
                                        value.rValue != null
                                    )
                                ) ? (
                                  <Button
                                    disabled={disabled}
                                    size='sm'
                                    variant='outline'
                                    onClick={() => {
                                      updateOptions(
                                        index,
                                        options.map((option) => {
                                          if (
                                            layerIndexOf(option) !==
                                              layerIndex ||
                                            option.productThermalResistance !=
                                              null
                                          )
                                            return option
                                          const own = (
                                            option.layerValues ?? []
                                          ).find(
                                            (value) =>
                                              value.layerIndex === layerIndex
                                          )
                                          if (own?.rValue == null) return option
                                          return {
                                            ...option,
                                            productThermalResistance: own.rValue,
                                          }
                                        })
                                      )
                                    }}
                                  >
                                    用该层热阻填产品热阻
                                  </Button>
                                ) : null}
                                {related.map(({ option, optionIndex }) => (
                                  <OptionCard
                                    disabled={disabled}
                                    key={`layer-option-${optionIndex}`}
                                    labelPrefix='层内'
                                    showEvidence={false}
                                    onChange={(patch) =>
                                      updateOptions(
                                        index,
                                        options.map((item, itemIndex) =>
                                          itemIndex === optionIndex
                                            ? { ...item, ...patch }
                                            : item
                                        )
                                      )
                                    }
                                    onDelete={() =>
                                      updateOptions(
                                        index,
                                        options.filter(
                                          (_, itemIndex) =>
                                            itemIndex !== optionIndex
                                        )
                                      )
                                    }
                                    option={option}
                                    optionIndex={optionIndex}
                                    productResistanceHint={
                                      (option.layerValues ?? []).find(
                                        (value) =>
                                          value.layerIndex === layerIndex
                                      )?.rValue ?? null
                                    }
                                  />
                                ))}
                              </div>
                            </details>
                          )
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {unassignedOptions.length > 0 ? (
                <div className='grid gap-2'>
                  <p className='text-xs text-muted-foreground'>
                    这几个档位还没挂到材料层（{unassignedOptions.length} 档）
                  </p>
                  {unassignedOptions.map(({ option, optionIndex }) => (
                    <OptionCard
                      disabled={disabled}
                      key={`option-edit-${optionIndex}`}
                      onChange={(patch) =>
                        updateOptions(
                          index,
                          options.map((item, itemIndex) =>
                            itemIndex === optionIndex
                              ? { ...item, ...patch }
                              : item
                          )
                        )
                      }
                      onDelete={() =>
                        updateOptions(
                          index,
                          options.filter(
                            (_, itemIndex) => itemIndex !== optionIndex
                          )
                        )
                      }
                      option={option}
                      optionIndex={optionIndex}
                    />
                  ))}
                </div>
              ) : null}

              <details className='rounded-sm border border-split px-3 py-2'>
                <summary className='cursor-pointer text-xs text-muted-foreground'>
                  原表栏目与构造简图说明
                  {system.sourceColumns?.length
                    ? `（${system.sourceColumns.length} 栏）`
                    : ''}
                </summary>
                <div className='mt-2 grid gap-2'>
                  {(system.sourceColumns ?? []).map((column, columnIndex) => (
                    <div
                      className='grid gap-1.5 rounded-sm border border-split p-2'
                      key={`column-${columnIndex}`}
                    >
                      <div className='flex items-center gap-1'>
                        <div className='grid flex-1 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            工程字段
                          </Label>
                          <EnumSelect
                            ariaLabel='工程字段'
                            disabled={disabled}
                            options={pageRecognitionThermalFields.map(
                              (field) => ({
                                label: FIELD_LABELS[field],
                                value: field,
                              })
                            )}
                            value={column.fieldKey}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? {
                                          ...item,
                                          fieldKey:
                                            (value as PageRecognitionThermalField) ??
                                            item.fieldKey,
                                        }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                        <div className='grid flex-1 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            指标对象
                          </Label>
                          <EnumSelect
                            ariaLabel='指标对象'
                            disabled={disabled}
                            options={Object.entries(SCOPE_LABELS).map(
                              ([value, label]) => ({ label, value })
                            )}
                            value={column.scope}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? {
                                          ...item,
                                          scope:
                                            (value as PageRecognitionSourceColumn['scope']) ??
                                            item.scope,
                                        }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                        <Button
                          aria-label='删除栏目'
                          className='mt-4'
                          disabled={disabled}
                          size='icon'
                          variant='ghost'
                          onClick={() =>
                            updateSystem(index, {
                              sourceColumns: (
                                system.sourceColumns ?? []
                              ).filter(
                                (_, itemIndex) => itemIndex !== columnIndex
                              ),
                            })
                          }
                        >
                          <Trash2 />
                        </Button>
                      </div>
                      <div className='grid grid-cols-2 gap-1.5'>
                        <div className='grid min-w-0 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            原列名称
                          </Label>
                          <TextField
                            ariaLabel='原列名称'
                            disabled={disabled}
                            value={column.label}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? { ...item, label: value ?? '' }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                        <div className='grid min-w-0 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            原表组名
                          </Label>
                          <TextField
                            ariaLabel='原表组名'
                            disabled={disabled}
                            value={column.groupLabel}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? { ...item, groupLabel: value }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                        <div className='grid min-w-0 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            原符号
                          </Label>
                          <TextField
                            ariaLabel='原符号'
                            disabled={disabled}
                            placeholder='如 R、K'
                            value={column.symbol}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? { ...item, symbol: value }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                        <div className='grid min-w-0 gap-1'>
                          <Label className='text-[10px] text-muted-foreground'>
                            原单位
                          </Label>
                          <TextField
                            ariaLabel='原单位'
                            disabled={disabled}
                            value={column.unit}
                            onCommit={(value) =>
                              updateSystem(index, {
                                sourceColumns: (system.sourceColumns ?? []).map(
                                  (item, itemIndex) =>
                                    itemIndex === columnIndex
                                      ? { ...item, unit: value }
                                      : item
                                ),
                              })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className='flex flex-wrap items-center gap-2'>
                    <Button
                      disabled={disabled}
                      size='sm'
                      variant='outline'
                      onClick={() =>
                        updateSystem(index, {
                          sourceColumns: [
                            ...(system.sourceColumns ?? []),
                            {
                              fieldKey: 'thicknessMm',
                              label: '',
                              scope: 'UNKNOWN',
                            },
                          ],
                        })
                      }
                    >
                      <Plus />
                      新增来源栏目
                    </Button>
                    <span className='text-[11px] text-muted-foreground'>
                      原表没有的栏目不要补，符号与单位分开抄。
                    </span>
                  </div>
                  <div className='grid gap-1'>
                    <Label className='text-[10px] text-muted-foreground'>
                      构造简图文字说明（每行一条，与热工表材料行分开）
                    </Label>
                    <Textarea
                      className='min-h-16 text-xs'
                      disabled={disabled}
                      placeholder='逐条抄录简图旁的做法说明'
                      value={(system.diagramNotes ?? []).join('\n')}
                      onChange={(event) =>
                        updateSystem(index, {
                          diagramNotes: event.target.value
                            .split('\n')
                            .filter((line) => line.trim()),
                        })
                      }
                    />
                  </div>
                </div>
              </details>
            </div>
          </section>
        )
      })}

      <div className='flex flex-wrap items-center gap-2'>
        <Button
          disabled={disabled}
          size='sm'
          variant='outline'
          onClick={() =>
            onChange([...systems, { systemName: '', layers: [], options: [] }])
          }
        >
          <Plus />
          新增构造块
        </Button>
        {systems.length === 0 ? (
          <span className='inline-flex items-center gap-1 text-xs text-muted-foreground'>
            <CircleAlert className='size-3.5' />
            这一页没有识别出构造，可手工补录后再保存草稿
          </span>
        ) : null}
      </div>
    </div>
  )
}
