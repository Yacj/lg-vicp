import type {
  ThermalCalcExecution,
} from '@/types/thermal'
import {
  formatThermalNumber,
  thermalCalcComplianceLabel,
  thermalCalcEvidence,
  thermalCalcEvidenceLabel,
  thermalCalcEvidenceRefText,
  thermalCalcLayerRows,
  thermalCalcProductResistanceHint,
  thermalCalcProductResistanceLabel,
  thermalCalcReferenceCandidates,
  thermalCalcReferenceDisplayName,
  thermalCalcReferenceVerification,
  thermalCalcResultSummary,
  thermalCalcSourceLabel,
  thermalCalcStepLines,
  thermalCalcThicknessLabel,
  thermalCalcVerificationConsistent,
} from '@/lib/thermal-calc'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { PageCard } from '@/components/layout/page'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

function Stat({
  label,
  value,
  unit,
  hint,
  tone,
}: {
  label: string
  value: string
  unit?: string
  hint?: string | null
  tone?: 'default' | 'success' | 'destructive'
}) {
  return (
    <div className='grid gap-1 border-t border-split px-4 py-3'>
      <dt className='text-xs leading-5 text-muted-foreground'>{label}</dt>
      <dd
        className={cn(
          'text-base leading-6 font-semibold tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'destructive' && 'text-destructive',
          (!tone || tone === 'default') && 'text-foreground'
        )}
      >
        {value}
        {unit ? (
          <span className='ms-1 text-xs font-normal text-muted-foreground'>
            {unit}
          </span>
        ) : null}
      </dd>
      {hint ? (
        <p className='text-xs leading-5 text-fg-tertiary'>{hint}</p>
      ) : null}
    </div>
  )
}

export interface CalcResultPanelProps {
  execution: ThermalCalcExecution
  /** 参数已改动但未重新计算 */
  stale?: boolean
  schemeNames: ReadonlyMap<string, string>
}

