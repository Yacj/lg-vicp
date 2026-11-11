import { customerName } from "../../shared/customer-display.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  asyncTasks,
  aiConversations,
  knowledgeDocuments,
  productSpecs,
  projects,
  reportSnapshots,
  reportTemplates,
  reports,
  users,
  schemeDocuments,
  thermalCalcRecords,
  thermalCandidateSelections,
  thermalStandardLimits,
  type ReportTemplateSection
} from "../../db/schema.js";
import { QUEUE_NAMES } from "../../queues/queues.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { NotFoundError } from "../../shared/errors.js";
import { getPagination } from "../../shared/pagination.js";
import { ReportError } from "../../shared/report-errors.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { publishedReferenceConditions, effectiveRangeConditions } from "../construction/construction-structure.service.js";
import { loadReportEnterprise } from "../company/company.service.js";
import { listPublishedProductParameters } from "../masterdata/md-read.service.js";
import { listPublishedNodesWithLinks } from "../nodes/node.service.js";
import { assertReportProjectRequirement } from "./report-access.js";
import {
  applyReportSettingsToSections,
  DEFAULT_REPORT_SETTINGS,
  loadReportSettingsValues,
  loadReportBranding,
  type ReportSettingsValues
} from "./report-settings.service.js";
import { toTemplateDto } from "./report-template.service.js";
import { resolveReportType, templateBackedReportTypeCodes, type ReportTypeDefinition } from "./report-types.js";
import { currentAuthorizedReportType, hasReportAuthorization, solutionReportError, type ReportAuthorizationInput } from "../ai/report-authorization.js";
import { buildSolutionReportTitle } from "./solution-report-title.js";

export const isFormalSolutionReportType = (code?: string) => code === "technical_scheme" || code === "project_brief";

/**
 * 模板报告数据快照组装与报告创建：
 * - 普通调用按 reportType 自动选用内部预置模板；templateId 仅兼容旧接口。
 * - 数值只来自已确认候选（thermal_candidate_selections）与计算记录（thermal_calc_records）的冻结快照，
 *   不向 AI 索要数值、不重新计算；
 * - 企业名称/Logo/简介来自普通 CompanyProfile，生成时点冻结进 dataJson；
 * - 标准限值/节点/施工验收引用等静态章节来自 PUBLISHED + 生效中读取，在生成时点冻结进 dataJson；
 * - 报告设置在生成时点冻结，历史报告不随后台设置漂移；Worker 只做确定性渲染。
 */

export interface TemplateReportInput {
  /** 仅由服务端从当前授权用户读取；不接受外部提交。 */
  generatedByName?: string | null;
  reportType?: string;
  projectId?: string | null;
  conversationId?: string | null;
  selectionId?: string;
  /** 兼容旧接口：显式指定内部模板。普通业务不传。 */
  templateId?: string;
  /** 数据生效时点（默认当前时间），用于已发布数据生效窗判定 */
  asOfDate?: Date;
  settings?: ReportSettingsValues;
  /** 对话确认快照覆盖：无项目时仍可生成，Worker 只读冻结数据 */
  contextOverlay?: Record<string, unknown>;
  /** 仅后端已授权方案入口提供，工程内容只来自不可变SolutionSnapshot。 */
  solutionDocumentModel?: ReturnType<typeof import("../ai/solution-document-model.js").toSolutionDocumentModel>;
  /** 仅本轮服务端上下文；外部请求不得传入授权对象或DocumentModel。 */
  solutionAuthorization?: ReportAuthorizationInput;
  solutionSnapshotId?: string;
  /** 报告名称：客户可改；不传则按规则生成或回落到封面标题。 */
  title?: string | null;
}

async function resolvePublishedTemplate(
  app: FastifyInstance,
  input: { templateId?: string; templateCode?: string | null; asOfDate: Date }
) {
  if (input.templateId) {
    const [row] = await app.db.select().from(reportTemplates)
      .where(and(
        eq(reportTemplates.id, input.templateId),
        ...publishedReferenceConditions(reportTemplates, input.asOfDate)
      )).limit(1);
    return row ?? null;
  }
  if (input.templateCode) {
    const [row] = await app.db.select().from(reportTemplates)
      .where(and(
        eq(reportTemplates.code, input.templateCode),
        ...publishedReferenceConditions(reportTemplates, input.asOfDate)
      ))
      .orderBy(desc(reportTemplates.version)).limit(1);
    return row ?? null;
  }
  return null;
}

