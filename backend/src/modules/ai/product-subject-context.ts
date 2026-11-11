import { and, eq } from "drizzle-orm";
import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { aiConversations, aiMessages, catalogProducts } from "../../db/schema.js";
import { messageChronology } from "./message-chronology.js";
import { describeNumberRoles } from "../thermal/semantic-query.js";
import { requestedSpecClasses } from "./product-class-filter.js";
import { languageModelSamplingOptions } from "../ai-config/ai-task-runtime-policy.js";
import type { DomainTurnSemantic } from "./ai-domain-semantic.js";

type Scope = Pick<typeof aiConversations.$inferSelect, "id" | "userId" | "clientApp" | "projectId">;
type Context = { app: FastifyInstance; user: { id: string }; conversation: Scope };
export type CatalogSubject = { key: string; names: readonly string[] };
export type ProductSubjectBinding = { currentMessageId: string; sourceMessageId: string; text: string; createdAt: string };
type SubjectMessage = { id: string; content: string; createdAt: Date; conversationId: string; userId: string | null; clientApp: string; projectId: string | null };

/** 只绑定紧邻用户原话中的唯一目录名称，不把它当成已读取事实、参数或操作授权。 */
export function bindRecentProductSubject(rows: readonly SubjectMessage[], currentMessageId: string, scope: Scope,
  subjects: readonly CatalogSubject[], now = Date.now()) {
  const [current, source] = rows;
  if (!current || !source || current.id !== currentMessageId || current.id === source.id
    || rows.some(row => row.conversationId !== scope.id || row.userId !== scope.userId || row.clientApp !== scope.clientApp
      || row.projectId !== scope.projectId || !Number.isFinite(row.createdAt.getTime()) || now < row.createdAt.getTime()
      || now - row.createdAt.getTime() > 24 * 3600_000) || source.createdAt > current.createdAt
    // 带数值或型号的原需求仍走原有查询/澄清合同，不从这里捡名称后丢掉原约束。
    || describeNumberRoles(source.content).length || requestedSpecClasses(source.content).length) return undefined;
  const matches = subjects.flatMap(subject => {
    const names = subject.names.filter(name => name.length >= 2 && source.content.includes(name)).sort((a, b) => b.length - a.length);
    return names.length ? [{ key: subject.key, text: names[0]! }] : [];
  });
  if (new Set(matches.map(match => match.key)).size !== 1) return undefined;
  return { currentMessageId, sourceMessageId: source.id, text: matches[0]!.text,
    createdAt: source.createdAt.toISOString(), sourceText: source.content };
}

export async function readRecentProductSubject(ctx: Context, currentMessageId: string | undefined, subjects?: readonly CatalogSubject[]) {
  if (!currentMessageId || ctx.user.id !== ctx.conversation.userId) return undefined;
  const vocabulary = subjects ?? (await ctx.app.db.select({ id: catalogProducts.id, name: catalogProducts.name }).from(catalogProducts)
    .where(eq(catalogProducts.status, "ACTIVE"))).map(row => ({ key: row.id, names: [row.name] }));
  const rows = await ctx.app.db.select({ id: aiMessages.id, content: aiMessages.content, createdAt: aiMessages.createdAt,
    userId: aiMessages.userId, conversationId: aiMessages.conversationId, clientApp: aiConversations.clientApp, projectId: aiConversations.projectId })
    .from(aiMessages).innerJoin(aiConversations, eq(aiMessages.conversationId, aiConversations.id))
    .where(and(eq(aiConversations.id, ctx.conversation.id), eq(aiConversations.userId, ctx.user.id),
      eq(aiMessages.userId, ctx.user.id), eq(aiMessages.role, "USER"), eq(aiMessages.status, "COMPLETED")))
    .orderBy(...messageChronology("DESC")).limit(2);
  return bindRecentProductSubject(rows, currentMessageId, ctx.conversation, vocabulary);
}

