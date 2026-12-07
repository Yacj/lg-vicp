import { resolveScopedThermalStandard } from "./thermal-standard-scope.service.js";
import { publishedSystemApplicationPart } from "./published-system-scope.js";
import { rankByPreferences, validateCandidateAgainstQueryState, traceQueryState, type ConstraintCandidate, type ThermalQueryState } from "./thermal-query-state.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { sql, and, count, desc, eq, inArray, isNull, or, lte, gte } from "drizzle-orm";
import {
  constructionSchemes,
  knowledgePages,
  knowledgeDocuments,
  knowledgeDocumentVersions,
  insulationSystems,
  productSpecs,
  projects,
  thermalCandidateSelections,
  thermalReferenceRows,
  thermalReferenceSets,
  thermalStandardLimits
} from "../../db/schema.js";
import { getPagination } from "../../shared/pagination.js";
import { NotFoundError } from "../../shared/errors.js";
import { canViewProject, isSuperAdmin } from "../../shared/permissions.js";
import { ThermalError } from "../../shared/thermal-errors.js";
import { publishedReferenceConditions } from "../construction/construction-structure.service.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { listPublishedThermalSets } from "./thermal-read.service.js";
import {
  type CandidateQueryConditions,
  type CandidateResult,
  type CandidateRow,
  isMetricCondition,
  matchThermalCandidates
} from "./thermal-candidate-matcher.js";
import {
  getCandidateMetricValue,
  normalizeThermalLookupQuery,
  THERMAL_LOOKUP_METRICS,
  THERMAL_METRIC_LABELS,
  TOLERANCE_ADJUSTED_NOTE,
  type ThermalLookupFilter,
  type ThermalLookupQuery,
  type ThermalLookupMetric,
  type ThermalLookupMode
} from "./thermal-lookup-mode.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { identityMetricFailures } from "./thermal-candidate-identity.js";
import { diagnoseReferenceQuery, type ReferenceQueryDiagnostics } from "./reference-query-diagnostics.js";
import type { SpecThicknessMismatchEvidence } from "../../shared/reference-data-conflict.js";

/**
 * 候选方案查询与条件匹配服务。
 * - 只读已发布且生效中的图集参考集/行（复用 publishedReferenceConditions），禁止读取草稿或待审核数据。
 * - 地区/标准限值是合格判定维度：解析为 limitKValue（缺省 targetK），参与合规标注，不过滤行。
 * - 第一版只做图集查表匹配（calculationSource=REFERENCE_TABLE）；图集无结果不自动批量计算。
 * - 候选确认保存查询条件 + 最终候选全快照，历史确认不随后台参数漂移。
 */

/** 候选确认审计动作（audit_logs.action 为 varchar，直接使用稳定字符串） */
const THERMAL_CANDIDATE_SELECTED = "thermal.candidate_selected";

interface LimitSnapshot {
  id: string;
  regionCode: string;
  regionName: string;
  basisCode: string;
  basisName: string;
  clauseRef: string;
  limitKValue: number;
  version: number;
}

/** 按地区解析已发布且生效中的全部标准限值（多标准并存返回全部，按版本倒序；asOfDate 按项目时点判定生效窗） */
async function resolvePublishedLimitsByRegion(
  app: FastifyInstance, regionCode: string, asOfDate = new Date()
): Promise<LimitSnapshot[]> {
  return app.db
    .select()
    .from(thermalStandardLimits)
    .where(and(eq(thermalStandardLimits.regionCode, regionCode), ...publishedReferenceConditions(thermalStandardLimits, asOfDate)))
    .orderBy(desc(thermalStandardLimits.version));
}

/** 按 ID 解析已发布且生效中的标准限值（指定了就必须生效） */
async function resolvePublishedLimitById(app: FastifyInstance, id: string): Promise<LimitSnapshot> {
  const [limit] = await app.db
    .select()
    .from(thermalStandardLimits)
    .where(and(eq(thermalStandardLimits.id, id), ...publishedReferenceConditions(thermalStandardLimits)))
    .limit(1);
  if (!limit) {
    throw new ThermalError("THERMAL_STANDARD_LIMIT_NOT_FOUND", "指定的标准限值不存在或未发布且生效中");
  }
  return limit;
}

const toLimitSnapshot = (limit: LimitSnapshot | null) =>
  limit
    ? {
        id: limit.id,
        regionCode: limit.regionCode,
        regionName: limit.regionName,
        basisCode: limit.basisCode,
        basisName: limit.basisName,
        clauseRef: limit.clauseRef,
        limitKValue: limit.limitKValue,
        version: limit.version
      }
    : null;