export function CalcResultPanel({
  execution,
  stale = false,
  schemeNames,
}: CalcResultPanelProps) {
  const record = execution.record
  if (!execution.valid || !record) {
    return (
      <Alert variant='destructive'>
        <AlertTitle>计算未通过</AlertTitle>
        <AlertDescription>
          {execution.errors.map((item) => item.message).join('；') ||
            '计算未通过，请检查参数与已发布数据'}
        </AlertDescription>
      </Alert>
    )
  }

  const summary = thermalCalcResultSummary(record)
  const evidence = thermalCalcEvidence(record)
  const layers = thermalCalcLayerRows(record)
  const candidates = thermalCalcReferenceCandidates(record)
  const steps = thermalCalcStepLines(record)
  const verification = thermalCalcReferenceVerification(record)
  const consistent = verification
    ? thermalCalcVerificationConsistent(verification)
    : null
  const evidenceLabel = thermalCalcEvidenceLabel(evidence)

  const layerThicknessTotal = layers.some((row) => row.thicknessMm == null)
    ? null
    : Math.round(
        layers.reduce((sum, row) => sum + (row.thicknessMm ?? 0), 0) * 100
      ) / 100
  const layerRTotal = layers.some((row) => row.rValue == null)
    ? null
    : layers.reduce((sum, row) => sum + (row.rValue ?? 0), 0)
  /** 查表快照没有逐层 λ/R，此时层表只剩厚度，与上方构造层预览重复，不渲染 */
  const hasLayerCalculation = layers.some(
    (row) => row.lambda != null || row.rValue != null
  )
  const signed = (value: number | null) =>
    value == null
      ? '—'
      : `${value > 0 ? '+' : ''}${formatThermalNumber(value)}`

  const complianceTone =
    summary.compliant === true
      ? 'success'
      : summary.compliant === false
        ? 'destructive'
        : 'default'

  return (
    <div className='grid gap-4'>
      {stale && (
        <Alert variant='warning'>
          <AlertDescription>
            参数已修改，当前展示的是上一次计算结果，请重新计算。
          </AlertDescription>
        </Alert>
      )}

      {execution.notes.length > 0 && (
        <Alert variant='info'>
          <AlertDescription>{execution.notes.join('；')}</AlertDescription>
        </Alert>
      )}

      <PageCard className='overflow-hidden p-0'>
        <header className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-3'>
          <div className='min-w-0'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              计算结果
            </h2>
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              来源：{thermalCalcSourceLabel(record.mode)}
              {evidenceLabel ? ` · 依据 ${evidenceLabel}` : ''}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant={summary.compliant === false ? 'warning' : 'secondary'}>
              {thermalCalcComplianceLabel(summary.compliant)}
            </Badge>
            {record.mode === 'REFERENCE_TABLE' && (
              <Badge variant='info'>命中 {summary.candidateCount} 行</Badge>
            )}
          </div>
        </header>

        <dl className='grid sm:grid-cols-2 lg:grid-cols-3'>
          <Stat
            hint={thermalCalcProductResistanceHint(summary)}
            label={thermalCalcProductResistanceLabel(summary)}
            unit='m²·K/W'
            value={formatThermalNumber(summary.productResistance)}
          />
          <Stat
            hint={
              summary.layersResistanceSum != null
                ? '各层热阻之和 ΣR（不含内外表面换热阻）'
                : null
            }
            label='总热阻 R₀'
            unit='m²·K/W'
            value={formatThermalNumber(summary.totalResistance)}
          />
          <Stat
            hint={summary.limitKValue != null ? '按标准限值判定' : '缺少地区限值，未判定'}
            label='传热系数 K'
            tone={complianceTone}
            unit='W/(m²·K)'
            value={formatThermalNumber(summary.kValue)}
          />
          <Stat
            label='限值 K'
            unit='W/(m²·K)'
            value={formatThermalNumber(summary.limitKValue)}
          />
          <Stat
            hint={
              summary.productLayerCount > 1
                ? `产品层由 ${summary.productLayerCount} 个子层组成`
                : null
            }
            label={thermalCalcThicknessLabel(summary)}
            unit='mm'
            value={formatThermalNumber(summary.thicknessMm)}
          />
          <Stat
            hint='构造层厚度合计'
            label='构造层总厚'
            unit='mm'
            value={formatThermalNumber(summary.totalThicknessMm)}
          />
          {summary.interiorSurfaceResistance != null ||
          summary.exteriorSurfaceResistance != null ? (
            <Stat
              hint={`Ri = ${formatThermalNumber(summary.interiorSurfaceResistance)} · Re = ${formatThermalNumber(summary.exteriorSurfaceResistance)}`}
              label='内外表面换热阻'
              unit='m²·K/W'
              value={`${formatThermalNumber(summary.interiorSurfaceResistance)} / ${formatThermalNumber(summary.exteriorSurfaceResistance)}`}
            />
          ) : null}
          {summary.standardName ? (
            <Stat
              hint={summary.standardClause || null}
              label='限值依据'
              value={summary.standardName}
            />
          ) : null}
          {summary.ruleName || summary.ruleCode ? (
            <Stat
              hint={summary.ruleUsage}
              label='计算规则'
              value={summary.ruleName ?? summary.ruleCode ?? '—'}
            />
          ) : null}
        </dl>
      </PageCard>

      {layers.length > 0 && hasLayerCalculation && (
        <PageCard className='overflow-hidden p-0'>
          <header className='border-b border-split px-4 py-3'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              构造层（冻结快照）
            </h2>
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              热阻按计算步骤逐层取用，未参与计算的层留空
            </p>
          </header>
          <Table className='min-w-3xl'>
            <TableHeader>
              <TableRow>
                <TableHead className='w-16'>层序</TableHead>
                <TableHead className='w-24'>层类型</TableHead>
                <TableHead>材料</TableHead>
                <TableHead className='w-24'>厚度 (mm)</TableHead>
                <TableHead className='w-32'>λ W/(m·K)</TableHead>
                <TableHead className='w-24'>修正系数 α</TableHead>
                <TableHead className='w-32'>热阻 R (m²·K/W)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {layers.map((row) => (
                <TableRow key={`${row.order}-${row.name}`}>
                  <TableCell className='tabular-nums'>{row.order}</TableCell>
                  <TableCell>{row.layerTypeLabel || '—'}</TableCell>
                  <TableCell className='font-medium'>{row.name}</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(row.thicknessMm)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(row.lambda)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(row.correctionFactor)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(row.rValue)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className='font-medium' colSpan={3}>
                  合计
                </TableCell>
                <TableCell className='font-medium tabular-nums'>
                  {layerThicknessTotal == null
                    ? '存在缺值'
                    : formatThermalNumber(layerThicknessTotal)}
                </TableCell>
                <TableCell colSpan={2} />
                <TableCell className='font-medium tabular-nums'>
                  {layerRTotal == null ? '存在缺值' : formatThermalNumber(layerRTotal)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </PageCard>
      )}

      {record.mode === 'REFERENCE_TABLE' && (
        <PageCard className='overflow-hidden p-0'>
          <header className='border-b border-split px-4 py-3'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              图集命中行
            </h2>
            <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
              按参考集优先级排序，前端不插值、不重排
            </p>
          </header>
          {candidates.length === 0 ? (
            <p className='p-4 text-sm text-muted-foreground'>
              没有与当前构造、规格、厚度完全一致的参考行。
            </p>
          ) : (
            <Table className='min-w-4xl'>
              <TableHeader>
                <TableRow>
                  <TableHead>参考集 / 构造做法</TableHead>
                  <TableHead className='w-24'>厚度 (mm)</TableHead>
                  <TableHead className='w-32'>产品热阻 R</TableHead>
                  <TableHead className='w-32'>总热阻 R₀</TableHead>
                  <TableHead className='w-32'>传热系数 K</TableHead>
                  <TableHead className='w-24'>限值判定</TableHead>
                  <TableHead className='w-44'>依据来源</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {candidates.map((candidate, index) => {
                  const schemeName = candidate.schemeId
                    ? schemeNames.get(candidate.schemeId)
                    : null
                  const evidenceText = [
                    candidate.evidenceSource,
                    thermalCalcEvidenceRefText(candidate.evidenceRef),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <TableRow key={`${candidate.setId ?? candidate.setCode ?? 'row'}-${index}`}>
                      <TableCell>
                        <div className='font-medium'>
                          {schemeName ?? thermalCalcReferenceDisplayName(candidate)}
                        </div>
                        <div className='text-xs text-muted-foreground'>
                          {candidate.setName ?? candidate.setCode ?? '—'}
                          {candidate.setVersion != null
                            ? ` · v${candidate.setVersion}`
                            : ''}
                        </div>
                      </TableCell>
                      <TableCell className='tabular-nums'>
                        {formatThermalNumber(candidate.thicknessMm)}
                      </TableCell>
                      <TableCell className='tabular-nums'>
                        {formatThermalNumber(candidate.productThermalResistance)}
                      </TableCell>
                      <TableCell className='tabular-nums'>
                        {formatThermalNumber(candidate.totalThermalResistance)}
                      </TableCell>
                      <TableCell className='tabular-nums'>
                        {formatThermalNumber(candidate.kValue)}
                      </TableCell>
                      <TableCell>
                        {candidate.compliant == null
                          ? '—'
                          : candidate.compliant
                            ? '满足限值'
                            : '不满足限值'}
                      </TableCell>
                      <TableCell className='text-sm text-muted-foreground'>
                        {evidenceText || '—'}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </PageCard>
      )}

      {steps.length > 0 && (
        <PageCard className='overflow-hidden p-0'>
          <header className='border-b border-split px-4 py-3'>
            <h2 className='text-sm leading-5 font-semibold text-foreground'>
              计算过程
            </h2>
          </header>
          <ol className='grid gap-1 p-4'>
            {steps.map((step, index) => (
              <li
                className='grid gap-0.5 border-b border-split pb-2 last:border-0 last:pb-0'
                key={`${step.label}-${index}`}
              >
                <span className='flex items-baseline justify-between gap-3'>
                  <span className='text-sm text-foreground'>{step.label}</span>
                  <span className='shrink-0 font-mono text-xs tabular-nums text-foreground'>
                    {step.value}
                  </span>
                </span>
                {step.formula ? (
                  <span className='font-mono text-xs text-muted-foreground'>
                    {step.formula}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </PageCard>
      )}

      {evidenceLabel || evidence.ruleCode || evidence.limitVersion != null ? (
        <PageCard className='grid gap-2 p-4'>
          <h2 className='text-sm leading-5 font-semibold text-foreground'>
            依据与来源
          </h2>
          <dl className='grid gap-1 text-sm'>
            {evidenceLabel ? (
              <div className='flex gap-2'>
                <dt className='text-muted-foreground'>依据</dt>
                <dd className='text-foreground'>{evidenceLabel}</dd>
              </div>
            ) : null}
            {evidence.level ? (
              <div className='flex gap-2'>
                <dt className='text-muted-foreground'>证据等级</dt>
                <dd className='text-foreground'>{evidence.level}</dd>
              </div>
            ) : null}
            {evidence.ruleCode ? (
              <div className='flex gap-2'>
                <dt className='text-muted-foreground'>计算规则</dt>
                <dd className='text-foreground'>
                  {evidence.ruleCode}
                  {evidence.ruleVersion != null ? ` · v${evidence.ruleVersion}` : ''}
                </dd>
              </div>
            ) : null}
            {evidence.limitVersion != null ? (
              <div className='flex gap-2'>
                <dt className='text-muted-foreground'>限值版本</dt>
                <dd className='text-foreground'>v{evidence.limitVersion}</dd>
              </div>
            ) : null}
          </dl>
        </PageCard>
      ) : null}

      {verification && (
        <PageCard className='overflow-hidden p-0'>
          <header className='flex flex-wrap items-center justify-between gap-2 border-b border-split px-4 py-3'>
            <div>
              <h2 className='text-sm leading-5 font-semibold text-foreground'>
                参考值对账
              </h2>
              <p className='mt-0.5 text-xs leading-5 text-muted-foreground'>
                {verification.modeLabel}
                {verification.ruleCode
                  ? ` · 规则 ${verification.ruleCode}${verification.ruleVersion != null ? ` v${verification.ruleVersion}` : ''}`
                  : ''}
              </p>
            </div>
            <Badge
              variant={
                consistent == null ? 'secondary' : consistent ? 'success' : 'warning'
              }
            >
              {consistent == null
                ? '无法比对'
                : consistent
                  ? '与参考值一致'
                  : '与参考值有差异'}
            </Badge>
          </header>
          {verification.compare ? (
            <Table className='min-w-2xl'>
              <TableHeader>
                <TableRow>
                  <TableHead>指标</TableHead>
                  <TableHead className='w-32'>图集参考值</TableHead>
                  <TableHead className='w-32'>系统验算值</TableHead>
                  <TableHead className='w-32'>差异</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>产品热阻 R (m²·K/W)</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(
                      verification.compare.referenceProductResistance
                    )}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(verification.productResistance)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {signed(verification.compare.productResistanceDelta)}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>总热阻 R₀ (m²·K/W)</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(
                      verification.compare.referenceTotalResistance
                    )}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(verification.totalResistance)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {signed(verification.compare.totalResistanceDelta)}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>传热系数 K W/(m²·K)</TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(
                      verification.compare.referenceKValue
                    )}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatThermalNumber(verification.kValue)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {signed(verification.compare.kValueDelta)}
                    {verification.compare.kValueDeltaPercent != null
                      ? `（${formatThermalNumber(verification.compare.kValueDeltaPercent)}%）`
                      : ''}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ) : (
            <p className='p-4 text-sm text-muted-foreground'>
              本次验算未返回对比数值。
            </p>
          )}
        </PageCard>
      )}
    </div>
  )
}