/** 快照组装（只读，不落库）：返回 dataJson 与模板版本信息 */
export async function assembleReportSnapshot(app: FastifyInstance, input: TemplateReportInput) {
  const asOfDate = input.asOfDate ?? new Date();
  const typeDef: ReportTypeDefinition | null = input.reportType ? resolveReportType(input.reportType) : null;
  const settings = input.settings ?? DEFAULT_REPORT_SETTINGS;
  const projectId = input.projectId ?? null;
  if (isFormalSolutionReportType(input.reportType) && !input.solutionDocumentModel)
    solutionReportError("SOLUTION_SNAPSHOT_REQUIRED", "正式方案报告必须使用已确认的方案快照。");

  if (typeDef) {
    assertReportProjectRequirement({ requiresProject: typeDef.requiresProject, projectId });
  }

  if (input.solutionDocumentModel) {
    const model = structuredClone(input.solutionDocumentModel);
    const template = await resolvePublishedTemplate(app, { templateCode: typeDef?.templateCode, asOfDate });
    if (!template) throw new ReportError("REPORT_TEMPLATE_NOT_PUBLISHED");
    const sections = applyReportSettingsToSections((template.sectionsJson ?? []) as ReportTemplateSection[], settings);
    const branding = await loadReportBranding(app);
    const dataJson = { title: input.title || settings.coverTitle || template.name, generatedAt: new Date().toISOString(), asOfDate: asOfDate.toISOString(),
      reportType: typeDef?.code, generatedByName: input.generatedByName ?? null, settings: structuredClone(settings), branding, template: { id: template.id, code: template.code, version: template.version, name: template.name, sections },
      solutionSnapshotId: model.solutionSnapshotId, outputPolicy: "SOLUTION_PDF_V1", documentModel: model, project: model.project,
      selection: { query: model.queryState, candidate: model.solutions, selectedById: model.confirmedBy, createdAt: model.confirmedAt },
      construction: model.solutions, candidates: { final: model.solutions, alternatives: model.alternatives },
      thermal: model.solutions.map(solution => ({ candidateId: solution.candidateId, sourceType: solution.sourceType,
        kValue: solution.kValue, productThermalResistance: solution.productThermalResistance, totalThermalResistance: solution.totalThermalResistance,
        thicknessMm: solution.thicknessMm, calculationId: solution.calculationId })),
      comparison: model.comparison, sources: model.referencePages, referencePages: model.referencePages,
      requirements: model.requirements, warnings: model.warnings,
      disclaimerText: sections.find(section => section.key === "disclaimer" && section.sourceType === "TEXT")?.content ?? null };
    return { dataJson, template, asOfDate };
  }

  const project = projectId
    ? (await app.db.select().from(projects)
        .where(and(eq(projects.id, projectId), isNull(projects.deletedAt))).limit(1))[0] ?? null
    : null;
  if (projectId && !project) throw new NotFoundError("项目不存在");

  let selection = input.selectionId
    ? (await app.db.select().from(thermalCandidateSelections)
        .where(eq(thermalCandidateSelections.id, input.selectionId)).limit(1))[0] ?? null
    : null;
  if (input.selectionId && !selection) throw new ReportError("REPORT_SELECTION_NOT_FOUND");
  if (selection && projectId && selection.projectId !== projectId) {
    throw new ReportError("REPORT_SELECTION_PROJECT_MISMATCH");
  }
  if (!selection && typeDef?.needsSelection && projectId) {
    const [latest] = await app.db.select().from(thermalCandidateSelections)
      .where(eq(thermalCandidateSelections.projectId, projectId))
      .orderBy(desc(thermalCandidateSelections.createdAt)).limit(1);
    selection = latest ?? null;
  }

  const template = await resolvePublishedTemplate(app, {
    templateId: input.templateId,
    templateCode: typeDef?.templateCode,
    asOfDate
  });
  if (!template) throw new ReportError("REPORT_TEMPLATE_NOT_PUBLISHED");
  if (typeDef?.requiresProject && !projectId) {
    throw new ReportError("REPORT_PROJECT_REQUIRED");
  }
  if (!typeDef && template.requiresProject && !projectId) {
    throw new ReportError("REPORT_PROJECT_REQUIRED");
  }

  const candidate = ((selection?.candidateJson ?? {}) as Record<string, any>);
  const scheme = (candidate.scheme ?? {}) as Record<string, any>;
  const system = (candidate.system ?? {}) as Record<string, any>;
  const productSpec = (candidate.productSpec ?? {}) as Record<string, any>;
  const query = ((selection?.queryJson ?? {}) as Record<string, any>);

  // 热工计算记录：与确认候选同一 requestId 且属于本项目的记录（查表模式可能无记录，允许为空）
  const calcRecords = selection?.requestId && projectId
    ? await app.db.select().from(thermalCalcRecords)
        .where(and(
          eq(thermalCalcRecords.requestId, selection.requestId),
          eq(thermalCalcRecords.projectId, projectId)
        ))
        .orderBy(asc(thermalCalcRecords.createdAt))
    : [];

  // 企业介绍 / 封面 Logo：优先 CompanyProfile（普通企业信息），生成时点冻结，历史报告不漂移
  const enterprise = await loadReportEnterprise(app);
  const [publishedSpec] = productSpec?.id
    ? await app.db.select().from(productSpecs)
        .where(and(
          eq(productSpecs.id, String(productSpec.id)),
          ...publishedReferenceConditions(productSpecs, asOfDate)
        )).limit(1)
    : [];
  const productParameters = productSpec?.id
    ? await listPublishedProductParameters(app.db, { specId: String(productSpec.id) })
    : [];

  // 引用标准与地区限值章节：按查询条件中的地区（regionCode）取已发布且生效中的限值（最新版本）
  const regionCode = typeof query.regionCode === "string" ? query.regionCode : undefined;
  const [standardLimit] = regionCode
    ? await app.db.select().from(thermalStandardLimits)
        .where(and(
          eq(thermalStandardLimits.regionCode, regionCode),
          ...publishedReferenceConditions(thermalStandardLimits, asOfDate)
        ))
        .orderBy(desc(thermalStandardLimits.version)).limit(1)
    : [];

  // 节点图库章节：选中保温系统的已发布且生效中节点（含已发布方案关联）
  const nodes = system?.id
    ? await listPublishedNodesWithLinks(app.db, { systemId: String(system.id) })
    : [];

  // 施工验收章节：选中方案挂接的已发布知识文档引用（正文内容以来源引用呈现，无引用时章节标注待补充）
  const schemeId = scheme?.id ? String(scheme.id) : undefined;
  const acceptanceDocs = schemeId
    ? await app.db.select().from(schemeDocuments)
        .where(and(
          eq(schemeDocuments.targetType, "SCHEME"),
          eq(schemeDocuments.targetId, schemeId),
          ...effectiveRangeConditions(schemeDocuments, asOfDate)
        ))
        .orderBy(asc(schemeDocuments.updatedAt))
    : [];
  const knowledgeDocumentIds = [...new Set(
    acceptanceDocs.map((doc) => doc.knowledgeDocumentId).filter((id): id is string => Boolean(id))
  )];
  const knowledgeDocs = knowledgeDocumentIds.length > 0
    ? await app.db.select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title })
        .from(knowledgeDocuments).where(inArray(knowledgeDocuments.id, knowledgeDocumentIds))
    : [];
  const acceptance = acceptanceDocs.map((doc) => ({
    ...doc,
    documentTitle: doc.knowledgeDocumentId
      ? knowledgeDocs.find((item) => item.id === doc.knowledgeDocumentId)?.title ?? null
      : null
  }));

  // 来源章节：聚合候选证据/计算记录/标准限值/节点/施工验收引用的来源条目（不吞掉来源与页码）
  const sources: Array<Record<string, unknown>> = [];
  if (candidate.evidence && typeof candidate.evidence === "object") {
    sources.push({
      type: "candidate",
      source: (candidate.evidence as Record<string, unknown>).source ?? null,
      ref: (candidate.evidence as Record<string, unknown>).ref ?? null,
      note: "用户确认的候选方案证据（行/集/方案版本见候选章节）"
    });
  }
  for (const record of calcRecords) {
    const rule = (record.ruleJson ?? {}) as Record<string, unknown>;
    const standard = (record.standardJson ?? {}) as Record<string, unknown>;
    sources.push({
      type: "calc",
      calcId: record.id,
      mode: record.mode,
      rule: rule.evidenceSource ?? rule.name ?? null,
      ruleRef: rule.evidenceRef ?? null,
      standard: standard.evidenceSource ?? standard.basisName ?? null,
      standardRef: standard.clauseRef ?? null,
      createdAt: record.createdAt
    });
  }
  if (standardLimit) {
    sources.push({
      type: "standard",
      source: standardLimit.evidenceSource ?? standardLimit.basisName,
      ref: standardLimit.clauseRef,
      evidenceLevel: standardLimit.evidenceLevel,
      basisCode: standardLimit.basisCode,
      limitKValue: standardLimit.limitKValue,
      version: standardLimit.version
    });
  }
  for (const node of nodes) {
    sources.push({
      type: "node",
      nodeId: node.id,
      nodeCode: node.code,
      source: node.evidenceSource,
      ref: node.evidenceRef,
      evidenceLevel: node.evidenceLevel,
      atlasPage: node.atlasPage
    });
  }
  for (const doc of acceptanceDocs) {
    sources.push({
      type: "acceptance",
      source: doc.evidenceSource,
      ref: doc.evidenceRef,
      evidenceLevel: doc.evidenceLevel,
      atlasPage: doc.atlasPage,
      knowledgeDocumentId: doc.knowledgeDocumentId
    });
  }

  // 免责声明与章节：按生成时点的报告设置裁剪（冻结进快照，历史不漂移）
  const rawSections = (template.sectionsJson ?? []) as ReportTemplateSection[];
  const sections = applyReportSettingsToSections(rawSections, settings);
  const disclaimerSection = sections.find((section) => section.key === "disclaimer" && section.sourceType === "TEXT");
  const disclaimerText = disclaimerSection?.content?.trim() || null;
  const title = input.title
    || settings.coverTitle
    || (project ? `${template.name}（${project.name}）` : template.name);

  const dataJson = {
    title,
    generatedByName: input.generatedByName ?? null,
    generatedAt: new Date().toISOString(),
    asOfDate: asOfDate.toISOString(),
    reportType: typeDef?.code ?? input.reportType ?? "TEMPLATE",
    settings: {
      ...settings,
      companyLogoFileId: enterprise?.logoFileId ?? null
    },
    template: {
      id: template.id,
      code: template.code,
      version: template.version,
      name: template.name,
      sections
    },
    project: project
      ? {
        id: project.id,
        name: project.name,
        description: project.description,
        region: project.region,
        buildingType: project.buildingType,
        visibility: project.visibility,
        status: project.status,
        createdAt: project.createdAt
      }
      : null,
    enterprise,
    productSpec: publishedSpec ?? null,
    productParameters,
    standardLimit,
    selection: selection
      ? {
        id: selection.id,
        query: selection.queryJson,
        candidate: selection.candidateJson,
        selectionReason: selection.selectionReason,
        selectedById: selection.selectedById,
        createdAt: selection.createdAt
      }
      : null,
    calcRecords,
    nodes,
    acceptance,
    sources,
    disclaimerText,
    conversationContext: input.contextOverlay ?? null,
    referencePages: Array.isArray(input.contextOverlay?.referencePages) ? input.contextOverlay.referencePages : []
  };

  return { dataJson, template, asOfDate };
}