interface CandidateQueryInput extends ThermalLookupQuery, Omit<ThermalQueryState, "filters"> {
  regionCode?: string;
  standardLimitId?: string;
  buildingType?: string;
  systemId?: string;
  /** 体系族/类别命中：候选必须属于该集合（硬约束，不唯一） */
  systemIds?: string[];
  schemeId?: string;
  schemeCode?: string;
  /** 客户说的屋面形式（平屋面正置/坡屋面倒置…），按构造名里的中文匹配 */
  schemeNameIncludes?: string;
  productSpecId?: string;
  catalogProductId?: string;
  substrateMaterial?: string;
  substrateThickness?: number;
  specClass?: "I" | "II" | "III";
  thicknessMm?: number;
  thicknessMin?: number;
  thicknessMax?: number;
  thicknessMinExclusive?: boolean; thicknessMaxExclusive?: boolean;
  targetK?: number;
  /** K 查询语义：APPROX（近似）/ MAX_LIMIT（上限）/ MIN_LIMIT（下限）/ EXACT（精确）；缺省 MAX_LIMIT */
  kMode?: ThermalLookupMode;
  /** K 容差（APPROX/EXACT 有效）；缺省由 thermal-lookup-mode 集中默认值解析 */
  kTolerance?: number;
  targetResistance?: number;
  calculationMode?: "EQUIVALENT" | "LAYERED";
  neighborTolerance: number;
  projectId?: string;
  asOfDate?: Date;
}

export interface CandidateQueryOutcome {
  queryDiagnostics?: ReferenceQueryDiagnostics;
  sourceRows?: Array<ConstraintCandidate & { id: string; sourcePageId?: string | null }>;
  identityMatchedButMetricFailed?: Array<CandidateResult & { compliant: boolean | null; failedConstraints: ThermalLookupFilter[] }>;
  queryState?: ThermalQueryState;
  matchedCandidates?: Array<CandidateResult & { compliant: boolean | null }>;
  nearbyCandidates?: Array<CandidateResult & { compliant: boolean | null; status?: "NOT_FULLY_MATCHED" }>;
  /** 规格厚度与行厚度不一致被排除的行数（只诊断，不改数据）。 */
  specThicknessMismatchCount?: number;
  specThicknessMismatchRows?: Array<SpecThicknessMismatchEvidence & { rowId: string }>;
  /** 分阶段过滤计数：全量 → 体系 → 指标 → 厚度 → 全部硬条件；用于定位 False Negative。 */
  stageCounts?: { beforeAll: number; afterFamily: number; afterMetric: number; afterThickness: number; afterAllHard: number };
  /**
   * 零命中时的指标取值概览（只读事实，用于解释「有哪些档位」）：
   * 按当前身份条件（忽略指标筛选）统计该指标在已发布行中的真实取值。
   * 仅用于回答「该指标在本资料里有哪些取值」，不得当作命中，也不得据此猜用户想问哪个指标。
   */
  metricScope?: { metric: ThermalLookupMetric; values: number[]; count: number };
  filters: ThermalLookupFilter[];
  requestedTolerance?: number;
  effectiveTolerance?: number;
  toleranceAdjusted?: boolean;
  metric?: ThermalLookupMetric;
  targetValue?: number | null;
  tolerance?: number | null;
  calculationSource: "REFERENCE_TABLE";
  /** 实际生效的 K 查询语义（缺省 MAX_LIMIT） */
  lookupMode: ThermalLookupMode;
  /** 实际生效的 K 容差（APPROX/EXACT）；其余模式为 null */
  kTolerance: number | null;
  candidates: Array<CandidateResult & { compliant: boolean | null }>;
  missingConditions: string[];
  notes: string[];
  limit: LimitSnapshot | null;
  /** 多标准并存时非空（同地区多份已发布且生效中的限值，须用户选择）；单标准/无限值为 null */
  limitCandidates: LimitSnapshot[] | null;
}

