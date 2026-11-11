import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { DbExecutor } from "../../db/client.js";
import type { AuthUser } from "../../shared/auth-user.js";
import { AUDIT_ACTIONS } from "../../shared/constants.js";
import { env } from "../../config/env.js";
import { ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError } from "../../shared/errors.js";
import {
  files,
  knowledgeAliases,
  knowledgeCategories,
  knowledgeChunkEdits,
  knowledgeChunkTerms,
  knowledgeChunks,
  knowledgeDocumentAssets,
  knowledgeDocumentVersions,
  knowledgeDocuments,
  knowledgePageMappings,
  knowledgePages,
  knowledgeSections,
  knowledgeTocItems,
  parsingJobs,
  thermalReferenceRows,
  thermalReferenceSets
} from "../../db/schema.js";
import { toInsertBatches } from "../../db/batch-insert.js";
import { writeAuditLog } from "../audit-logs/audit-log.service.js";
import { isKnowledgeErrorCode, KnowledgeError } from "../../shared/knowledge-errors.js";
import { assertVersionPublishable, bindVersionAsset, type KnowledgeAssetRole } from "./knowledge-original.service.js";
import {
  collectKnowledgeVersionReadiness,
  deriveKnowledgeVersionReadiness,
  summarizePageReadiness,
  toReadinessLogContext,
  type KnowledgePageReadinessFacts,
  type KnowledgeVersionReadiness
} from "./knowledge-readiness.js";
import { assertNoDuplicateSha256 } from "./knowledge-ingest.service.js";
import { extractAnchors, extractKeywords } from "./knowledge-chunking.js";
import { normalizeSearchText } from "./knowledge.normalize.js";
import { mapKnowledgeUserStatus, type KnowledgeUserStatus } from "./knowledge-user-status.js";
import { assertKnowledgeVersionEditable, isKnowledgeVersionEditable } from "./knowledge-version-guard.js";
import { readPageRecognitionMeta } from "../../shared/page-recognition.js";
import { getPageImageDownloadName } from "./knowledge-page-image.js";

/**
 * 知识库管理服务：分类、文档、版本（上传/解析/审核/发布/停用/版本替代）、
 * 别名词典与解析任务。版本状态机：
 * DRAFT -> APPROVED -> PUBLISHED <-> DISABLED；重新启用保留正文与版本号，内容修改仍建新草稿。
 */

export type KnowledgeDocType =
  | "SPECIFICATION" | "DETAIL_ATLAS" | "STANDARD" | "APPLICATION_GUIDE"
  | "MATERIAL_COMPARISON" | "COMPANY_PROFILE" | "THERMAL_FORMULA" | "OTHER";

export type KnowledgeEvidenceLevel = "A" | "B" | "C";
export type KnowledgeTermType = "KEYWORD" | "SYNONYM" | "ENTITY" | "CLAUSE_NO";
export type KnowledgeChunkContentType =
  | "PARAGRAPH" | "TITLE" | "SECTION" | "CLAUSE" | "TABLE" | "NOTE" | "FORMULA" | "IMAGE_CAPTION";
export type ParsingJobStatus = "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "OCR_REQUIRED";

export type KnowledgeDocumentHealthStatus = "NEEDS_ACTION" | "READY" | "BROWSE_ONLY" | "PUBLISHED" | "PENDING_REVIEW";
export type KnowledgeAiAvailabilityStatus = "AVAILABLE" | "BROWSE_ONLY" | "UNAVAILABLE";

export interface ListDocumentsQuery {
  page: number;
  pageSize: number;
  status?: string;
  docType?: string;
  categoryId?: string;
  keyword?: string;
  healthStatus?: KnowledgeDocumentHealthStatus;
  userStatus?: KnowledgeUserStatus;
}

interface DocumentHealthInput {
  version: {
    status: string;
    parseStatus: string;
    pipelineStatus: string;
    usageMode: string;
    fileId: string | null;
  } | null;
  assetRoles: string[];
  /** 统一 readiness（传统文件链 / 页面驱动链双判定）；null 表示版本缺失 */
  readiness: KnowledgeVersionReadiness | null;
}

/**
 * 文档健康状态：直接消费统一 readiness，不再单独判断 ORIGINAL / parseStatus。
 * 页面驱动知识（完整页面 PNG/ZIP）没有 ORIGINAL 不是 blocker，健康状态只反映
 * 页面数量 / 缺图 / 识别中 / 待确认 / 失败 / 分块 / 发布状态。
 */
export function deriveDocumentHealth(input: DocumentHealthInput) {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const version = input.version;
  const readiness = input.readiness;

  if (!version || !readiness) {
    blockers.push("尚未创建版本");
  } else {
    if (readiness.pageCount === 0) blockers.push("尚未上传资料页面");
    // 与发布 API 同源：只消费 PUBLISH 作用域 blocker
    for (const blocker of readiness.publishBlockers) {
      if (!blockers.includes(blocker.message)) blockers.push(blocker.message);
    }
    if (readiness.pagesMissingImageCount > 0) {
      warnings.push(`有 ${readiness.pagesMissingImageCount} 页缺少页面图片`);
    }
    if (readiness.unconfirmedRecognitionPageCount > 0) {
      warnings.push(`有 ${readiness.unconfirmedRecognitionPageCount} 页视觉识别尚未确认（CONFIRMED）`);
    }
    if (version.usageMode === "AI_ENABLED" && readiness.hasFormalKnowledgeSource && (readiness.chunkCount ?? 0) === 0) {
      warnings.push("尚未生成可检索内容");
    }
    if (version.status === "DRAFT" && readiness.reviewReady) warnings.push("内容已就绪，等待审核");
    if (version.status === "APPROVED") warnings.push("版本已审核，等待发布");
  }

  const aiAvailabilityStatus: KnowledgeAiAvailabilityStatus = version?.usageMode === "BROWSE_ONLY"
    ? "BROWSE_ONLY"
    : readiness?.aiReady ? "AVAILABLE" : "UNAVAILABLE";

  let healthStatus: KnowledgeDocumentHealthStatus;
  if (blockers.length > 0) healthStatus = "NEEDS_ACTION";
  else if (version?.status === "PUBLISHED") healthStatus = "PUBLISHED";
  else if (version?.usageMode === "BROWSE_ONLY") healthStatus = "BROWSE_ONLY";
  else if ((version?.status === "DRAFT" && readiness?.reviewReady) || version?.status === "APPROVED") healthStatus = "PENDING_REVIEW";
  else healthStatus = "READY";

  return {
    healthStatus,
    aiAvailabilityStatus,
    healthBlockers: blockers,
    healthWarnings: warnings,
  };
}

/** 由版本行 + 资产角色 + 页面事实派生统一 readiness（列表/详情共用，不写第二套判定） */
function deriveReadinessFromListFacts(
  version: {
    usageMode: string;
    parseStatus: string;
    fileId: string | null;
  },
  assetRoles: string[],
  pageFacts: KnowledgePageReadinessFacts
): KnowledgeVersionReadiness {
  return deriveKnowledgeVersionReadiness(
    {
      usageMode: version.usageMode,
      parseStatus: version.parseStatus,
      hasOriginalAsset: assetRoles.includes("ORIGINAL") || Boolean(version.fileId),
      hasSearchSourceAsset: assetRoles.includes("SEARCH_SOURCE")
    },
    pageFacts
  );
}

function safeExtension(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase().replace(/[^a-z0-9.]/g, "");
  return extension.slice(0, 12);
}

async function requireDocument(app: FastifyInstance, id: string) {
  const [document] = await app.db.select().from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.id, id), isNull(knowledgeDocuments.deletedAt))).limit(1);
  if (!document) throw new NotFoundError("知识文档不存在");
  return document;
}

async function requireVersion(app: FastifyInstance, versionId: string) {
  const [version] = await app.db.select().from(knowledgeDocumentVersions)
    .where(eq(knowledgeDocumentVersions.id, versionId)).limit(1);
  if (!version) throw new NotFoundError("文档版本不存在");
  return version;
}

/** 加载未删除的文件中心文件（knowledge-workflow 编排层复用） */
export async function requireActiveFile(app: FastifyInstance, fileId: string) {
  const [file] = await app.db.select().from(files)
    .where(and(eq(files.id, fileId), isNull(files.deletedAt))).limit(1);
  if (!file) throw new NotFoundError("文件不存在");
  return file;
}

export async function nextVersionNumber(db: DbExecutor, documentId: string): Promise<number> {
  const [row] = await db.select({ max: sql<number>`coalesce(max(${knowledgeDocumentVersions.version}), 0)` })
    .from(knowledgeDocumentVersions).where(eq(knowledgeDocumentVersions.documentId, documentId));
  return (row?.max ?? 0) + 1;
}

// ---------------------------------------------------------------- 分类

export async function listCategories(app: FastifyInstance) {
  return app.db.select().from(knowledgeCategories)
    .where(eq(knowledgeCategories.enabled, true)).orderBy(knowledgeCategories.sortOrder);
}

export async function createCategory(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  input: { name: string; code: string; parentId?: string; sortOrder?: number; description?: string }
) {
  const category = await app.db.transaction(async (tx) => {
    const [created] = await tx.insert(knowledgeCategories).values({
      name: input.name,
      code: input.code,
      parentId: input.parentId,
      sortOrder: input.sortOrder ?? 0,
      description: input.description
    }).onConflictDoNothing().returning();
    if (!created) throw new ConflictError("分类编码已存在");
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CATEGORY_CREATED, targetType: "knowledge_category", targetId: created.id,
      afterJson: { name: created.name, code: created.code }
    });
    return created;
  });
  return category;
}

export async function updateCategory(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: { name?: string; code?: string; parentId?: string | null; sortOrder?: number; enabled?: boolean; description?: string | null }
) {
  const [existing] = await app.db.select().from(knowledgeCategories).where(eq(knowledgeCategories.id, id)).limit(1);
  if (!existing) throw new NotFoundError("知识分类不存在");
  return app.db.transaction(async (tx) => {
    const [updated] = await tx.update(knowledgeCategories).set({
      name: input.name ?? existing.name,
      code: input.code ?? existing.code,
      parentId: input.parentId === undefined ? existing.parentId : input.parentId,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      enabled: input.enabled ?? existing.enabled,
      description: input.description === undefined ? existing.description : input.description,
      updatedAt: new Date()
    }).where(eq(knowledgeCategories.id, id)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CATEGORY_UPDATED, targetType: "knowledge_category", targetId: id,
      beforeJson: existing, afterJson: updated
    });
    return updated!;
  });
}

export async function deleteCategory(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string) {
  const [existing] = await app.db.select().from(knowledgeCategories).where(eq(knowledgeCategories.id, id)).limit(1);
  if (!existing) throw new NotFoundError("知识分类不存在");
  const [used] = await app.db.select({ value: count() }).from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.categoryId, id), isNull(knowledgeDocuments.deletedAt)));
  if ((used?.value ?? 0) > 0) throw new ConflictError("该分类下存在知识文档，不能删除");
  await app.db.transaction(async (tx) => {
    await tx.delete(knowledgeCategories).where(eq(knowledgeCategories.id, id));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CATEGORY_DELETED, targetType: "knowledge_category", targetId: id,
      beforeJson: existing
    });
  });
  return { message: "知识分类已删除" };
}