/** 生成模板报告：快照组装 -> reports + report_snapshots 同事务落库 -> 投递生成队列 */
export async function generateTemplateReport(
  app: FastifyInstance, request: FastifyRequest, actor: AuthUser, input: TemplateReportInput
) {
  const storedType = input.reportType ?? "TEMPLATE";
  const formal = isFormalSolutionReportType(storedType);
  if (formal && (!input.conversationId || !hasReportAuthorization({ ...input.solutionAuthorization,
    user: actor, conversation: { id: input.conversationId } })))
    solutionReportError("REPORT_AUTHORIZATION_REQUIRED", "正式方案报告需要本轮明确授权及本人有效会话。");
  const authorizedType = currentAuthorizedReportType(input.solutionAuthorization ?? {});
  const normalizedAuthorizedType = authorizedType && ["energy_design", "design_note", "TEMPLATE"].includes(authorizedType) ? "technical_scheme" : authorizedType;
  if (formal && normalizedAuthorizedType && normalizedAuthorizedType !== storedType)
    solutionReportError("REPORT_TYPE_NOT_AUTHORIZED", "本轮授权的报告类型与请求不一致，请重新选择报告类型。");
  const [generator] = await app.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, actor.id)).limit(1);
  input = { ...input, generatedByName: customerName(generator?.displayName) };
  const settings = input.settings ?? await loadReportSettingsValues(app);
  const legacy = formal ? null : await assembleReportSnapshot(app, { ...input, settings });

  const result = await app.db.transaction(async (tx) => {
    let assembled = legacy;
    let solutionSnapshotId: string | null = null;
    if (formal) {
      // 与方案Confirm/修订共用会话锁，防止确认状态在验证与入队记录提交间变化。
      await tx.select({ id: aiConversations.id }).from(aiConversations)
        .where(eq(aiConversations.id, input.conversationId!)).for("update");
      const txApp = Object.create(app) as FastifyInstance;
      Object.defineProperty(txApp, "db", { value: tx });
      const { loadConfirmedSolutionDocument } = await import("../ai/confirmed-solution-document.service.js");
      const model = await loadConfirmedSolutionDocument({ app: txApp, request, user: actor,
        conversation: { id: input.conversationId!, projectId: input.projectId ?? null } }, input.solutionSnapshotId);
      solutionSnapshotId = model.solutionSnapshotId;
      /**
       * 客户没改名字时才按规则生成；规则只用快照里的已确认事实（项目名、城市、部位、体系），
       * 不用当前会话的最新状态，避免报告名和报告正文对不上。
       */
      if (!input.title) {
        const requirements = (model.requirements ?? {}) as { regionCode?: string, buildingType?: string, applicationPart?: string };
        input = { ...input, title: buildSolutionReportTitle({
          projectName: (model.project as { name?: string } | null)?.name ?? null,
          regionCode: requirements.regionCode ?? null,
          buildingType: requirements.buildingType ?? null,
          applicationPart: requirements.applicationPart ?? null,
          systemNames: model.solutions.map(solution => solution.systemName)
        }) };
      }
      const [existing] = await tx.select({ report: reports }).from(reports)
        .innerJoin(reportSnapshots, eq(reportSnapshots.reportId, reports.id))
        .where(and(eq(reports.conversationId, input.conversationId!), eq(reports.createdById, actor.id),
          eq(reports.reportType, storedType), isNull(reports.deletedAt), ne(reports.status, "CANCELLED"),
          input.projectId ? eq(reports.projectId, input.projectId) : isNull(reports.projectId),
          sql`${reportSnapshots.dataJson}->>'solutionSnapshotId' = ${solutionSnapshotId}`))
        .orderBy(desc(reports.createdAt)).limit(1);
      if (existing) {
        const [task] = await tx.select().from(asyncTasks).where(and(eq(asyncTasks.businessType, "report"),
          eq(asyncTasks.businessId, existing.report.id))).orderBy(desc(asyncTasks.createdAt)).limit(1);
        if (!task) solutionReportError("REPORT_TASK_MISSING", "已有报告缺少任务记录，请联系管理员。");
        return { report: existing.report, task, reused: true, solutionSnapshotId, template: null };
      }
      assembled = await assembleReportSnapshot(txApp, { ...input, settings, solutionDocumentModel: model });
    }
    const { dataJson, template, asOfDate } = assembled!;
    const [report] = await tx.insert(reports).values({
      projectId: input.projectId ?? null,
      conversationId: input.conversationId ?? null,
      reportType: storedType,
      /**
       * 正式报告正文在快照里，但报告列表是按 contentJson.title 显示名称的；
       * 以前这里写 null，客户看到的就永远是类型名「保温系统方案报告」，
       * 分不清哪份是哪份。名称单独落到 contentJson，列表与正文才有可能不一致。
       */
      contentJson: { title: String(dataJson.title ?? "") },
      status: "QUEUED",
      templateVersion: String(template.version),
      createdById: actor.id
    }).returning();
    await tx.insert(reportSnapshots).values({
      reportId: report!.id,
      templateId: template.id,
      templateVersion: template.version,
      asOfDate,
      dataJson,
      generatedById: actor.id
    });
    const [task] = await tx.insert(asyncTasks).values({
      queueName: QUEUE_NAMES.REPORT_GENERATION,
      jobType: "generate_report",
      businessType: "report",
      businessId: report!.id,
      payload: { reportId: report!.id }
    }).returning();
    await writeAuditLog({
      db: tx, request, actor, projectId: input.projectId ?? undefined,
      action: AUDIT_ACTIONS.REPORT_SNAPSHOT_CREATED, targetType: "report", targetId: report!.id,
      afterJson: {
        reportId: report!.id,
        reportType: storedType,
        templateId: template.id,
        templateCode: template.code,
        templateVersion: template.version,
        selectionId: input.selectionId ?? null,
        asOfDate: asOfDate.toISOString(),
        taskId: task!.id
      }
    });
    return { report: report!, task: task!, reused: false, solutionSnapshotId, template };
  });

  // 复用未投递的QUEUED任务仍使用稳定taskId，可恢复提交后进程退出的窗口。
  const shouldEnqueue = !result.reused || result.report.status === "QUEUED" && !result.task.bullJobId;
  if (shouldEnqueue) {
  try {
    const job = await app.queues.reportGeneration.add(
      "generate_report",
      { taskId: result.task.id, reportId: result.report.id },
      { jobId: result.task.id }
    );
    await app.db.update(asyncTasks).set({ bullJobId: String(job.id), updatedAt: new Date() })
      .where(eq(asyncTasks.id, result.task.id)).catch(() => app.log?.warn({ taskId: result.task.id, errorCode: "REPORT_QUEUE_TRACKING_FAILED" }, "报告已入队，队列标识回写失败"));
  } catch (error) {
    await app.db.update(reports).set({ status: "FAILED", errorMessage: "报告任务投递失败", updatedAt: new Date() })
      .where(and(eq(reports.id, result.report.id), eq(reports.status, "QUEUED")));
    await app.db.update(asyncTasks).set({ status: "FAILED", errorMessage: "报告任务投递失败", updatedAt: new Date() })
      .where(and(eq(asyncTasks.id, result.task.id), eq(asyncTasks.status, "QUEUED")));
    solutionReportError("REPORT_QUEUE_UNAVAILABLE", "报告任务投递失败，请检查队列连接后按原快照重试。");
  }
  }

  return { report: result.report, taskId: result.task.id, template: result.template ? toTemplateDto(result.template) : null,
    solutionSnapshotId: result.solutionSnapshotId, reused: result.reused };
}