/** 行查询结果 → matcher 输入（扁平化行结构） */
function toCandidateRow(row: Record<string, unknown>): CandidateRow {
  return {
    rowId: String(row.rowId),
    setId: String(row.setId),
    setCode: String(row.setCode),
    setVersion: Number(row.setVersion),
    setPriority: Number(row.setPriority),
    setBuildingTypes: Array.isArray(row.setBuildingTypes) ? (row.setBuildingTypes as string[]) : [],
    recommendPriority: pickNumber(row.rowRecommendPriority, row.setRecommendPriority),
    calculationMode: pickMode(row.rowCalculationMode, row.setCalculationMode),
    schemeId: String(row.schemeId),
    schemeCode: String(row.schemeCode),
    schemeName: typeof row.schemeName === "string" ? row.schemeName : undefined,
    schemeVersion: Number(row.schemeVersion),
    systemId: String(row.systemId),
    systemCode: row.systemCode === null ? null : String(row.systemCode),
    systemName: row.systemName === null ? null : String(row.systemName),
    applicationPart: publishedSystemApplicationPart(row.systemType),
    systemType: typeof row.systemType === "string" ? row.systemType : undefined,
    systemVersion: typeof row.systemVersion === "number" ? row.systemVersion : undefined,
    substrateMaterial: String(row.substrateMaterial),
    substrateThickness: row.substrateThickness === null ? null : Number(row.substrateThickness),
    atlasPage: row.atlasPage === null ? null : String(row.atlasPage),
    productSpecId: String(row.productSpecId),
    specCode: String(row.specCode),
    specVersion: Number(row.specVersion),
    specClass: row.specClass == null ? null : (row.specClass as "I" | "II" | "III"),
    thicknessMm: Number(row.thicknessMm),
    productThermalResistance: Number(row.productThermalResistance),
    totalThermalResistance: Number(row.totalThermalResistance),
    kValue: Number(row.kValue),
    evidenceSource: String(row.evidenceSource),
    evidenceRef: String(row.evidenceRef),
    sourceDocumentId: row.sourceDocumentId == null ? null : String(row.sourceDocumentId),
    sourcePageId: row.sourcePageId == null ? null : String(row.sourcePageId),
    sourceVersionId: row.sourceVersionId == null ? null : String(row.sourceVersionId),
    sourcePageLabel: row.sourcePageLabel == null ? null : String(row.sourcePageLabel)
    ,catalogProductId: row.catalogProductId == null ? null : String(row.catalogProductId)
  };
}

/**
 * 候选查询：解析限值 → 已发布集行 join 取数 → 纯函数匹配 → 附加合规标注与提示。
 * 只读操作，不落库；图集无结果返回空候选 + 提示，不报错、不自动计算。
 */