// ---------------------------------------------------------------- 文档

export async function listDocuments(app: FastifyInstance, query: ListDocumentsQuery) {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));
  const where = and(
    isNull(knowledgeDocuments.deletedAt),
    query.status ? eq(knowledgeDocuments.status, query.status as "ACTIVE" | "DISABLED") : undefined,
    query.docType ? eq(knowledgeDocuments.docType, query.docType as KnowledgeDocType) : undefined,
    query.categoryId ? eq(knowledgeDocuments.categoryId, query.categoryId) : undefined,
    query.keyword ? sql`(${knowledgeDocuments.title} ilike ${`%${query.keyword}%`} or ${knowledgeDocuments.docNumber} ilike ${`%${query.keyword}%`} or ${knowledgeDocuments.sourceOrg} ilike ${`%${query.keyword}%`})` : undefined
  );
  // 健康/用户态看 workingVersion（最新非 DISABLED），publishedVersionId 仍是 documents.currentVersionId。
  const baseItems = await app.db.select({
    id: knowledgeDocuments.id,
    title: knowledgeDocuments.title,
    docNumber: knowledgeDocuments.docNumber,
    docType: knowledgeDocuments.docType,
    sourceOrg: knowledgeDocuments.sourceOrg,
    issueDate: knowledgeDocuments.issueDate,
    effectiveDate: knowledgeDocuments.effectiveDate,
    evidenceLevel: knowledgeDocuments.evidenceLevel,
    allowedPurposes: knowledgeDocuments.allowedPurposes,
    categoryId: knowledgeDocuments.categoryId,
    status: knowledgeDocuments.status,
    currentVersionId: knowledgeDocuments.currentVersionId,
    createdAt: knowledgeDocuments.createdAt,
    updatedAt: knowledgeDocuments.updatedAt
  })
    .from(knowledgeDocuments)
    .where(where)
    .orderBy(desc(knowledgeDocuments.updatedAt));

  const documentIds = baseItems.map((item) => item.id);
  const workingRows = documentIds.length > 0
    ? await app.db.select({
      id: knowledgeDocumentVersions.id,
      documentId: knowledgeDocumentVersions.documentId,
      version: knowledgeDocumentVersions.version,
      status: knowledgeDocumentVersions.status,
      parseStatus: knowledgeDocumentVersions.parseStatus,
      pipelineStatus: knowledgeDocumentVersions.pipelineStatus,
      usageMode: knowledgeDocumentVersions.usageMode,
      fileId: knowledgeDocumentVersions.fileId,
      pageCount: knowledgeDocumentVersions.pageCount,
      parser: knowledgeDocumentVersions.parser
    }).from(knowledgeDocumentVersions)
      .where(and(
        inArray(knowledgeDocumentVersions.documentId, documentIds),
        ne(knowledgeDocumentVersions.status, "DISABLED")
      ))
      .orderBy(desc(knowledgeDocumentVersions.version))
    : [];
  const workingByDocument = new Map<string, typeof workingRows[number]>();
  for (const row of workingRows) {
    if (!workingByDocument.has(row.documentId)) workingByDocument.set(row.documentId, row);
  }
  const versionIds = [...workingByDocument.values()].map((item) => item.id);
  const [assetRows, pageRows, chunkRows] = await Promise.all([
    versionIds.length > 0
      ? app.db.select({ versionId: knowledgeDocumentAssets.versionId, role: knowledgeDocumentAssets.role })
        .from(knowledgeDocumentAssets).where(inArray(knowledgeDocumentAssets.versionId, versionIds))
      : Promise.resolve([] as Array<{ versionId: string; role: string }>),
    versionIds.length > 0
      ? app.db.select({
        versionId: knowledgePages.versionId,
        pageImageObjectKey: knowledgePages.pageImageObjectKey,
        // 只抽取判定所需字段，避免列表把整块 metadata / 正文读进内存
        uploadSource: sql<string | null>`${knowledgePages.metadata}->>'uploadSource'`,
        recognitionStatus: sql<string | null>`${knowledgePages.metadata}->>'recognitionStatus'`,
        recognitionRunId: sql<string | null>`${knowledgePages.metadata}->>'recognitionRunId'`,
        hasText: sql<boolean>`coalesce(length(${knowledgePages.parsedText}), 0) > 0`
      })
        .from(knowledgePages).where(and(
          inArray(knowledgePages.versionId, versionIds),
          gte(knowledgePages.pageNumber, 1)
        ))
      : Promise.resolve([] as Array<{
        versionId: string;
        pageImageObjectKey: string | null;
        uploadSource: string | null;
        recognitionStatus: string | null;
        recognitionRunId: string | null;
        hasText: boolean;
      }>),
    versionIds.length > 0
      ? app.db.select({ versionId: knowledgeChunks.versionId })
        .from(knowledgeChunks).where(inArray(knowledgeChunks.versionId, versionIds))
      : Promise.resolve([] as Array<{ versionId: string }>)
  ]);
  const assetMap = new Map<string, string[]>();
  for (const row of assetRows) assetMap.set(row.versionId, [...(assetMap.get(row.versionId) ?? []), row.role]);
  const pageRowsByVersion = new Map<string, Array<Parameters<typeof summarizePageReadiness>[0][number]>>();
  for (const row of pageRows) {
    const list = pageRowsByVersion.get(row.versionId) ?? [];
    list.push(row);
    pageRowsByVersion.set(row.versionId, list);
  }
  const chunkCountMap = new Map<string, number>();
  for (const row of chunkRows) chunkCountMap.set(row.versionId, (chunkCountMap.get(row.versionId) ?? 0) + 1);

  const projected = baseItems.map((item) => {
    const version = workingByDocument.get(item.id) ?? null;
    const assetRoles = version ? assetMap.get(version.id) ?? [] : [];
    const versionPageRows = version ? pageRowsByVersion.get(version.id) ?? [] : [];
    const pageCount = version ? versionPageRows.length || version.pageCount || 0 : 0;
    const chunkCount = version ? chunkCountMap.get(version.id) ?? 0 : 0;
    const readiness = version
      ? deriveReadinessFromListFacts(
        { usageMode: version.usageMode, parseStatus: version.parseStatus, fileId: version.fileId },
        assetRoles,
        summarizePageReadiness(versionPageRows, chunkCount)
      )
      : null;
    const health = deriveDocumentHealth({
      version: version ? {
        status: version.status,
        parseStatus: version.parseStatus,
        pipelineStatus: version.pipelineStatus,
        usageMode: version.usageMode,
        fileId: version.fileId
      } : null,
      assetRoles,
      readiness
    });
    const userStatus = mapKnowledgeUserStatus({
      parseStatus: version?.parseStatus,
      pipelineStatus: version?.pipelineStatus,
      versionStatus: version?.status,
      usageMode: version?.usageMode,
      hasSearchSource: assetRoles.includes("SEARCH_SOURCE")
        || (assetRoles.includes("ORIGINAL") && version?.parseStatus !== "NO_TEXT_LAYER" && version?.parseStatus !== "SEARCH_SOURCE_REQUIRED"),
      pageCount,
      chunkCount,
      offlinePageContentReady: readiness?.offlinePageContentReady === true,
      searchableContentReady: readiness?.searchableContentReady === true
    });
    return {
      ...item,
      publishedVersionId: item.currentVersionId,
      workingVersionId: version?.id ?? null,
      currentVersion: version ? {
        id: version.id,
        version: version.version,
        status: version.status,
        parseStatus: version.parseStatus,
        pipelineStatus: version.pipelineStatus,
        usageMode: version.usageMode,
        fileId: version.fileId,
        pageCount: version.pageCount,
        parser: version.parser
      } : null,
      userStatus,
      ...health
    };
  });
  const coverRows = versionIds.length > 0
    ? await app.db.select({
      versionId: knowledgePages.versionId,
      pageNumber: knowledgePages.pageNumber,
      pageImageObjectKey: knowledgePages.pageImageObjectKey
    }).from(knowledgePages).where(and(
      inArray(knowledgePages.versionId, versionIds),
      gte(knowledgePages.pageNumber, 1),
      isNotNull(knowledgePages.pageImageObjectKey)
    )).orderBy(knowledgePages.pageNumber)
    : [];
  const coverByVersion = new Map<string, string>();
  for (const row of coverRows) {
    if (row.pageImageObjectKey && !coverByVersion.has(row.versionId)) {
      coverByVersion.set(row.versionId, row.pageImageObjectKey);
    }
  }
  const itemsWithCover = await Promise.all(projected.map(async (item) => {
    const objectKey = item.workingVersionId ? coverByVersion.get(item.workingVersionId) : undefined;
    let coverImageUrl: string | null = null;
    if (objectKey) {
      coverImageUrl = await app.storage.createDownloadUrl(objectKey, "cover.png", 3600);
    }
    return { ...item, coverImageUrl };
  }));
  const filtered = itemsWithCover.filter((item) => {
    if (query.healthStatus && item.healthStatus !== query.healthStatus) return false;
    if (query.userStatus && item.userStatus !== query.userStatus) return false;
    return true;
  });
  const skip = (page - 1) * pageSize;
  return { items: filtered.slice(skip, skip + pageSize), total: filtered.length, page, pageSize };
}

/**
 * 在给定事务内创建知识文档与第一个 DRAFT 版本（不建解析任务、不投递队列）。
 * 版本创建与文件上传解耦：`fileId` 可空，空 DRAFT 版本（0 页面 / 0 附件）是合法状态。
 * 供 createDocument（无文件创建）与 createKnowledgeWithFile（有文件创建）共用，避免两套创建逻辑。
 */
export async function insertDocumentWithDraftVersion(
  tx: DbExecutor,
  input: {
    title: string;
    docType?: KnowledgeDocType;
    docNumber?: string | null;
    sourceOrg?: string | null;
    issueDate?: string | null;
    effectiveDate?: string | null;
    evidenceLevel?: KnowledgeEvidenceLevel | null;
    allowedPurposes?: string[];
    categoryId?: string | null;
    /** 版本主文件（原始资料附件）；为空表示空 DRAFT 版本，后续再上传 */
    fileId?: string | null;
    /** 缺省 UPLOAD_PENDING（等待上传原始资料）；已绑定文件时由调用方传 UPLOADED */
    pipelineStatus?: "UPLOAD_PENDING" | "UPLOADED";
    actorId: string;
  }
) {
  const [document] = await tx.insert(knowledgeDocuments).values({
    title: input.title,
    docType: input.docType ?? "OTHER",
    docNumber: input.docNumber ?? undefined,
    sourceOrg: input.sourceOrg ?? undefined,
    issueDate: input.issueDate ?? undefined,
    effectiveDate: input.effectiveDate ?? undefined,
    evidenceLevel: input.evidenceLevel ?? undefined,
    allowedPurposes: input.allowedPurposes ?? [],
    categoryId: input.categoryId ?? undefined,
    status: "ACTIVE",
    createdById: input.actorId
  }).returning();
  const versionNumber = await nextVersionNumber(tx, document!.id);
  const [version] = await tx.insert(knowledgeDocumentVersions).values({
    documentId: document!.id,
    version: versionNumber,
    title: input.title,
    status: "DRAFT",
    parseStatus: "PENDING",
    pipelineStatus: input.pipelineStatus ?? "UPLOAD_PENDING",
    fileId: input.fileId ?? undefined,
    evidenceLevel: input.evidenceLevel ?? undefined,
    createdById: input.actorId
  }).returning();
  return { document: document!, version: version! };
}