/** 读取报告快照（历史报告完整还原数据源） */
export async function getReportSnapshot(app: FastifyInstance, reportId: string) {
  const [snapshot] = await app.db.select().from(reportSnapshots)
    .where(eq(reportSnapshots.reportId, reportId)).limit(1);
  if (!snapshot) throw new ReportError("REPORT_SNAPSHOT_NOT_FOUND");
  return snapshot;
}

/** 模板报告列表（平台端）：按项目过滤，含历史 TEMPLATE 与预置模板类报告类型 */
export async function listTemplateReports(
  app: FastifyInstance,
  query: { page: number; pageSize: number; projectId: string; status?: string; publishedOnly?: boolean }
) {
  const { skip, take } = getPagination(query.page, query.pageSize);
  const conditions = and(
    eq(reports.projectId, query.projectId),
    inArray(reports.reportType, templateBackedReportTypeCodes()),
    isNull(reports.deletedAt),
    // 项目可见但非项目管理者：只列已显式发布的报告，草稿与未发布内容不外泄。
    query.publishedOnly ? isNotNull(reports.publishedAt) : undefined,
    query.status ? eq(reports.status, query.status as never) : undefined
  );
  const [items, [totalRow]] = await Promise.all([
    app.db.select().from(reports).where(conditions)
      .orderBy(desc(reports.createdAt)).offset(skip).limit(take),
    app.db.select({ value: count() }).from(reports).where(conditions)
  ]);
  return { items, total: totalRow?.value ?? 0, page: query.page, pageSize: query.pageSize };
}