export async function queryThermalCandidates(
  app: FastifyInstance,
  request: FastifyRequest,
  _actor: AuthUser,
  input: CandidateQueryInput
): Promise<CandidateQueryOutcome> {
  const notes: string[] = [];

  // 0) K 查询语义：显式 kMode 优先，缺省沿用历史「K ≤ 目标」口径（MAX_LIMIT）。
  //    容差只在 APPROX/EXACT 生效，且集中由 thermal-lookup-mode 解析，禁止各 Service 各写一份。

  // 1) 标准限值解析（合格判定维度；不参与行过滤）
  //    单标准 → limit 生效（targetK 缺省取 limitKValue）；多标准并存 → limitCandidates 返回全部，
  //    不隐式选最严格（K 条件标注缺失，须用户选择 standardLimitId）；无标准 → 提示缺省。
  let limit: LimitSnapshot | null = null;
  let limitCandidates: LimitSnapshot[] | null = null;
  if (input.standardLimitId) {
    limit = await resolvePublishedLimitById(app, input.standardLimitId);
  } else if (input.regionCode) {
    const candidates = await resolvePublishedLimitsByRegion(app, input.regionCode, input.asOfDate ?? new Date());
    if (candidates.length === 1) {
      limit = candidates[0] ?? null;
    } else if (candidates.length > 1) {
      limitCandidates = candidates;
      notes.push(`地区 ${input.regionCode} 存在 ${candidates.length} 份已发布且生效中的标准限值（多标准并存），请选择标准（standardLimitId）后确认`);
    } else {
      notes.push(`地区 ${input.regionCode} 没有已发布且生效中的标准限值，K 条件与合格判定暂缺`);
    }
  }

  // AI 普通查表不隐式插入标准 K；旧 API 无结构化指标时保留原缺省阈值兼容。
  const derivedTargetK = !input.intent && input.filters === undefined && !input.metric && input.targetResistance === undefined ? limit?.limitKValue : undefined;
  // R 指标查询不隐式附加 K 限值；限值仍单独用于合规标注。
  const lookup = normalizeThermalLookupQuery({ ...input,
    targetK: input.targetK ?? derivedTargetK
  });
  const lookupMode = lookup.mode;
  const kTolerance = lookup.metric === "K" ? lookup.tolerance ?? null : null;
  const lookupFields = { ...lookup, targetValue: lookup.targetValue ?? null, tolerance: lookup.tolerance ?? null };
  if (lookup.filters.some((filter) => filter.toleranceAdjusted)) notes.push(TOLERANCE_ADJUSTED_NOTE);
  const conditions: CandidateQueryConditions = {
    filters: input.filters?.length ? lookup.filters : undefined,
    metric: input.metric,
    targetValue: input.metric ? lookup.targetValue : undefined,
    mode: lookupMode,
    tolerance: lookup.tolerance,
    substrateMaterial: input.substrateMaterial,
    substrateThickness: input.substrateThickness,
    systemId: input.systemId,
    systemIds: input.systemIds,
    specClass: input.specClass,
    thicknessMm: input.thicknessMm,
    thicknessMin: input.thicknessMin,
    thicknessMax: input.thicknessMax,
    thicknessMinExclusive: input.thicknessMinExclusive, thicknessMaxExclusive: input.thicknessMaxExclusive,
    targetK: input.targetK ?? derivedTargetK,
    kMode: lookupMode,
    kTolerance: kTolerance ?? undefined,
    targetResistance: input.targetResistance,
    buildingType: input.buildingType,
    calculationMode: input.calculationMode
  };

  // 3) 已发布且生效中的参考集
  const sets = await listPublishedThermalSets(app.db);
  if (sets.length === 0) {
    return {
      ...lookupFields,
      calculationSource: "REFERENCE_TABLE",
      lookupMode,
      kTolerance,
      candidates: [],
      queryDiagnostics: diagnoseReferenceQuery(input, [], "THERMAL_ROW"), sourceRows: [],
      missingConditions: [],
      notes: [...notes, "没有已发布且生效中的图集参考集，无法查表（请先在后台导入并审核发布）"],
      limit: toLimitSnapshot(limit),
      limitCandidates: limitCandidates ? limitCandidates.map((item) => toLimitSnapshot(item)!) : null
    };
  }

  // 4) 集内行 + 方案/系统/规格 join（行引用的是已发布版本行，不会读到草稿）
  const setIds = sets.filter(set => !input.referenceSetIds || input.referenceSetIds.includes(set.id)).map((s) => s.id);
  const queryDate = (input.asOfDate ?? new Date()).toISOString().slice(0, 10);
  const rows = await app.db
    .select({
      rowId: thermalReferenceRows.id,
      sourceVersionId: knowledgePages.versionId,
      thicknessMm: thermalReferenceRows.thicknessMm,
      productThermalResistance: thermalReferenceRows.productThermalResistance,
      totalThermalResistance: thermalReferenceRows.totalThermalResistance,
      kValue: thermalReferenceRows.kValue,
      evidenceSource: thermalReferenceRows.evidenceSource,
      evidenceRef: thermalReferenceRows.evidenceRef,
      sourceDocumentId: thermalReferenceRows.sourceDocumentId,
      sourcePageId: thermalReferenceRows.sourcePageId,
      sourcePageLabel: thermalReferenceRows.sourcePageLabel,
      pageLabelVerified: knowledgePages.pageLabelVerified,
      confirmedPageLabel: knowledgePages.pageLabel,
      catalogProductId: thermalReferenceRows.catalogProductId,
      schemeId: constructionSchemes.id,
      schemeCode: constructionSchemes.schemeCode,
      schemeName: constructionSchemes.name,
      schemeVersion: constructionSchemes.version,
      substrateMaterial: constructionSchemes.substrateMaterial,
      substrateThickness: constructionSchemes.substrateThickness,
      atlasPage: constructionSchemes.atlasPage,
      systemId: insulationSystems.id,
      systemCode: insulationSystems.code,
      systemName: insulationSystems.name,
      systemType: insulationSystems.systemType,
      systemVersion: insulationSystems.version,
      productSpecId: productSpecs.id,
      specCode: productSpecs.specCode,
      specVersion: productSpecs.version,
      specClass: productSpecs.specClass,
      specThicknessMm: productSpecs.thicknessMm,
      setId: thermalReferenceSets.id,
      setCode: thermalReferenceSets.code,
      setVersion: thermalReferenceSets.version,
      setPriority: thermalReferenceSets.priority,
      setBuildingTypes: thermalReferenceSets.buildingTypes,
      /**
       * 推荐优先级与计算口径：记录级优先，为空时继承文档级（每张选用表一份配置）。
       * 同一体系可能当量/分层各一条，行级仍可覆盖。
       */
      rowRecommendPriority: thermalReferenceRows.recommendPriority,
      rowCalculationMode: thermalReferenceRows.calculationMode,
      setRecommendPriority: thermalReferenceSets.recommendPriority,
      setCalculationMode: thermalReferenceSets.calculationMode
    })
    .from(thermalReferenceRows)
    .leftJoin(knowledgePages, eq(thermalReferenceRows.sourcePageId, knowledgePages.id))
    .leftJoin(knowledgeDocumentVersions, eq(knowledgePages.versionId, knowledgeDocumentVersions.id))
    .leftJoin(knowledgeDocuments, eq(knowledgePages.documentId, knowledgeDocuments.id))
    .innerJoin(constructionSchemes, eq(thermalReferenceRows.schemeId, constructionSchemes.id))
    .innerJoin(insulationSystems, eq(constructionSchemes.systemId, insulationSystems.id))
    .innerJoin(productSpecs, eq(thermalReferenceRows.productSpecId, productSpecs.id))
    .innerJoin(thermalReferenceSets, eq(thermalReferenceRows.setId, thermalReferenceSets.id))
    .where(and(
      inArray(thermalReferenceRows.setId, setIds),
      ...publishedReferenceConditions(constructionSchemes),
      ...publishedReferenceConditions(insulationSystems),
      ...publishedReferenceConditions(productSpecs),
      or(isNull(thermalReferenceRows.sourcePageId), and(
        eq(knowledgeDocumentVersions.status, "PUBLISHED"), eq(knowledgeDocuments.currentVersionId, knowledgeDocumentVersions.id),
        eq(knowledgeDocuments.status, "ACTIVE"), isNull(knowledgeDocuments.deletedAt),
        input.intent ? eq(knowledgeDocumentVersions.usageMode, "AI_ENABLED") : undefined,
        or(isNull(knowledgeDocuments.projectId), input.projectId ? eq(knowledgeDocuments.projectId, input.projectId) : undefined),
        or(isNull(knowledgeDocumentVersions.effectiveDate), lte(knowledgeDocumentVersions.effectiveDate, queryDate)),
        or(isNull(knowledgeDocumentVersions.expiryDate), gte(knowledgeDocumentVersions.expiryDate, queryDate))
      ))
    ));

  if (input.regionCode && (!limit || limit.regionCode !== input.regionCode) || input.standardLimitId && !limit) {
    input.unresolved = [...(input.unresolved ?? []), { field: "standardLimitId", reason: "地区与标准尚未唯一匹配，不能证明适用条件。" }];
  }
  // 规格厚度与行厚度必须一致；不一致只做诊断与排除，不改库里任何数值（M1 方案B）。
  const specMismatch = rows.filter(row => row.thicknessMm != null && row.specThicknessMm != null
    && Math.abs(Number(row.thicknessMm) - Number(row.specThicknessMm)) > 1e-9);
  if (specMismatch.length) {
    app.log.warn({ mismatches: specMismatch.map(row => ({ rowId: row.rowId, specCode: row.specCode,
      rowThicknessMm: Number(row.thicknessMm), specThicknessMm: Number(row.specThicknessMm) })) },
      "参考行厚度与规格厚度不一致，已排除该行（未修改数据）");
  }
  const usableRows = specMismatch.length ? rows.filter(row => !specMismatch.includes(row)) : rows;
  const scopedStandard = input.standardLimitId && input.regionCode && input.buildingType ? await resolveScopedThermalStandard(app.db, input) : null;
  if (scopedStandard?.limit) input.unresolved = input.unresolved?.filter(item => item.field !== "standardLimitId");
  if (scopedStandard && !scopedStandard.limit) input.unresolved = [...(input.unresolved ?? []), { field: "standardLimitId", reason: scopedStandard.reason! }];
  const queryState = traceQueryState({ ...input, ...lookup });

  // 5) 纯函数匹配（含相邻规格与排序）
  // 正式标识条件先收窄全量行，不能被 EXACT 厚度绕过。
  const scopedRows = usableRows.filter((row) =>
    (!input.schemeId || row.schemeId === input.schemeId)
    && (!input.schemeCode || row.schemeCode === input.schemeCode)
    /**
     * 屋面形式（平屋面/坡屋面 + 正置/倒置）按构造名收窄。
     *
     * 客户说的「平屋面（正置）」「坡屋面倒置」对应图集里四个不同构造（K 值不同），
     * 但 `schemeNameIncludes` 以前只有类型声明、没有任何地方用它过滤，
     * 于是无论客户说哪种形式都会落到 is_default 的「平屋面正置」上——
     * 实测 Ⅱ型 15mm 平屋面 K=0.535、坡屋面 K=0.548，给错就是给错的数。
     */
    && (!input.schemeNameIncludes || String(row.schemeName ?? "").includes(input.schemeNameIncludes))
    && (!input.productSpecId || row.productSpecId === input.productSpecId)
    && (!input.catalogProductId || row.catalogProductId === input.catalogProductId));
  const outcome = matchThermalCandidates(scopedRows.map(row => toCandidateRow({ ...row,
    sourcePageLabel: row.sourcePageId ? row.pageLabelVerified ? row.confirmedPageLabel : null : row.sourcePageLabel })), conditions, {
    neighborTolerance: input.neighborTolerance
  });

  // 分阶段过滤计数（诊断用，纯统计，不改变匹配行为）：
  // 依次叠加强约束，看 N 究竟在哪一步掉到 0，避免「模型只说查不到」而无法定位。
  const allRows = usableRows.map(row => toCandidateRow({ ...row,
    sourcePageLabel: row.sourcePageId ? row.pageLabelVerified ? row.confirmedPageLabel : null : row.sourcePageLabel }));
  const asConstraint = (row: CandidateRow): ConstraintCandidate => ({ ...row, systemName: row.systemName ?? undefined, specClass: row.specClass ?? undefined,
    regionCode: limit?.regionCode, standardLimitId: limit?.id, structureType: scopedStandard?.limit ? input.structureType : undefined });
  const withoutMetric = { ...queryState, filters: [], metric: undefined, targetValue: undefined, targetK: undefined, targetR: undefined };
  const withoutThickness = { ...withoutMetric, thicknessMm: undefined, thicknessMin: undefined, thicknessMax: undefined };
  const stageCounts = {
    beforeAll: allRows.length,
    // 只保留体系族约束（去掉指标与厚度）：体系过滤本身是否把真实候选误杀
    afterFamily: allRows.filter((candidate) => validateCandidateAgainstQueryState(asConstraint(candidate), withoutThickness).passed).length,
    // 体系族 + 指标（去掉厚度）：指标（K≈0.3）是否把候选误杀
    afterMetric: allRows.filter((candidate) => validateCandidateAgainstQueryState(asConstraint(candidate), { ...queryState, thicknessMm: undefined, thicknessMin: undefined, thicknessMax: undefined }).passed).length,
    // 体系族 + 指标 + 厚度
    afterThickness: allRows.filter((candidate) => validateCandidateAgainstQueryState(asConstraint(candidate), queryState).passed).length,
    afterAllHard: outcome.candidates.length
  };
  const identityFailures = identityMetricFailures(allRows.map(row => ({ ...asConstraint(row), row,
    regionCode: limit?.regionCode, standardLimitId: limit?.id, structureType: scopedStandard?.limit ? input.structureType : undefined })), queryState);
  const identityMatchedButMetricFailed = identityFailures.flatMap(({ candidate, failedConstraints }) => {
    const identityConditions = { ...conditions, filters: [], metric: undefined, targetValue: undefined, targetK: undefined, targetResistance: undefined };
    return matchThermalCandidates([candidate.row], identityConditions, { neighborTolerance: 0 }).candidates
      .map(item => ({ ...item, compliant: null, failedConstraints }));
  });
  const rejectedReasons = allRows.map(candidate => ({ id: candidate.rowId, ...validateCandidateAgainstQueryState(asConstraint(candidate), queryState) }))
    .filter(candidate => !candidate.passed);

  // 6) 合规标注（与解析出的限值比较，K 判定口径）与提示
  const candidates = outcome.candidates.map((c) => ({
    ...c,
    regionCode: limit?.regionCode, standardLimitId: limit?.id, structureType: scopedStandard?.limit ? input.structureType : undefined,
    constraintMatch: validateCandidateAgainstQueryState({
      ...c.result, applicationPart: c.system.applicationPart, systemId: c.system.id, systemName: c.system.name ?? undefined,
      schemeId: c.scheme.id, schemeCode: c.scheme.code, substrateMaterial: c.scheme.substrateMaterial, substrateThickness: c.scheme.substrateThickness,
      productSpecId: c.productSpec.id, specClass: c.productSpec.specClass ?? undefined, catalogProductId: c.catalogProductId,
      setId: c.set.id, setBuildingTypes: c.set.buildingTypes, sourceDocumentId: c.sourceDocumentId, sourceVersionId: c.sourceVersionId,
      regionCode: limit?.regionCode, standardLimitId: limit?.id, structureType: scopedStandard?.limit ? input.structureType : undefined
    }, queryState),
    compliant: scopedStandard?.limit ? c.result.kValue <= scopedStandard.limit.limitKValue : null
  }));
  const orderedCandidates = rankByPreferences(candidates.map(candidate => ({
    ...candidate.result, applicationPart: candidate.system.applicationPart, systemId: candidate.system.id, systemName: candidate.system.name ?? undefined,
    schemeId: candidate.scheme.id, schemeCode: candidate.scheme.code, productSpecId: candidate.productSpec.id,
    catalogProductId: candidate.catalogProductId, specClass: candidate.productSpec.specClass ?? undefined,
    substrateMaterial: candidate.scheme.substrateMaterial, setBuildingTypes: candidate.set.buildingTypes,
    regionCode: candidate.regionCode, standardLimitId: candidate.standardLimitId, structureType: candidate.structureType,
    candidate
  })), queryState).map(item => item.candidate);
  const hasThicknessCondition = input.thicknessMm !== undefined || input.thicknessMin !== undefined || input.thicknessMax !== undefined;
  if (candidates.length === 0) {
    if (hasThicknessCondition && input.thicknessMm !== undefined && input.neighborTolerance > 0) {
      notes.push(`没有同时满足厚度与其余条件的已发布图集行，相邻容差 ${input.neighborTolerance} 档内也没有满足其余条件的规格`);
    } else if (hasThicknessCondition) {
      notes.push("没有满足条件的已发布图集行；如需相邻规格请调整 neighborTolerance");
    } else if (lookup.targetValue !== undefined && lookupMode === "APPROX") {
      notes.push(`没有落在 ${lookup.targetValue} ± ${lookup.tolerance} 容差窗口内的已发布图集行（近似查询）`);
    } else {
      notes.push("没有满足条件的已发布图集行");
    }
  } else if (outcome.candidates.some((c) => c.matchType === "NEIGHBOR")) {
    notes.push("包含相邻已发布规格（matchType=NEIGHBOR），请确认厚度档后自行选择");
  }

  // 零命中时统计该指标在身份范围内的真实取值：用于把「无档位」变成「有哪些档位」，
  // 只读事实，不参与匹配、不改变候选，也不据此推断用户想问哪个指标。
  const sourceRows = allRows.map(row => ({ ...asConstraint(row), id: row.rowId, sourcePageId: row.sourcePageId }));
  const queryDiagnostics = diagnoseReferenceQuery(queryState, sourceRows, "THERMAL_ROW");
  const scopedMetric = candidates.length === 0 && lookup.filters.length === 1 ? queryDiagnostics.metricScopes[0] : undefined;
  const metricScope = scopedMetric ? { metric: scopedMetric.metric, values: scopedMetric.values, count: scopedMetric.count } : undefined;

  // 7) 已有正式热工条件（包括双 R）无需再补 K；未提供条件仍兼容旧标准选择流程。
  const missingConditions = [...outcome.globalMissingConditions.filter(name => !(THERMAL_LOOKUP_METRICS as readonly string[]).includes(name)), ...queryDiagnostics.missingMetrics];
  if (limitCandidates && lookup.filters.length === 0 && !missingConditions.includes("targetK")) {
    missingConditions.push("targetK");
  }
  // 「无字段」与「有字段但无匹配」是两种不同故障，提示必须分开，否则会被误读成资料里没有方案。
  const absentMetrics = [...new Set(missingConditions.filter((name): name is ThermalLookupMetric =>
    (THERMAL_LOOKUP_METRICS as readonly string[]).includes(name)))];
  if (absentMetrics.length) {
    notes.push(`当前已发布参考表没有记录${absentMetrics.map((metric) => THERMAL_METRIC_LABELS[metric]).join("、")} 字段，无法按该指标筛选；这属于数据缺列，不是「有该字段但没有满足条件的档位」。`);
  }

  // 8) 结构化查询日志：只记录确定性统计与语义，不记录 prompt / 签名地址 / 敏感数据。
  request.log?.info?.({
    taskType: "REFERENCE_LOOKUP",
    metric: lookup.metric ?? null,
    mode: lookupMode,
    targetValue: lookup.targetValue ?? null,
    tolerance: lookup.tolerance ?? null,
    filters: lookup.filters,
    queryState, stageCounts,
    rejectedReasons: rejectedReasons.slice(0, 50).map(candidate => ({ id: candidate.id, failed: candidate.failed })),
    identityMatchedButMetricFailed: identityMatchedButMetricFailed.map(candidate => candidate.candidateId),
    candidateCountBeforeFilter: rows.length,
    candidateCountAfterFilter: orderedCandidates.filter(candidate => candidate.constraintMatch.passed).length,
    selectedCandidateIds: orderedCandidates.filter(candidate => candidate.constraintMatch.passed).slice(0, 12).map((candidate) => candidate.candidateId)
  }, "热工参考查询");

  return {
    calculationSource: "REFERENCE_TABLE",
    ...lookupFields,
    lookupMode,
    kTolerance,
    queryState,
    queryDiagnostics, sourceRows,
    metricScope,
    identityMatchedButMetricFailed,
    stageCounts,
    specThicknessMismatchCount: specMismatch.length,
    specThicknessMismatchRows: specMismatch.filter(row => validateCandidateAgainstQueryState(asConstraint(toCandidateRow(row)), withoutMetric).passed).map(row => ({ rowId: row.rowId, specCode: row.specCode,
      schemeCode: row.schemeCode, schemeName: row.schemeName, evidenceSource: row.evidenceSource, evidenceRef: row.evidenceRef,
      setCode: row.setCode, setVersion: row.setVersion, specVersion: row.specVersion,
      rowThicknessMm: Number(row.thicknessMm), specThicknessMm: Number(row.specThicknessMm) })),
    matchedCandidates: orderedCandidates.filter(candidate => candidate.constraintMatch.passed),
    nearbyCandidates: orderedCandidates.filter(candidate => !candidate.constraintMatch.passed).map(candidate => ({ ...candidate, status: "NOT_FULLY_MATCHED" as const })),
    candidates: orderedCandidates.filter(candidate => candidate.constraintMatch.passed),
    missingConditions,
    notes,
    limit: toLimitSnapshot(limit),
    limitCandidates: limitCandidates ? limitCandidates.map((item) => toLimitSnapshot(item)!) : null
  };
}