/**
 * 创建知识文档（无文件）：同一事务创建文档 + 第一个 DRAFT 版本。
 * 不接收文件、不触发解析、不投递 Worker；原始资料附件与资料页面后续在详情页独立上传。
 */
export async function createDocument(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  input: {
    title: string;
    docType?: KnowledgeDocType;
    docNumber?: string;
    sourceOrg?: string;
    issueDate?: string;
    effectiveDate?: string;
    evidenceLevel?: KnowledgeEvidenceLevel;
    allowedPurposes?: string[];
    categoryId?: string;
  }
) {
  return app.db.transaction(async (tx) => {
    const created = await insertDocumentWithDraftVersion(tx, { ...input, actorId: actor.id });
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_DOC_CREATED, targetType: "knowledge_document", targetId: created.document.id,
      afterJson: { title: created.document.title, docType: created.document.docType, versionId: created.version.id }
    });
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_CREATED, targetType: "knowledge_document_version", targetId: created.version.id,
      afterJson: { documentId: created.document.id, version: created.version.version, triggeredBy: "CREATE_DOCUMENT" }
    });
    return created;
  });
}

export async function updateDocument(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: {
    title?: string;
    docType?: KnowledgeDocType;
    docNumber?: string | null;
    sourceOrg?: string | null;
    issueDate?: string | null;
    effectiveDate?: string | null;
    evidenceLevel?: KnowledgeEvidenceLevel | null;
    allowedPurposes?: string[];
    categoryId?: string | null;
    calculationMode?: "EQUIVALENT" | "LAYERED" | null;
    recommendPriority?: number | null;
  }
) {
  const existing = await requireDocument(app, id);
  const document = await app.db.transaction(async (tx) => {
    const [updated] = await tx.update(knowledgeDocuments).set({
      title: input.title ?? existing.title,
      docType: input.docType ?? existing.docType,
      docNumber: input.docNumber === undefined ? existing.docNumber : input.docNumber,
      sourceOrg: input.sourceOrg === undefined ? existing.sourceOrg : input.sourceOrg,
      issueDate: input.issueDate === undefined ? existing.issueDate : input.issueDate,
      effectiveDate: input.effectiveDate === undefined ? existing.effectiveDate : input.effectiveDate,
      evidenceLevel: input.evidenceLevel === undefined ? existing.evidenceLevel : input.evidenceLevel,
      allowedPurposes: input.allowedPurposes ?? existing.allowedPurposes,
      categoryId: input.categoryId === undefined ? existing.categoryId : input.categoryId,
      calculationMode: input.calculationMode === undefined ? existing.calculationMode : input.calculationMode,
      recommendPriority: input.recommendPriority === undefined ? existing.recommendPriority : input.recommendPriority,
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocuments.id, id)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_DOC_UPDATED, targetType: "knowledge_document", targetId: id,
      beforeJson: { title: existing.title, docType: existing.docType },
      afterJson: { title: updated!.title, docType: updated!.docType }
    });
    return updated!;
  });
  return document;
}

export async function deleteDocument(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string) {
  const existing = await requireDocument(app, id);
  const [published] = await app.db.select({ id: knowledgeDocumentVersions.id }).from(knowledgeDocumentVersions)
    .where(and(
      eq(knowledgeDocumentVersions.documentId, id),
      eq(knowledgeDocumentVersions.status, "PUBLISHED")
    )).limit(1);
  if (published) throw new ConflictError("存在已发布版本，不能删除文档；请先停用已发布版本");
  await app.db.transaction(async (tx) => {
    await tx.update(knowledgeDocuments).set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(knowledgeDocuments.id, id));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_DOC_DELETED, targetType: "knowledge_document", targetId: id,
      beforeJson: { title: existing.title }
    });
  });
  return { message: "知识文档已删除" };
}

export async function getDocumentDetail(app: FastifyInstance, id: string) {
  const document = await requireDocument(app, id);
  const versions = await app.db.select().from(knowledgeDocumentVersions)
    .where(eq(knowledgeDocumentVersions.documentId, id)).orderBy(desc(knowledgeDocumentVersions.version));
  return { document, versions };
}

// ---------------------------------------------------------------- 版本

/** 把文件中心 READY 文件绑定到版本的指定资产角色：
 * ORIGINAL 绑定版本主文件并重置解析状态；SEARCH_SOURCE/OCR_SOURCE/PREVIEW 仅登记资产行。
 * （knowledge-workflow 编排层复用：绑定检索源后自动升级解析） */
export async function bindCenterFileToVersion(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string,
  fileId: string,
  role: KnowledgeAssetRole
) {
  assertKnowledgeVersionEditable(await requireVersion(app, versionId));
  const file = await requireActiveFile(app, fileId);
  if (file.status !== "READY") throw new ConflictError("所选文件尚未就绪，请先完成上传确认");
  if (role === "SEARCH_SOURCE" || role === "OCR_SOURCE" || role === "PREVIEW") {
    await bindVersionAsset(app, request, actor, versionId, { role, fileId });
    return;
  }
  await app.db.transaction(async (tx) => {
    await tx.update(knowledgeDocumentVersions).set({
      fileId,
      parseStatus: "PENDING",
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocumentVersions.id, versionId));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_ASSET_REPLACED, targetType: "knowledge_document_version", targetId: versionId,
      afterJson: { fileId, role }
    });
  });
  await bindVersionAsset(app, request, actor, versionId, { role: "ORIGINAL", fileId });
}

export async function createDocumentVersion(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  documentId: string,
  input: { title?: string; changeNote?: string; evidenceLevel?: KnowledgeEvidenceLevel; originalFileId?: string; searchSourceFileId?: string }
) {
  const document = await requireDocument(app, documentId);
  const version = await app.db.transaction(async (tx) => {
    const versionNumber = await nextVersionNumber(tx, documentId);
    const [created] = await tx.insert(knowledgeDocumentVersions).values({
      documentId,
      version: versionNumber,
      title: input.title ?? document.title,
      status: "DRAFT",
      parseStatus: "PENDING",
      evidenceLevel: input.evidenceLevel ?? document.evidenceLevel,
      changeNote: input.changeNote,
      createdById: actor.id
    }).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_CREATED, targetType: "knowledge_document_version", targetId: created!.id,
      afterJson: { documentId, version: created!.version }
    });
    return created!;
  });
  // FilePicker 直接指定文件：同一 fileId 可同时承担 ORIGINAL 与 SEARCH_SOURCE
  if (input.originalFileId) {
    await bindCenterFileToVersion(app, request, actor, version.id, input.originalFileId, "ORIGINAL");
  }
  if (input.searchSourceFileId) {
    await bindCenterFileToVersion(app, request, actor, version.id, input.searchSourceFileId, "SEARCH_SOURCE");
  }
  return version;
}

/** 创建版本文件直传凭证：复用 files 表与对象存储预签名能力，不触发旧链路自动解析；
 * 提供 existingFileId 时（FilePicker 选择已有文件）跳过上传，直接返回复用结果。 */