export function subjectProductQuery(subject: ProductSubjectBinding, granularity: "CATALOG" | "SERIES" | "PRODUCT" = "PRODUCT") {
  return { scope: "IDENTITY" as const, entityText: subject.text, granularity, evidence: subject.text };
}
export function canReadSubject(semantic: DomainTurnSemantic) {
  return (semantic.intent === "PRODUCT_DETAIL" || semantic.intent === "PRODUCT_DISCOVERY") && semantic.requestedEffect === "READ_ONLY"
    && semantic.confidence >= .8 && !!semantic.productQuery && semantic.productQuery.scope !== "CATEGORY"
    && semantic.relation !== "SWITCH_TOPIC" && semantic.relation !== "CANCEL" && !semantic.guidance
    && !semantic.pageQuery && !semantic.parameterQuery && !semantic.factRead && !semantic.calculationRequest && !semantic.calculationRead
    && !semantic.effectRequest && !semantic.complianceCheck?.required && !semantic.constraintPatch.length
    && semantic.reference.scope === "NONE" && !semantic.reference.items.length
    && (!semantic.productContinuation || semantic.productContinuation.action === "PARAMETERS");
}
const referenceSchema = z.object({ reference: z.enum(["PREVIOUS_SUBJECT", "KEEP"]), confidence: z.number().min(0).max(1),
  evidence: z.string().min(1).max(2000) }).strict();
export function bindProductSubjectReference(message: string, semantic: DomainTurnSemantic, subject: ProductSubjectBinding, raw: unknown) {
  const review = referenceSchema.safeParse(raw);
  if (!canReadSubject(semantic) || !review.success || review.data.reference !== "PREVIOUS_SUBJECT"
    || review.data.confidence < .9 || review.data.evidence !== message) return semantic;
  return { ...semantic, relation: "CONTINUE" as const,
    productQuery: { ...semantic.productQuery!, scope: "IDENTITY" as const, entityText: subject.text, evidence: message },
    confidence: Math.min(semantic.confidence, review.data.confidence) };
}
export async function reviewProductSubjectReference(model: LanguageModel, message: string, semantic: DomainTurnSemantic,
  subject: ProductSubjectBinding & { sourceText: string }, abortSignal: AbortSignal) {
  const result = await generateObject({ model, output: "no-schema", maxRetries: 0, abortSignal,
    ...languageModelSamplingOptions("SEMANTIC_QUERY"),
    system: `只核对当前产品阅读是否指向紧邻用户原话中已经提过的产品。输出JSON：${JSON.stringify(z.toJSONSchema(referenceSchema))}。PREVIOUS_SUBJECT只表示同一产品的省略、代词或带本轮规格条件的口语指代；不能把称呼、指代词、厚度和参数要求拼成新的正式产品名。明确换产品、提出新的实际名称、取消话题、多个可能对象或无法确定时KEEP。上一轮只是用户提过名字，并没有证明任何产品事实或适用性。只判指代，不输出名称、ID、数值、参数条件或操作授权；本轮所有规格条件保持，由Backend验证。evidence必须完整逐字保留当前消息，不能截掉限定。`,
    prompt: JSON.stringify({ message, previousUserStatement: subject.sourceText, previousSubject: subject.text, currentQuery: semantic.productQuery }) });
  return bindProductSubjectReference(message, semantic, subject, result.object);
}

/** Service独立回读相同的用户消息/范围/时效，不能只相信Semantic给出的旧名称。 */
export async function verifyProductSubject(ctx: Context, binding: ProductSubjectBinding) {
  const fresh = await readRecentProductSubject(ctx, binding.currentMessageId);
  if (!fresh || fresh.sourceMessageId !== binding.sourceMessageId || fresh.text !== binding.text || fresh.createdAt !== binding.createdAt)
    throw new Error("上次提到的产品范围已变化，请重新核对产品名称");
  return fresh;
}