// ---------------------------------------------------------------- 候选确认记录

export interface CandidateSelectionInput {
  query: Record<string, unknown>;
  candidate: Record<string, unknown>;
  selectionReason?: string;
  projectId?: string;
}

function toSelectionDto(record: (typeof thermalCandidateSelections.$inferSelect) | null) {
  if (!record) return null;
  return {
    id: record.id,
    requestId: record.requestId,
    projectId: record.projectId,
    query: record.queryJson,
    candidate: record.candidateJson,
    selectionReason: record.selectionReason,
    selectedById: record.selectedById,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

/**
 * 保存用户确认的最终候选与选择理由：
 * - 校验候选行存在且属于已发布且生效中的参考集（禁止确认草稿/待审核数据）；
 * - 项目 ID 提供时校验项目可见性；确认与审计同事务写入。
 */
export async function createCandidateSelection(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  input: CandidateSelectionInput
) {
  const candidateId = String(input.candidate.candidateId ?? "");
  if (!candidateId) throw new ThermalError("THERMAL_ENTITY_NOT_FOUND", "确认的候选缺少 candidateId");

  // 1) 项目可见性
  if (input.projectId) {
    const [project] = await app.db
      .select({ id: projects.id, createdById: projects.createdById, visibility: projects.visibility })
      .from(projects)
      .where(and(eq(projects.id, input.projectId), isNull(projects.deletedAt)))
      .limit(1);
    if (!project || !canViewProject(actor, project)) {
      throw new NotFoundError("项目不存在或无权查看");
    }
  }

  // 2) 候选行必须属于已发布且生效中的参考集
  const [row] = await app.db
    .select({ id: thermalReferenceRows.id })
    .from(thermalReferenceRows)
    .innerJoin(thermalReferenceSets, eq(thermalReferenceRows.setId, thermalReferenceSets.id))
    .where(and(eq(thermalReferenceRows.id, candidateId), ...publishedReferenceConditions(thermalReferenceSets)))
    .limit(1);
  if (!row) {
    throw new ThermalError("THERMAL_REFERENCE_NOT_PUBLISHED", "确认的候选不在已发布且生效中的图集参考集内");
  }

  // 3) 快照落库 + 审计（同事务）
  const created = await app.db.transaction(async (tx) => {
    const [record] = await tx
      .insert(thermalCandidateSelections)
      .values({
        requestId: request.id,
        projectId: input.projectId ?? null,
        queryJson: input.query,
        candidateJson: input.candidate,
        selectionReason: input.selectionReason ?? null,
        selectedById: actor.id
      })
      .returning();
    await writeAuditLog({
      db: tx,
      request,
      actor,
      action: THERMAL_CANDIDATE_SELECTED,
      targetType: "thermal_candidate_selection",
      targetId: record!.id,
      afterJson: { candidateId, projectId: input.projectId ?? null }
    });
    return record!;
  });

  return toSelectionDto(created)!;
}

/** 候选确认记录分页查询（projectId 可选筛选） */
export async function listCandidateSelections(
  app: FastifyInstance,
  query: { page: number; pageSize: number; projectId?: string },
  actor?: AuthUser
) {
  const { skip, take } = getPagination(query.page, query.pageSize);
  let projectScope;
  if (actor && !isSuperAdmin(actor)) {
    const accessibleProjects = await app.db.select({ id: projects.id })
      .from(projects)
      .where(and(
        isNull(projects.deletedAt),
        or(eq(projects.createdById, actor.id), eq(projects.visibility, "PUBLIC"))
      ));
    projectScope = or(
      eq(thermalCandidateSelections.selectedById, actor.id),
      accessibleProjects.length > 0
        ? inArray(thermalCandidateSelections.projectId, accessibleProjects.map(({ id }) => id))
        : undefined
    );
  }
  const where = and(
    query.projectId ? eq(thermalCandidateSelections.projectId, query.projectId) : undefined,
    projectScope
  );
  const [items, [totalRow]] = await Promise.all([
    app.db.select().from(thermalCandidateSelections).where(where).orderBy(desc(thermalCandidateSelections.createdAt)).offset(skip).limit(take),
    app.db.select({ value: count() }).from(thermalCandidateSelections).where(where)
  ]);
  return {
    items: items.map((r) => toSelectionDto(r)!),
    total: totalRow?.value ?? 0,
    page: query.page,
    pageSize: query.pageSize
  };
}

/** 行级配置优先；行级为空时继承文档级（选用表级） */
function pickNumber(rowValue: unknown, setValue: unknown): number | null {
  const value = rowValue === null || rowValue === undefined ? setValue : rowValue;
  return value === null || value === undefined ? null : Number(value);
}

function pickMode(rowValue: unknown, setValue: unknown): "EQUIVALENT" | "LAYERED" | null {
  const value = rowValue === null || rowValue === undefined ? setValue : rowValue;
  return value === "EQUIVALENT" || value === "LAYERED" ? value : null;
}