export async function createVersionUploadIntent(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string,
  input: { fileName?: string; mimeType?: string; sizeBytes?: number; sha256?: string; existingFileId?: string },
  assetRole?: KnowledgeAssetRole
) {
  const version = await requireVersion(app, versionId);
  assertKnowledgeVersionEditable(version);

  // FilePicker：从文件中心选择已有文件（不产生新的 OSS 上传）
  if (input.existingFileId) {
    const existing = await requireActiveFile(app, input.existingFileId);
    if (existing.status === "RECYCLED") throw new ConflictError("所选文件已在回收站，不能绑定");
    if (existing.status !== "READY") throw new ConflictError("所选文件尚未就绪，请先完成上传确认");
    await writeAuditLog({
      db: app.db, request, actor,
      action: AUDIT_ACTIONS.FILE_REUSED, targetType: "knowledge_document_version", targetId: versionId,
      afterJson: { fileId: existing.id, assetRole: assetRole ?? "ORIGINAL" }
    });
    return { mode: "REUSE" as const, fileId: existing.id, uploadUrl: null, headers: {}, expiresAt: null };
  }

  if (!input.fileName || !input.mimeType || !input.sizeBytes) {
    throw new ConflictError("请提供文件信息或选择已有文件（existingFileId）");
  }
  const { fileName, mimeType, sizeBytes, sha256 } = input;
  if (sizeBytes > env.MAX_UPLOAD_BYTES) {
    throw new ForbiddenError(`文件不能超过 ${Math.floor(env.MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
  }
  // SHA-256 去重：与批量导入/爬虫/内部 API 同一规则（按客户端申报哈希，最终以完成校验时实际哈希为准）
  await assertNoDuplicateSha256(app.db, sha256 ?? null);
  const fileId = randomUUID();
  const objectKey = `knowledge/${new Date().toISOString().slice(0, 10)}/${fileId}${safeExtension(fileName)}`;
  const file = await app.db.transaction(async (tx) => {
    const [created] = await tx.insert(files).values({
      id: fileId,
      ownerUserId: actor.id,
      storageProvider: app.storage.provider,
      bucket: app.storage.bucket,
      objectKey,
      originalName: fileName,
      mimeType,
      sizeBytes,
      sha256,
      purpose: "KNOWLEDGE_SOURCE",
      status: "UPLOADING"
    }).returning();
    return created!;
  });
  const upload = await app.storage.createUploadUrl(objectKey, file.mimeType, env.STORAGE_PRESIGN_EXPIRES_SECONDS);
  return { mode: "UPLOAD" as const, fileId: file.id, uploadUrl: upload.url, headers: upload.headers, expiresAt: upload.expiresAt };
}

/** 确认版本文件上传完成：校验对象大小/哈希/MIME；
 * 缺省（ORIGINAL）：版本绑定主文件并重置解析状态，同时维护 ORIGINAL 资产行；
 * assetRole=SEARCH_SOURCE/OCR_SOURCE：仅登记文件资产，不动版本主文件（转曲件升级路径）。 */
export async function completeVersionUpload(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string,
  fileId: string,
  assetRole?: KnowledgeAssetRole
) {
  const version = await requireVersion(app, versionId);
  assertKnowledgeVersionEditable(version);
  const file = await requireActiveFile(app, fileId);
  if (file.status === "RECYCLED") throw new ConflictError("所选文件已在回收站，不能绑定");
  // 文件中心选择（READY）：B 端全平台可选，跳过重复校验；未就绪文件仍限本人并完整校验
  const isReadySelection = file.status === "READY";
  if (!isReadySelection) {
    if (file.ownerUserId !== actor.id && actor.role !== "SUPER_ADMIN") {
      throw new ForbiddenError("只能操作本人上传的文件");
    }
    const object = await app.storage.statObject(file.objectKey);
    if (!object) throw new NotFoundError("对象存储中未找到上传文件");
    if (object.size !== file.sizeBytes) throw new ForbiddenError("上传文件大小与申请信息不一致");
    const data = await app.storage.getObject(file.objectKey);
    if (file.sha256) {
      const actualSha256 = createHash("sha256").update(data).digest("hex");
      if (actualSha256.toLowerCase() !== file.sha256.toLowerCase()) {
        throw new ForbiddenError("上传文件哈希与申请信息不一致，文件可能被篡改");
      }
      // 严格去重：按实际文件内容哈希校验，排除本次文件自身
      await assertNoDuplicateSha256(app.db, actualSha256, fileId);
    }
    const detected = await fileTypeFromBuffer(data);
    if (detected && detected.mime !== file.mimeType) {
      throw new ForbiddenError("上传文件实际类型与申请信息不一致");
    }
  }
  if (assetRole === "SEARCH_SOURCE" || assetRole === "OCR_SOURCE" || assetRole === "PREVIEW") {
    // 附属资产：只登记资产行，不改版本主文件与解析状态
    await app.db.update(files).set({ status: "READY", errorMessage: null, updatedAt: new Date() })
      .where(eq(files.id, fileId));
    const asset = await bindVersionAsset(app, request, actor, versionId, { role: assetRole, fileId });
    const upgrade = await maybeEnqueueUpgradeAfterSearchSourceBound(app, request, actor, version, assetRole);
    return {
      message: upgrade.jobId
        ? `${assetRole} 资产绑定完成，已自动发起升级解析（重建检索内容与页面映射）`
        : `${assetRole} 资产绑定完成；如为检索文本源，请触发“升级解析”重建内容与页面映射`,
      ...upgrade,
      asset
    };
  }
  await app.db.transaction(async (tx) => {
    await tx.update(files).set({
      status: "READY",
      purpose: "KNOWLEDGE_SOURCE",
      errorMessage: null,
      updatedAt: new Date()
    }).where(eq(files.id, fileId));
    await tx.update(knowledgeDocumentVersions).set({
      fileId,
      parseStatus: "PENDING",
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocumentVersions.id, versionId));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.FILE_UPLOAD_COMPLETED, targetType: "knowledge_document_version", targetId: versionId,
      afterJson: { fileId, fileName: file.originalName, purpose: "KNOWLEDGE_SOURCE" }
    });
  });
  // 维护 ORIGINAL 资产行（原文导航模型：版本主文件 = ORIGINAL）
  await bindVersionAsset(app, request, actor, versionId, { role: "ORIGINAL", fileId });
  return { message: "文件上传确认完成，可发起解析" };
}

/** 事务外投递 document-processing；失败则把 parsing_jobs 标 FAILED。 */
export async function addParsingJobToQueue(
  app: FastifyInstance,
  job: { id: string; fileId: string | null; versionId: string; jobType: "PARSE" | "REPARSE" | "UPGRADE_PARSE" | "CHUNK_REBUILD" | "OCR" }
) {
  try {
    await app.queues.documentProcessing.add("parse_document", {
      parsingJobId: job.id,
      fileId: job.fileId ?? "",
      versionId: job.versionId,
      jobType: job.jobType
    }, { jobId: job.id });
  } catch {
    await app.db.update(parsingJobs).set({
      status: "FAILED", errorMessage: "解析任务投递失败，请稍后重试", updatedAt: new Date()
    }).where(eq(parsingJobs.id, job.id));
    throw new ServiceUnavailableError("解析任务投递失败，请稍后重试");
  }
}

export async function insertParsingJobAndEnqueue(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  input: {
    documentId: string;
    versionId: string;
    fileId: string | null;
    jobType: "PARSE" | "REPARSE" | "UPGRADE_PARSE";
    triggeredBy?: string;
  }
) {
  const job = await app.db.transaction(async (tx) => {
    const [created] = await tx.insert(parsingJobs).values({
      documentId: input.documentId,
      versionId: input.versionId,
      jobType: input.jobType,
      status: "QUEUED",
      fileId: input.fileId,
      queuedById: actor.id
    }).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_PARSED, targetType: "knowledge_document_version", targetId: input.versionId,
      afterJson: {
        jobType: input.jobType,
        parsingJobId: created!.id,
        ...(input.triggeredBy ? { triggeredBy: input.triggeredBy } : {})
      }
    });
    return created!;
  });
  await addParsingJobToQueue(app, {
    id: job.id,
    fileId: input.fileId,
    versionId: input.versionId,
    jobType: input.jobType
  });
  return job;
}

/** 绑定 SEARCH_SOURCE/OCR_SOURCE 且版本因无文本层等待检索源时，自动投递 UPGRADE_PARSE。 */
export async function maybeEnqueueUpgradeAfterSearchSourceBound(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  version: { id: string; documentId: string; fileId: string | null; parseStatus: string },
  assetRole: KnowledgeAssetRole
): Promise<{ jobId?: string; parsing?: { jobId: string; jobType: "UPGRADE_PARSE"; status: "QUEUED" } }> {
  if (!["SEARCH_SOURCE_REQUIRED", "NO_TEXT_LAYER"].includes(version.parseStatus)) return {};
  if (assetRole !== "SEARCH_SOURCE" && assetRole !== "OCR_SOURCE") return {};
  const pages = await app.db.select({ id: knowledgePages.id }).from(knowledgePages)
    .where(eq(knowledgePages.versionId, version.id)).limit(1);
  if (pages.length === 0) return {};
  const job = await insertParsingJobAndEnqueue(app, request, actor, {
    documentId: version.documentId,
    versionId: version.id,
    fileId: version.fileId,
    jobType: "UPGRADE_PARSE",
    triggeredBy: "SEARCH_SOURCE_BOUND"
  });
  return { jobId: job.id, parsing: { jobId: job.id, jobType: "UPGRADE_PARSE", status: "QUEUED" } };
}

/** 发起解析/重新解析：创建解析任务并投递 document-processing 队列 */
export async function enqueueParsing(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string,
  jobType: "PARSE" | "REPARSE"
) {
  const version = await requireVersion(app, versionId);
  assertKnowledgeVersionEditable(version);
  if (!version.fileId) throw new ConflictError("该版本尚未绑定源文件，请先上传文件");
  const job = await insertParsingJobAndEnqueue(app, request, actor, {
    documentId: version.documentId,
    versionId,
    fileId: version.fileId,
    jobType
  });
  return { message: jobType === "REPARSE" ? "重新解析任务已提交" : "解析任务已提交", jobId: job.id };
}

/** 切片重建：不重新读取文件，基于现有页面原文重切分块 */
/** 切片重建：不重新读取文件，基于现有页面原文重切分块（含 Wiki 章节/内容块重建；已发布版本允许，用于历史资料 Wiki 升级且不降级管线状态） */
export async function enqueueChunkRebuild(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string
) {
  const version = await requireVersion(app, versionId);
  assertKnowledgeVersionEditable(version);
  const [pageRow] = await app.db.select({ id: knowledgePages.id }).from(knowledgePages)
    .where(eq(knowledgePages.versionId, versionId)).limit(1);
  if (!pageRow) throw new ConflictError("该版本缺少页面数据，请先执行解析");
  const job = await app.db.transaction(async (tx) => {
    const [created] = await tx.insert(parsingJobs).values({
      documentId: version.documentId,
      versionId,
      jobType: "CHUNK_REBUILD",
      status: "QUEUED",
      fileId: version.fileId,
      queuedById: actor.id
    }).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CHUNKS_REBUILT, targetType: "knowledge_document_version", targetId: versionId,
      afterJson: { parsingJobId: created!.id }
    });
    return created!;
  });
  try {
    await app.queues.documentProcessing.add("parse_document", {
      parsingJobId: job.id,
      fileId: version.fileId ?? "",
      versionId,
      jobType: "CHUNK_REBUILD"
    }, { jobId: job.id });
  } catch (error) {
    await app.db.update(parsingJobs).set({
      status: "FAILED", errorMessage: "分块重建任务投递失败，请稍后重试", updatedAt: new Date()
    }).where(eq(parsingJobs.id, job.id));
    throw new ServiceUnavailableError("分块重建任务投递失败，请稍后重试");
  }
  return { message: "分块重建任务已提交", jobId: job.id };
}

/** 审核通过：DRAFT/PENDING_REVIEW -> APPROVED；传统文件链或页面驱动链任一就绪即可进入审核 */
export async function approveVersion(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string,
  approvalNote?: string
) {
  const version = await requireVersion(app, versionId);
  if (version.status === "PUBLISHED") throw new ConflictError("已发布版本无需重复审核");
  if (version.status === "DISABLED") throw new ConflictError("已停用版本不能审核，请基于历史版本回滚");
  const readiness = await collectKnowledgeVersionReadiness(app, version);
  if (!readiness.reviewReady) {
    app.log.warn(
      toReadinessLogContext(readiness, {
        documentId: version.documentId,
        versionId: version.id,
        usageMode: version.usageMode
      }),
      "知识版本审核门禁未通过"
    );
    const reviewBlockers = readiness.reviewBlockers.length > 0 ? readiness.reviewBlockers : readiness.blockers;
    throw new ConflictError(reviewBlockers.length > 0
      ? reviewBlockers.map((blocker) => blocker.message).join("；")
      : "版本尚未完成解析，不能审核");
  }
  const approved = await app.db.transaction(async (tx) => {
    const [updated] = await tx.update(knowledgeDocumentVersions).set({
      status: "APPROVED",
      approvedById: actor.id,
      approvedAt: new Date(),
      approvalNote,
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocumentVersions.id, versionId)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_APPROVED, targetType: "knowledge_document_version", targetId: versionId,
      beforeJson: { status: version.status },
      afterJson: { status: "APPROVED", approvalNote }
    });
    return updated!;
  });
  return { message: "版本已审核通过", version: approved };
}

/** 同一文档的发布/停用/启用共用行锁，避免并发产生多个受控版本或清空新版本指针。 */
async function lockPublicationDocument(tx: DbExecutor, documentId: string) {
  await tx.execute(sql`select id from ${knowledgeDocuments} where id = ${documentId} for update`);
  const [document] = await tx.select().from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.id, documentId), isNull(knowledgeDocuments.deletedAt))).limit(1);
  if (!document) throw new NotFoundError("知识文档不存在");
  return document;
}

async function readPublicationVersion(tx: DbExecutor, versionId: string) {
  const [version] = await tx.select().from(knowledgeDocumentVersions)
    .where(eq(knowledgeDocumentVersions.id, versionId)).limit(1);
  if (!version) throw new NotFoundError("文档版本不存在");
  return version;
}

/** 发布：APPROVED -> PUBLISHED，同文档其他已发布版本置 DISABLED，并更新文档当前受控版本 */
export async function publishVersion(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, versionId: string) {
  const version = await requireVersion(app, versionId);
  // 稳定业务错误：已发布 / 未审核通过，B 端可直接按 error.details.errorCode 展示
  if (version.status === "PUBLISHED") throw new KnowledgeError("KNOWLEDGE_VERSION_ALREADY_PUBLISHED");
  if (version.status !== "APPROVED") throw new KnowledgeError("KNOWLEDGE_VERSION_NOT_APPROVED");
  // 发布门禁（P1）：空版本 / 离线页图未确认（硬拦截，稳定业务错误）；AI_ENABLED 必须存在可搜索文本源；TOC/页面映射未核验为软提示
  const readiness = await assertVersionPublishable(app, version);
  await app.db.transaction(async (tx) => {
    await lockPublicationDocument(tx, version.documentId);
    const current = await readPublicationVersion(tx, versionId);
    if (current.status === "PUBLISHED") throw new KnowledgeError("KNOWLEDGE_VERSION_ALREADY_PUBLISHED");
    if (current.status !== "APPROVED") throw new KnowledgeError("KNOWLEDGE_VERSION_NOT_APPROVED");
    await tx.update(knowledgeDocumentVersions)
      .set({ status: "DISABLED", updatedAt: new Date() })
      .where(and(
        eq(knowledgeDocumentVersions.documentId, version.documentId),
        eq(knowledgeDocumentVersions.status, "PUBLISHED")
      ));
    await tx.update(knowledgeDocumentVersions).set({
      status: "PUBLISHED",
      pipelineStatus: "PUBLISHED",
      publishedById: actor.id,
      publishedAt: new Date(),
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocumentVersions.id, versionId));
    await tx.update(knowledgeDocuments).set({
      currentVersionId: versionId,
      status: "ACTIVE",
      updatedById: actor.id,
      updatedAt: new Date()
    }).where(eq(knowledgeDocuments.id, version.documentId));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_PUBLISHED, targetType: "knowledge_document_version", targetId: versionId,
      beforeJson: { status: version.status },
      afterJson: { status: "PUBLISHED", version: version.version, warnings: readiness.warnings }
    });
  });
  return {
    message: readiness.warnings.length > 0
      ? `版本已发布为当前受控版本（提示：${readiness.warnings.join("；")}）`
      : "版本已发布为当前受控版本",
    warnings: readiness.warnings
  };
}

/** 停用：PUBLISHED -> DISABLED，文档受控版本置空 */
export async function disableVersion(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, versionId: string) {
  const version = await requireVersion(app, versionId);
  if (version.status !== "PUBLISHED") throw new ConflictError("仅已发布版本可以停用");
  await app.db.transaction(async (tx) => {
    const document = await lockPublicationDocument(tx, version.documentId);
    const current = await readPublicationVersion(tx, versionId);
    if (current.status !== "PUBLISHED") throw new ConflictError("仅已发布版本可以停用");
    await tx.update(knowledgeDocumentVersions).set({
      status: "DISABLED", updatedById: actor.id, updatedAt: new Date()
    }).where(eq(knowledgeDocumentVersions.id, versionId));
    if (document.currentVersionId === versionId) {
      await tx.update(knowledgeDocuments).set({
        currentVersionId: null, updatedById: actor.id, updatedAt: new Date()
      }).where(eq(knowledgeDocuments.id, version.documentId));
    }
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_DISABLED, targetType: "knowledge_document_version", targetId: versionId,
      beforeJson: { status: "PUBLISHED" },
      afterJson: { status: "DISABLED" }
    });
  });
  return { message: "版本已停用" };
}

/** 重新启用：保留原版本号/审核/页面/正文，不替换其他发布版本，也不创建新草稿。 */
export async function enableVersion(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, versionId: string) {
  const version = await requireVersion(app, versionId);
  if (version.status !== "DISABLED") throw new KnowledgeError("KNOWLEDGE_VERSION_NOT_DISABLED");
  const readiness = await assertVersionPublishable(app, version);
  const enabled = await app.db.transaction(async (tx) => {
    const document = await lockPublicationDocument(tx, version.documentId);
    const current = await readPublicationVersion(tx, versionId);
    if (current.status !== "DISABLED") throw new KnowledgeError("KNOWLEDGE_VERSION_NOT_DISABLED");
    const published = await tx.select({ id: knowledgeDocumentVersions.id }).from(knowledgeDocumentVersions)
      .where(and(eq(knowledgeDocumentVersions.documentId, version.documentId), eq(knowledgeDocumentVersions.status, "PUBLISHED"))).limit(1);
    if (document.currentVersionId || published.length > 0) {
      throw new KnowledgeError("KNOWLEDGE_PUBLISHED_VERSION_CONFLICT");
    }
    const now = new Date();
    const [updated] = await tx.update(knowledgeDocumentVersions).set({
      status: "PUBLISHED", pipelineStatus: "PUBLISHED", publishedById: actor.id, publishedAt: now,
      updatedById: actor.id, updatedAt: now
    }).where(eq(knowledgeDocumentVersions.id, versionId)).returning();
    await tx.update(knowledgeDocuments).set({
      currentVersionId: versionId, status: "ACTIVE", updatedById: actor.id, updatedAt: now
    }).where(eq(knowledgeDocuments.id, version.documentId));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_ENABLED, targetType: "knowledge_document_version", targetId: versionId,
      beforeJson: { status: current.status, publishedAt: current.publishedAt, currentVersionId: document.currentVersionId },
      afterJson: { status: "PUBLISHED", version: current.version, currentVersionId: versionId, warnings: readiness.warnings }
    });
    return updated!;
  });
  return { message: "版本已重新启用", version: enabled, warnings: readiness.warnings };
}

/** 版本替代：从历史版本复制为新草稿，历史版本保留 */
export async function rollbackVersion(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  documentId: string,
  sourceVersionId: string
) {
  const document = await requireDocument(app, documentId);
  const [source] = await app.db.select().from(knowledgeDocumentVersions)
    .where(and(
      eq(knowledgeDocumentVersions.id, sourceVersionId),
      eq(knowledgeDocumentVersions.documentId, documentId)
    )).limit(1);
  if (!source) throw new NotFoundError("源版本不存在");
  if (source.status !== "PUBLISHED" && source.status !== "DISABLED") {
    throw new ConflictError("仅已发布或已停用的历史版本可以用于版本替代");
  }
  const draft = await app.db.transaction(async (tx) => {
    const versionNumber = await nextVersionNumber(tx, documentId);
    const [created] = await tx.insert(knowledgeDocumentVersions).values({
      documentId,
      version: versionNumber,
      fileId: source.fileId,
      title: source.title,
      status: "DRAFT",
      parseStatus: "PENDING",
      evidenceLevel: source.evidenceLevel ?? document.evidenceLevel,
      changeNote: `版本替代：回滚自版本 ${source.version}（${source.changeNote ?? "无备注"}）`,
      createdById: actor.id
    }).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_ROLLED_BACK, targetType: "knowledge_document_version", targetId: created!.id,
      afterJson: { sourceVersionId, sourceVersion: source.version, targetVersion: created!.version }
    });
    return created!;
  });
  return { message: `已基于版本 ${source.version} 生成新草稿（版本 ${draft.version}）`, version: draft };
}

/**
 * 克隆页面识别元数据：保留识别结论与热工同步状态，清空指向旧版本识别任务的运行时引用。
 * recognitionRunId / recognitionQueuedAt 属于「当前版本排队或执行中的任务」标识，
 * 直接复制会让新版本误判为识别中，或被旧 Worker 回写覆盖。
 */
function clonePageMetadata(metadata: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object") return null;
  return { ...metadata, recognitionRunId: null, recognitionQueuedAt: null };
}

/**
 * 版本克隆（发布后修改）：从已发布 / 已停用版本派生新草稿，继承页面图、识别结果、
 * 章节树、原文目录与页码映射，用户只需修改有问题的页，无需重新上传 / 解析 / 逐页识别确认。
 *
 * 与 rollbackVersion 的区别：rollbackVersion 只复制版本元信息并重置解析（内容需重新生成），
 * 本函数保留全部内容。索引（page_blocks / chunks）不继承，新草稿置 INDEX_PENDING，
 * 由既有「更新问答内容」重建流程产出，保证索引与页面内容严格一致。
 *
 * 文件（版本主文件 / 页图）按 fileId 与 objectKey 复用，不复制对象存储实体；
 * 因此删除草稿时不得删除被源版本共用的文件（见 deleteDocumentVersion）。
 */
export async function cloneVersionAsDraft(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  sourceVersionId: string,
  input: { title?: string; changeNote?: string }
) {
  const source = await requireVersion(app, sourceVersionId);
  if (source.status !== "PUBLISHED" && source.status !== "DISABLED") {
    throw new ConflictError("仅已发布或已停用的版本可以派生草稿；草稿与审核中版本可直接编辑");
  }

  const result = await app.db.transaction(async (tx) => {
    // 与发布 / 停用 / 启用共用文档行锁，避免并发克隆产生多个工作草稿
    await lockPublicationDocument(tx, source.documentId);
    const [existingDraft] = await tx.select({ id: knowledgeDocumentVersions.id })
      .from(knowledgeDocumentVersions)
      .where(and(
        eq(knowledgeDocumentVersions.documentId, source.documentId),
        eq(knowledgeDocumentVersions.status, "DRAFT")
      )).limit(1);
    if (existingDraft) throw new KnowledgeError("KNOWLEDGE_VERSION_DRAFT_EXISTS");

    const versionNumber = await nextVersionNumber(tx, source.documentId);
    const [created] = await tx.insert(knowledgeDocumentVersions).values({
      // 显式生成主键：后续页面 / 章节 / 目录 / 映射都要立即引用新版本 id
      id: randomUUID(),
      documentId: source.documentId,
      version: versionNumber,
      // 文件按 fileId 复用，不复制对象存储实体
      fileId: source.fileId,
      title: input.title ?? source.title,
      status: "DRAFT",
      // 内容已继承，沿用源版本处理结论，不重新解析
      pipelineStatus: source.pipelineStatus,
      parseStatus: source.parseStatus,
      pageCount: source.pageCount,
      parser: source.parser,
      evidenceLevel: source.evidenceLevel,
      usageMode: source.usageMode,
      effectiveDate: source.effectiveDate,
      expiryDate: source.expiryDate,
      changeNote: input.changeNote ?? `基于版本 ${source.version} 派生（内容继承，仅修改差异）`,
      // 索引不继承：等待「更新问答内容」重建
      indexStatus: "INDEX_PENDING",
      indexDirty: true,
      indexRevision: 0,
      contentRevision: 0,
      createdById: actor.id
    }).returning();

    // 1) 资产：同角色复用同一 fileId
    const sourceAssets = await tx.select().from(knowledgeDocumentAssets)
      .where(eq(knowledgeDocumentAssets.versionId, sourceVersionId));
    if (sourceAssets.length > 0) {
      await tx.insert(knowledgeDocumentAssets).values(sourceAssets.map(asset => ({
        documentId: source.documentId,
        versionId: created!.id,
        fileId: asset.fileId,
        role: asset.role,
        isPrimary: asset.isPrimary,
        createdById: actor.id
      })));
    }

    // 2) 章节树：预生成新 id 完成旧→新映射；按 level 排序保证父行先于子行插入
    const sourceSections = await tx.select().from(knowledgeSections)
      .where(eq(knowledgeSections.versionId, sourceVersionId))
      .orderBy(knowledgeSections.level, knowledgeSections.sortOrder);
    const sectionIdMap = new Map<string, string>();
    const sectionRows = sourceSections.map(section => {
      const nextId = randomUUID();
      sectionIdMap.set(section.id, nextId);
      return {
        id: nextId,
        documentId: source.documentId,
        versionId: created!.id,
        parentId: null as string | null,
        sectionKey: section.sectionKey,
        title: section.title,
        level: section.level,
        headingPath: section.headingPath,
        sortOrder: section.sortOrder,
        startPage: section.startPage,
        endPage: section.endPage,
        searchText: section.searchText,
        sourceAnchor: section.sourceAnchor
      };
    });
    for (const [index, section] of sourceSections.entries()) {
      const newParentId = section.parentId ? sectionIdMap.get(section.parentId) : null;
      if (newParentId) sectionRows[index]!.parentId = newParentId;
    }
    for (const batch of toInsertBatches(sectionRows)) {
      await tx.insert(knowledgeSections).values(batch);
    }

    // 3) 页面：继承原文与识别元数据；页图对象按 key 复用
    const sourcePages = await tx.select().from(knowledgePages)
      .where(eq(knowledgePages.versionId, sourceVersionId))
      .orderBy(knowledgePages.physicalPageNumber);
    const pageIdMap = new Map<string, string>();
    const pageRows = sourcePages.map(page => {
      const nextId = randomUUID();
      pageIdMap.set(page.id, nextId);
      return {
        id: nextId,
        documentId: source.documentId,
        versionId: created!.id,
        sectionId: page.sectionId ? sectionIdMap.get(page.sectionId) ?? null : null,
        pageNumber: page.pageNumber,
        physicalPageNumber: page.physicalPageNumber,
        pageLabel: page.pageLabel,
        pageLabelSource: page.pageLabelSource,
        pageLabelConfidence: page.pageLabelConfidence,
        pageLabelVerified: page.pageLabelVerified,
        pageTitle: page.pageTitle,
        parsedText: page.parsedText,
        pageImageObjectKey: page.pageImageObjectKey,
        sectionPath: page.sectionPath,
        hasTables: page.hasTables,
        hasImages: page.hasImages,
        parseStatus: page.parseStatus,
        metadata: clonePageMetadata(page.metadata)
      };
    });
    for (const batch of toInsertBatches(pageRows)) {
      await tx.insert(knowledgePages).values(batch);
    }

    // 4) 原文目录：parentId 自引用与 sectionId 都需要映射
    const sourceToc = await tx.select().from(knowledgeTocItems)
      .where(eq(knowledgeTocItems.versionId, sourceVersionId))
      .orderBy(knowledgeTocItems.level, knowledgeTocItems.sortOrder);
    const tocIdMap = new Map<string, string>();
    const tocRows = sourceToc.map(item => {
      const nextId = randomUUID();
      tocIdMap.set(item.id, nextId);
      return {
        id: nextId,
        documentId: source.documentId,
        versionId: created!.id,
        parentId: null as string | null,
        level: item.level,
        sortOrder: item.sortOrder,
        title: item.title,
        pageLabel: item.pageLabel,
        physicalPageNumber: item.physicalPageNumber,
        source: item.source,
        confidence: item.confidence,
        sectionId: item.sectionId ? sectionIdMap.get(item.sectionId) ?? null : null,
        status: item.status,
        createdById: actor.id,
        updatedById: actor.id
      };
    });
    for (const [index, item] of sourceToc.entries()) {
      const newParentId = item.parentId ? tocIdMap.get(item.parentId) : null;
      if (newParentId) tocRows[index]!.parentId = newParentId;
    }
    for (const batch of toInsertBatches(tocRows)) {
      await tx.insert(knowledgeTocItems).values(batch);
    }

    // 5) 检索页→原文页映射：originalPageId 需要映射到新页面
    const sourceMappings = await tx.select().from(knowledgePageMappings)
      .where(eq(knowledgePageMappings.versionId, sourceVersionId))
      .orderBy(knowledgePageMappings.searchPhysicalPageNumber);
    const mappingRows: Array<typeof knowledgePageMappings.$inferInsert> = [];
    for (const mapping of sourceMappings) {
      const originalPageId = pageIdMap.get(mapping.originalPageId);
      if (!originalPageId) continue;
      mappingRows.push({
        documentId: source.documentId,
        versionId: created!.id,
        originalPageId,
        searchPhysicalPageNumber: mapping.searchPhysicalPageNumber,
        pageLabel: mapping.pageLabel,
        mappingMethod: mapping.mappingMethod,
        confidence: mapping.confidence,
        verified: mapping.verified,
        createdById: actor.id
      });
    }
    for (const batch of toInsertBatches(mappingRows)) {
      await tx.insert(knowledgePageMappings).values(batch);
    }

    const inherited = {
      pageCount: pageRows.length,
      recognitionConfirmedCount: pageRows.filter(page =>
        readPageRecognitionMeta(page.metadata).recognitionStatus === "CONFIRMED").length,
      sectionCount: sectionIdMap.size,
      tocItemCount: tocIdMap.size,
      pageMappingCount: mappingRows.length,
      assetCount: sourceAssets.length
    };

    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_CLONED, targetType: "knowledge_document_version", targetId: created!.id,
      afterJson: {
        documentId: source.documentId,
        sourceVersionId,
        sourceVersion: source.version,
        version: created!.version,
        inherited
      }
    });

    return { version: created!, inherited };
  });

  return {
    message: `已基于版本 ${source.version} 创建草稿（版本 ${result.version.version}），修改后重新发布即可`,
    documentId: source.documentId,
    versionId: result.version.id,
    version: result.version,
    inherited: result.inherited
  };
}

/** 删除草稿版本：仅 DRAFT 允许；级联清理页面/分块/术语/引用/解析任务与源文件对象 */
export async function deleteDocumentVersion(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  versionId: string
) {
  const version = await requireVersion(app, versionId);
  if (version.status !== "DRAFT") {
    throw new ConflictError("仅草稿版本可以删除；已审核或已发布的版本请使用停用");
  }
  // 克隆版本与源版本共用 fileId：仅当文件不再被任何其他版本或资产引用时才删除文件实体。
  // 否则会误删源版本正在使用的原文件（knowledge_document_assets.file_id 为 restrict 外键，直接删会失败）。
  const removal: { fileId: string | null; objectKey: string | null } = { fileId: null, objectKey: null };
  await app.db.transaction(async (tx) => {
    if (version.fileId) {
      const [otherVersion] = await tx.select({ id: knowledgeDocumentVersions.id })
        .from(knowledgeDocumentVersions)
        .where(and(
          eq(knowledgeDocumentVersions.fileId, version.fileId),
          ne(knowledgeDocumentVersions.id, versionId)
        )).limit(1);
      const [otherAsset] = await tx.select({ id: knowledgeDocumentAssets.id })
        .from(knowledgeDocumentAssets)
        .where(and(
          eq(knowledgeDocumentAssets.fileId, version.fileId),
          ne(knowledgeDocumentAssets.versionId, versionId)
        )).limit(1);
      if (!otherVersion && !otherAsset) {
        const [row] = await tx.select({ id: files.id, objectKey: files.objectKey })
          .from(files).where(eq(files.id, version.fileId)).limit(1);
        if (row) {
          removal.fileId = row.id;
          removal.objectKey = row.objectKey;
        }
      }
    }
    await tx.delete(knowledgeDocumentVersions).where(eq(knowledgeDocumentVersions.id, versionId));
    if (removal.fileId) {
      await tx.delete(files).where(eq(files.id, removal.fileId));
    }
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_VERSION_DELETED, targetType: "knowledge_document_version", targetId: versionId,
      beforeJson: { version: version.version, title: version.title, status: version.status },
      afterJson: { fileRemoved: Boolean(removal.fileId), fileRetainedForOtherVersions: Boolean(version.fileId && !removal.fileId) }
    });
  });
  // 删除 OSS/MinIO 对象（对象删除失败不阻断版本删除，任务文件会由后台清理）
  try {
    if (removal.objectKey) {
      await app.storage.removeObject(removal.objectKey);
    }
  } catch {
    app.log.warn({ versionId }, "版本源文件对象删除失败，将由后台任务清理");
  }
  return { message: `草稿版本 v${version.version} 已删除` };
}

// ---------------------------------------------------------------- 别名

export async function listAliases(
  app: FastifyInstance,
  query: { page: number; pageSize: number; term?: string; alias?: string }
) {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));
  const where = and(
    query.term ? sql`${knowledgeAliases.term} ilike ${`%${query.term}%`}` : undefined,
    query.alias ? sql`${knowledgeAliases.alias} ilike ${`%${query.alias}%`}` : undefined
  );
  const [items, [totalRow]] = await Promise.all([
    app.db.select().from(knowledgeAliases).where(where)
      .orderBy(desc(knowledgeAliases.updatedAt))
      .offset((page - 1) * pageSize).limit(pageSize),
    app.db.select({ value: count() }).from(knowledgeAliases).where(where)
  ]);
  return { items, total: totalRow?.value ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function createAlias(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  input: { term: string; alias: string; termType?: KnowledgeTermType; scope?: string }
) {
  const alias = await app.db.transaction(async (tx) => {
    const [created] = await tx.insert(knowledgeAliases).values({
      term: input.term,
      alias: input.alias,
      termType: input.termType ?? "KEYWORD",
      scope: input.scope ?? "GLOBAL",
      createdById: actor.id
    }).onConflictDoNothing().returning();
    if (!created) throw new ConflictError("该规范词与别名组合已存在");
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_ALIAS_CREATED, targetType: "knowledge_alias", targetId: created.id,
      afterJson: { term: created.term, alias: created.alias }
    });
    return created;
  });
  return alias;
}

export async function updateAlias(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  id: string,
  input: { term?: string; alias?: string; termType?: KnowledgeTermType; scope?: string; enabled?: boolean }
) {
  const [existing] = await app.db.select().from(knowledgeAliases).where(eq(knowledgeAliases.id, id)).limit(1);
  if (!existing) throw new NotFoundError("别名词条不存在");
  const alias = await app.db.transaction(async (tx) => {
    const [updated] = await tx.update(knowledgeAliases).set({
      term: input.term ?? existing.term,
      alias: input.alias ?? existing.alias,
      termType: input.termType ?? existing.termType,
      scope: input.scope ?? existing.scope,
      enabled: input.enabled ?? existing.enabled,
      updatedAt: new Date()
    }).where(eq(knowledgeAliases.id, id)).returning();
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_ALIAS_UPDATED, targetType: "knowledge_alias", targetId: id,
      beforeJson: existing, afterJson: updated
    });
    return updated!;
  });
  return alias;
}

export async function deleteAlias(app: FastifyInstance, request: FastifyRequest, actor: AuthUser, id: string) {
  const [existing] = await app.db.select().from(knowledgeAliases).where(eq(knowledgeAliases.id, id)).limit(1);
  if (!existing) throw new NotFoundError("别名词条不存在");
  await app.db.transaction(async (tx) => {
    await tx.delete(knowledgeAliases).where(eq(knowledgeAliases.id, id));
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_ALIAS_DELETED, targetType: "knowledge_alias", targetId: id,
      beforeJson: existing
    });
  });
  return { message: "别名词条已删除" };
}

// ---------------------------------------------------------------- 内容查看与任务

export async function listVersionPages(app: FastifyInstance, versionId: string, page: number, pageSize: number) {
  const version = await requireVersion(app, versionId);
  const skip = (Math.max(1, page) - 1) * Math.min(200, Math.max(1, pageSize));
  const take = Math.min(200, Math.max(1, pageSize));
  const [items, [totalRow], allPages] = await Promise.all([
    app.db.select({
      id: knowledgePages.id,
      pageNumber: knowledgePages.pageNumber,
      physicalPageNumber: knowledgePages.physicalPageNumber,
      pageLabel: knowledgePages.pageLabel,
      pageLabelSource: knowledgePages.pageLabelSource,
      pageLabelConfidence: knowledgePages.pageLabelConfidence,
      pageLabelVerified: knowledgePages.pageLabelVerified,
      pageTitle: knowledgePages.pageTitle,
      pageImageObjectKey: knowledgePages.pageImageObjectKey,
      hasTables: knowledgePages.hasTables,
      hasImages: knowledgePages.hasImages,
      sectionPath: knowledgePages.sectionPath,
      parseStatus: knowledgePages.parseStatus,
      metadata: knowledgePages.metadata
    }).from(knowledgePages).where(and(
      eq(knowledgePages.versionId, versionId),
      gte(knowledgePages.pageNumber, 1)
    )).orderBy(knowledgePages.pageNumber).offset(skip).limit(take),
    app.db.select({ value: count() }).from(knowledgePages).where(and(
      eq(knowledgePages.versionId, versionId),
      gte(knowledgePages.pageNumber, 1)
    )),
    app.db.select({ id: knowledgePages.id, metadata: knowledgePages.metadata, pageImageObjectKey: knowledgePages.pageImageObjectKey })
      .from(knowledgePages).where(and(eq(knowledgePages.versionId, versionId), gte(knowledgePages.pageNumber, 1)))
  ]);
  const pageIds = allPages.map((row) => row.id);
  const pageSetRows = pageIds.length > 0
    ? await app.db.select({ pageId: thermalReferenceRows.sourcePageId, setId: thermalReferenceRows.setId })
      .from(thermalReferenceRows).where(inArray(thermalReferenceRows.sourcePageId, pageIds))
    : [];
  const setIds = [...new Set(pageSetRows.map((row) => row.setId))];
  const setRows = setIds.length > 0
    ? await app.db.select({ id: thermalReferenceSets.id, status: thermalReferenceSets.status })
      .from(thermalReferenceSets).where(inArray(thermalReferenceSets.id, setIds))
    : [];
  const setEditable = new Map(setRows.map((row) => [row.id, row.status === "DRAFT"]));
  const summary = { total: allPages.length, pending: 0, processing: 0, reviewRequired: 0, confirmed: 0, failed: 0, missingImage: 0 };
  for (const row of allPages) {
    const status = readPageRecognitionMeta(row.metadata).recognitionStatus ?? "PENDING";
    if (status === "PENDING") summary.pending++;
    else if (status === "PROCESSING") summary.processing++;
    else if (status === "REVIEW_REQUIRED") summary.reviewRequired++;
    else if (status === "CONFIRMED") summary.confirmed++;
    else if (status === "FAILED") summary.failed++;
    if (!row.pageImageObjectKey) summary.missingImage++;
  }
  const signed = await Promise.all(items.map(async (item) => {
    const pageImageUrl = item.pageImageObjectKey
      ? await app.storage.createDownloadUrl(item.pageImageObjectKey, getPageImageDownloadName(item.pageImageObjectKey, item.physicalPageNumber), 3600)
      : null;
    const meta = readPageRecognitionMeta(item.metadata);
    const linkedSetIds = [...new Set(pageSetRows.filter((row) => row.pageId === item.id).map((row) => row.setId))];
    return {
      ...item,
      pageImageUrl,
      hasImage: Boolean(item.pageImageObjectKey),
      recognitionStatus: meta.recognitionStatus ?? "PENDING",
      recognitionRunId: meta.recognitionRunId ?? null,
      recognitionWarnings: meta.recognitionWarnings ?? [],
      imageWarnings: meta.imageWarnings ?? [],
      lastRecognitionError: meta.lastRecognitionError ?? null,
      lastRecognitionErrorCode: meta.lastRecognitionErrorCode ?? null,
      confirmedAt: meta.confirmedAt ?? null,
      confirmedById: meta.confirmedById ?? null,
      versionStatus: version.status,
      versionEditable: isKnowledgeVersionEditable(version.status),
      thermalSetEditable: linkedSetIds.length > 0 ? linkedSetIds.every((id) => setEditable.get(id) === true) : null
    };
  }));
  return { items: signed, total: totalRow?.value ?? 0, page, pageSize, pageRecognitionSummary: summary };
}

export async function listVersionChunks(
  app: FastifyInstance,
  versionId: string,
  page: number,
  pageSize: number,
  contentType?: string
) {
  await requireVersion(app, versionId);
  const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, pageSize));
  const take = Math.min(100, Math.max(1, pageSize));
  const where = and(
    eq(knowledgeChunks.versionId, versionId),
    contentType ? eq(knowledgeChunks.contentType, contentType as KnowledgeChunkContentType) : undefined
  );
  const [items, [totalRow]] = await Promise.all([
    app.db.select({
      id: knowledgeChunks.id,
      chunkIndex: knowledgeChunks.chunkIndex,
      content: knowledgeChunks.content,
      contentType: knowledgeChunks.contentType,
      sourcePage: knowledgeChunks.sourcePage,
      pageEnd: knowledgeChunks.pageEnd,
      sourceSection: knowledgeChunks.sourceSection,
      headingLevel: knowledgeChunks.headingLevel,
      keywords: knowledgeChunks.keywords,
      aliasTerms: knowledgeChunks.aliasTerms,
      citationAnchor: knowledgeChunks.citationAnchor,
      sortWeight: knowledgeChunks.sortWeight,
      searchText: knowledgeChunks.searchText,
      metadata: knowledgeChunks.metadata,
      annotation: knowledgeChunks.annotation,
      invalid: knowledgeChunks.invalid,
      invalidReason: knowledgeChunks.invalidReason,
      editedAt: knowledgeChunks.editedAt
    }).from(knowledgeChunks).where(where)
      .orderBy(knowledgeChunks.chunkIndex).offset(skip).limit(take),
    app.db.select({ value: count() }).from(knowledgeChunks).where(where)
  ]);
  return { items, total: totalRow?.value ?? 0, page, pageSize };
}

// 无页面文档（如 DOCX）的阅读视图：按分块顺序输出机器提取文本，不伪造页面概念
export async function getVersionExtractedText(app: FastifyInstance, versionId: string) {
  await requireVersion(app, versionId);
  const items = await app.db.select({
    id: knowledgeChunks.id,
    chunkIndex: knowledgeChunks.chunkIndex,
    content: knowledgeChunks.content,
    contentType: knowledgeChunks.contentType
  }).from(knowledgeChunks)
    .where(eq(knowledgeChunks.versionId, versionId))
    .orderBy(knowledgeChunks.chunkIndex);
  return {
    chunkCount: items.length,
    blocks: items.map((item) => ({
      id: item.id,
      blockIndex: item.chunkIndex,
      content: item.content,
      contentType: item.contentType
    })),
    text: items.map((item) => item.content).join("\n\n")
  };
}

export async function listParsingJobs(
  app: FastifyInstance,
  query: { page: number; pageSize: number; documentId?: string; versionId?: string; status?: string }
) {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));
  const where = and(
    query.documentId ? eq(parsingJobs.documentId, query.documentId) : undefined,
    query.versionId ? eq(parsingJobs.versionId, query.versionId) : undefined,
    query.status ? eq(parsingJobs.status, query.status as ParsingJobStatus) : undefined
  );
  const [items, [totalRow]] = await Promise.all([
    app.db.select({
      id: parsingJobs.id,
      documentId: parsingJobs.documentId,
      versionId: parsingJobs.versionId,
      jobType: parsingJobs.jobType,
      status: parsingJobs.status,
      progress: parsingJobs.progress,
      errorMessage: parsingJobs.errorMessage,
      result: parsingJobs.result,
      attempts: parsingJobs.attempts,
      createdAt: parsingJobs.createdAt,
      startedAt: parsingJobs.startedAt,
      finishedAt: parsingJobs.finishedAt,
      document: {
        title: knowledgeDocuments.title
      }
    }).from(parsingJobs)
      .innerJoin(knowledgeDocuments, eq(knowledgeDocuments.id, parsingJobs.documentId))
      .where(where)
      .orderBy(desc(parsingJobs.createdAt))
      .offset((page - 1) * pageSize).limit(pageSize),
    app.db.select({ value: count() }).from(parsingJobs).where(where)
  ]);
  return { items, total: totalRow?.value ?? 0, page, pageSize };
}

/** 分块术语（审核/调试用） */
export async function listChunkTerms(app: FastifyInstance, chunkId: string) {
  const [chunk] = await app.db.select({ id: knowledgeChunks.id }).from(knowledgeChunks)
    .where(eq(knowledgeChunks.id, chunkId)).limit(1);
  if (!chunk) throw new NotFoundError("知识分块不存在");
  return app.db.select().from(knowledgeChunkTerms).where(eq(knowledgeChunkTerms.chunkId, chunkId));
}

// ---------------------------------------------------------------- 分块人工干预

export type KnowledgeChunkEditType = "META_EDIT" | "FLAG_INVALID" | "SPLIT" | "MERGE";

/**
 * 分块人工编辑门控：分块所属版本必须是未发布/未停用的草稿流程（与重解析一致），
 * 保证已发布版本的分块数据不可变；编辑动作全部写入 knowledge_chunk_edits 审计。
 */
async function requireEditableChunk(app: FastifyInstance, chunkId: string) {
  const [row] = await app.db.select({
    id: knowledgeChunks.id,
    versionId: knowledgeChunks.versionId,
    versionStatus: knowledgeDocumentVersions.status,
    version: knowledgeDocumentVersions.version
  }).from(knowledgeChunks)
    .innerJoin(knowledgeDocumentVersions, eq(knowledgeDocumentVersions.id, knowledgeChunks.versionId))
    .where(eq(knowledgeChunks.id, chunkId)).limit(1);
  if (!row) throw new NotFoundError("知识分块不存在");
  assertKnowledgeVersionEditable({ status: row.versionStatus });
  return row;
}

/** 按别名词典重算分块关键词/别名/锚点/检索文本，并重建分块术语（与解析 worker 标注规则一致） */
async function relabelChunk(
  db: DbExecutor,
  chunkId: string,
  content: string,
  sourceSection: string | null,
  headingLevel: number,
  citationAnchor: string | null,
  keywordsOverride?: string[]
) {
  const rows = await db.select({ term: knowledgeAliases.term, alias: knowledgeAliases.alias })
    .from(knowledgeAliases).where(eq(knowledgeAliases.enabled, true));
  const aliases = rows.map((row) => ({ term: row.term, alias: row.alias }));
  const extraction = extractKeywords(content, aliases);
  const keywords = keywordsOverride ?? extraction.keywords;
  const anchors = extractAnchors(content);
  await db.update(knowledgeChunks).set({
    sourceSection,
    headingLevel,
    searchText: normalizeSearchText(content),
    keywords,
    aliasTerms: extraction.aliasTerms,
    citationAnchor: citationAnchor ?? anchors[0] ?? null,
    editedAt: new Date()
  }).where(eq(knowledgeChunks.id, chunkId));
  await db.delete(knowledgeChunkTerms).where(eq(knowledgeChunkTerms.chunkId, chunkId));
  const termValues = [
    ...keywords.map((term) => ({ chunkId, term, termType: "KEYWORD" as const, weight: 0 })),
    ...extraction.aliasTerms.map((term) => ({ chunkId, term, termType: "SYNONYM" as const, weight: 0 }))
  ];
  if (termValues.length > 0) await db.insert(knowledgeChunkTerms).values(termValues);
}

/** 重排版本内所有分块的 chunkIndex（0..n-1，按当前顺序补齐，保证唯一索引连续） */
async function renumberChunks(db: DbExecutor, versionId: string) {
  const rows = await db.select({ id: knowledgeChunks.id, chunkIndex: knowledgeChunks.chunkIndex })
    .from(knowledgeChunks).where(eq(knowledgeChunks.versionId, versionId))
    .orderBy(knowledgeChunks.chunkIndex);
  for (let index = 0; index < rows.length; index++) {
    if (rows[index]!.chunkIndex !== index) {
      await db.update(knowledgeChunks).set({ chunkIndex: index }).where(eq(knowledgeChunks.id, rows[index]!.id));
    }
  }
}

async function writeChunkEditAudit(
  db: DbExecutor,
  chunkId: string,
  editType: KnowledgeChunkEditType,
  actor: AuthUser,
  beforeJson: Record<string, unknown> | null,
  afterJson: Record<string, unknown> | null,
  note?: string | null
) {
  await db.insert(knowledgeChunkEdits).values({
    chunkId,
    editType,
    note: note ?? null,
    beforeJson,
    afterJson,
    createdById: actor.id
  });
}

/** PATCH /chunks/:chunkId：人工调整分块元数据（标题路径/关键词/锚点/标注/标记错误切片） */
export async function updateChunkMetadata(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  chunkId: string,
  input: {
    keywords?: string[];
    heading?: string | null;
    headingLevel?: number;
    citationAnchor?: string | null;
    annotation?: string | null;
    invalid?: boolean;
    invalidReason?: string | null;
  }
) {
  await requireEditableChunk(app, chunkId);
  const [current] = await app.db.select().from(knowledgeChunks).where(eq(knowledgeChunks.id, chunkId)).limit(1);
  if (!current) throw new NotFoundError("知识分块不存在");

  const nextInvalid = input.invalid ?? current.invalid;
  const nextInvalidReason = input.invalidReason === undefined ? current.invalidReason : input.invalidReason;
  if (nextInvalid && !nextInvalidReason) {
    throw new ForbiddenError("标记错误切片时必须填写原因");
  }

  return app.db.transaction(async (tx) => {
    await relabelChunk(
      tx,
      chunkId,
      current.content,
      input.heading === undefined ? current.sourceSection : input.heading,
      input.headingLevel ?? current.headingLevel,
      input.citationAnchor === undefined ? current.citationAnchor : input.citationAnchor,
      input.keywords
    );
    const [updated] = await tx.update(knowledgeChunks).set({
      annotation: input.annotation === undefined ? current.annotation : input.annotation,
      invalid: nextInvalid,
      invalidReason: nextInvalidReason,
      editedById: actor.id,
      editedAt: new Date()
    }).where(eq(knowledgeChunks.id, chunkId)).returning();
    const editType: KnowledgeChunkEditType =
      nextInvalid === true && current.invalid === false ? "FLAG_INVALID" : "META_EDIT";
    await writeChunkEditAudit(
      tx, chunkId, editType, actor,
      {
        sourceSection: current.sourceSection,
        headingLevel: current.headingLevel,
        keywords: current.keywords,
        aliasTerms: current.aliasTerms,
        citationAnchor: current.citationAnchor,
        annotation: current.annotation,
        invalid: current.invalid,
        invalidReason: current.invalidReason
      },
      {
        sourceSection: updated!.sourceSection,
        headingLevel: updated!.headingLevel,
        keywords: updated!.keywords,
        aliasTerms: updated!.aliasTerms,
        citationAnchor: updated!.citationAnchor,
        annotation: updated!.annotation,
        invalid: updated!.invalid,
        invalidReason: updated!.invalidReason
      },
      input.annotation === undefined ? (nextInvalid ? nextInvalidReason : null) : input.annotation
    );
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CHUNK_EDITED, targetType: "knowledge_chunk", targetId: chunkId,
      beforeJson: { versionId: current.versionId, chunkIndex: current.chunkIndex, invalid: current.invalid },
      afterJson: { versionId: current.versionId, chunkIndex: updated!.chunkIndex, invalid: updated!.invalid }
    });
    return updated!;
  });
}

/** POST /chunks/:chunkId/split：按 content 字符位置拆分（TABLE 结构化分块禁止拆分） */
export async function splitChunk(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  chunkId: string,
  at: number,
  heading?: string
) {
  await requireEditableChunk(app, chunkId);
  const [current] = await app.db.select().from(knowledgeChunks).where(eq(knowledgeChunks.id, chunkId)).limit(1);
  if (!current) throw new NotFoundError("知识分块不存在");
  if (current.contentType === "TABLE") {
    throw new ConflictError("表格分块为结构化内容，禁止按字符位置拆分；表格拆分规则需另行配置");
  }
  const first = current.content.slice(0, at).trim();
  const second = current.content.slice(at).trim();
  if (!first || !second) throw new ForbiddenError("拆分位置会生成空分块，请调整拆分位置");

  const result = await app.db.transaction(async (tx) => {
    await tx.update(knowledgeChunks).set({
      content: first,
      editedById: actor.id,
      editedAt: new Date()
    }).where(eq(knowledgeChunks.id, chunkId));
    const [secondRow] = await tx.insert(knowledgeChunks).values({
      documentId: current.documentId,
      versionId: current.versionId,
      projectId: current.projectId,
      chunkIndex: current.chunkIndex + 1,
      content: second,
      sourcePage: current.sourcePage,
      pageEnd: current.pageEnd,
      sourceSection: heading ?? current.sourceSection,
      headingLevel: current.headingLevel,
      contentType: current.contentType,
      searchText: normalizeSearchText(second),
      keywords: [],
      aliasTerms: [],
      citationAnchor: null,
      metadata: current.metadata,
      sortWeight: 0,
      editedById: actor.id,
      editedAt: new Date()
    }).returning();
    await relabelChunk(tx, chunkId, first, current.sourceSection, current.headingLevel, current.citationAnchor);
    await relabelChunk(tx, secondRow!.id, second, heading ?? current.sourceSection, current.headingLevel, null);
    await renumberChunks(tx, current.versionId);
    await writeChunkEditAudit(
      tx, chunkId, "SPLIT", actor,
      { chunkIndex: current.chunkIndex, contentLength: current.content.length, content: current.content.slice(0, 80) },
      {
        at,
        first: { chunkId, chunkIndex: current.chunkIndex, content: first.slice(0, 80) },
        second: { chunkId: secondRow!.id, content: second.slice(0, 80) }
      },
      heading ? `拆分位置 ${at}，第二块标题：${heading}` : `按字符位置 ${at} 拆分`
    );
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CHUNK_SPLIT, targetType: "knowledge_chunk", targetId: chunkId,
      beforeJson: { versionId: current.versionId, chunkIndex: current.chunkIndex },
      afterJson: { versionId: current.versionId, firstChunkId: chunkId, secondChunkId: secondRow!.id }
    });
    return tx.select().from(knowledgeChunks)
      .where(inArray(knowledgeChunks.id, [chunkId, secondRow!.id])).orderBy(knowledgeChunks.chunkIndex);
  });
  return { chunks: result };
}

/** POST /chunks/:chunkId/merge：把当前分块并入目标分块（TABLE 结构化分块禁止合并） */
export async function mergeChunks(
  app: FastifyInstance,
  request: FastifyRequest,
  actor: AuthUser,
  chunkId: string,
  intoChunkId: string
) {
  if (intoChunkId === chunkId) throw new ForbiddenError("不能将分块合并到自身");
  const source = await requireEditableChunk(app, chunkId);
  const target = await requireEditableChunk(app, intoChunkId);
  if (source.versionId !== target.versionId) throw new ConflictError("只能合并同一版本内的分块");

  const [sourceRow, targetRow] = await Promise.all([
    app.db.select().from(knowledgeChunks).where(eq(knowledgeChunks.id, chunkId)).limit(1),
    app.db.select().from(knowledgeChunks).where(eq(knowledgeChunks.id, intoChunkId)).limit(1)
  ]);
  if (!sourceRow[0] || !targetRow[0]) throw new NotFoundError("知识分块不存在");
  if (sourceRow[0].contentType === "TABLE" || targetRow[0].contentType === "TABLE") {
    throw new ConflictError("表格分块为结构化内容，禁止合并");
  }
  const sourceChunk = sourceRow[0];
  const targetChunk = targetRow[0];
  const ordered = [sourceChunk, targetChunk].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const mergedContent = ordered.map((row) => row.content).join("\n").trim();

  return app.db.transaction(async (tx) => {
    await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.id, chunkId));
    await tx.delete(knowledgeChunkTerms).where(eq(knowledgeChunkTerms.chunkId, chunkId));
    await tx.update(knowledgeChunks).set({
      content: mergedContent,
      editedById: actor.id,
      editedAt: new Date()
    }).where(eq(knowledgeChunks.id, intoChunkId));
    await relabelChunk(
      tx, intoChunkId, mergedContent, targetChunk.sourceSection, targetChunk.headingLevel, targetChunk.citationAnchor
    );
    await renumberChunks(tx, source.versionId);
    await writeChunkEditAudit(
      tx, chunkId, "MERGE", actor,
      { merged: [sourceChunk.id, targetChunk.id].sort() },
      { intoChunkId, content: mergedContent.slice(0, 80) },
      `分块并入 ${intoChunkId}`
    );
    await writeAuditLog({
      db: tx, request, actor,
      action: AUDIT_ACTIONS.KNOWLEDGE_CHUNK_MERGED, targetType: "knowledge_chunk", targetId: intoChunkId,
      beforeJson: { versionId: source.versionId, sourceChunkId: chunkId, targetChunkId: intoChunkId },
      afterJson: { versionId: source.versionId, targetChunkId: intoChunkId, mergedContentLength: mergedContent.length }
    });
    const [updated] = await tx.select().from(knowledgeChunks).where(eq(knowledgeChunks.id, intoChunkId)).limit(1);
    return updated!;
  });
}
