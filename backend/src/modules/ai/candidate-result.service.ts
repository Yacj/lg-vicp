import { validateCandidateAgainstQueryState, type ThermalQueryState } from "../thermal/thermal-query-state.js";
import { currentConfirmedPageLookup } from "./confirmed-page-lookup-state.js";
import type { ToolRuntimeContext } from "./tools/tool-runtime.js";
import { saveConversationTaskState } from "./ai-conversation-state.service.js";
import type { LastReferenceLookup } from "./conversation-task.js";
import { recordCandidateResult, assertSolutionAccess } from "./solution-state.service.js";
import { loadActiveTask, selectionTaskDto } from "../selection/selection-task.service.js";
import { constructionSchemes, knowledgeDocumentVersions, knowledgePages, taskParts, thermalReferenceRows } from "../../db/schema.js";
import { and, eq, inArray, like } from "drizzle-orm";
import { hasPublishedReferenceSource } from "./published-reference-source.js";
import { getConversationTaskState } from "./ai-conversation-state.service.js";
import { referenceRowsStillCurrent } from "./reference-candidate-source.service.js";
import { readConsumableReferencePages, toReferencePageBlock } from "./ai-reference-pages.service.js";

export type CandidateResultContext = Pick<ToolRuntimeContext, "app" | "request" | "user" | "conversation" | "taskState" | "onEvent"> & { candidatePublication?: "READ_ONLY_ADVICE" };
/** Candidate Result不表达选择/Final/方案阶段，也不含签名URL。 */
export function candidateResultDto(lookup: LastReferenceLookup, latestQuery?: ThermalQueryState) {
  return { queryRevision: lookup.candidateQueryRevision, matchesCurrentQuery: !latestQuery || lookup.candidates.every(candidate =>
    validateCandidateAgainstQueryState(candidate, latestQuery).passed), candidates: lookup.candidates.map((candidate, index) => ({
    // 仅说明当前来源资格，不构成CONFIRM授权；最终仍由事务内来源/版本重验决定。
    confirmationEligible: candidate.sourceType === "CALCULATED" ? Boolean(candidate.calculationId)
      : candidate.referenceKind !== "KNOWLEDGE_PAGE" && Boolean(candidate.sourcePageId && candidate.sourceVersionId && candidate.optionId || hasPublishedReferenceSource(candidate)),
    candidateId: candidate.id, position: index + 1, sourceType: candidate.sourceType ?? "REFERENCE",
    referenceKind: candidate.referenceKind ?? "THERMAL_ROW", sourceVersionId: candidate.sourceVersionId,
    // 空字符串不能用 ?? 兜底，否则构造编号会以「未标注」出现在客户面前
    constructionCode: candidate.constructionCode?.trim() || candidate.schemeCode?.trim() || null, schemeName: candidate.schemeName, systemName: candidate.systemName,
    substrateMaterial: candidate.substrateMaterial, substrateThickness: candidate.substrateThickness,
    inputThicknessLayerName: candidate.inputThicknessLayerName, productThermalResistanceScope: candidate.productThermalResistanceScope,
    productName: candidate.productName,
    thicknessMm: candidate.thicknessMm,
    productThermalResistance: candidate.productThermalResistance, totalThermalResistance: candidate.totalThermalResistance,
    kValue: candidate.kValue, sourcePageId: candidate.sourcePageId, sourcePageLabel: candidate.sourcePageLabel,
    optionId: candidate.optionId, calculationId: candidate.calculationId
  })) };
}
/** 历史重载只恢复当前有效正式候选；旧revision、过期、撤回或项目改变均不复活。 */
export async function currentCandidateResult(ctx: CandidateResultContext) {
  const conversation = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
  const taskState = await getConversationTaskState(ctx.app, conversation.id);
  const lookup = taskState.lastReferenceLookup;
  if (!lookup?.candidateQueryRevision || lookup.candidateResultInvalid || lookup.projectId !== conversation.projectId
    || !Number.isFinite(Date.parse(lookup.createdAt)) || Date.now() - Date.parse(lookup.createdAt) > 24 * 3600_000
    || Date.parse(lookup.createdAt) > Date.now() + 60_000) {
    return null;
  }
  const eligibleIds = new Set(candidateResultDto(lookup).candidates.filter(candidate => candidate.confirmationEligible).map(candidate => candidate.candidateId));
  const candidates = lookup.candidates.filter(candidate => eligibleIds.has(candidate.id));
  if (!await referenceRowsStillCurrent(ctx.app.db, candidates, { userId: ctx.user.id, projectId: conversation.projectId })) return null;
  const { emitReferencePages } = await import("./tools/thermal-calculate.tool.js");
  const verified = await emitReferencePages({ app: ctx.app, conversation }, candidates);
  const ids = new Set(verified.candidates.filter(candidate => {
    const saved = candidates.find(item => item.id === candidate.id)!;
    return saved.optionId === candidate.optionId && saved.sourceVersionId === candidate.sourceVersionId;
  }).map(candidate => candidate.id));
  const latest = currentConfirmedPageLookup(taskState.confirmedPageLookup, conversation);
  const latestQuery = latest && Date.parse(latest.createdAt) >= Date.parse(lookup.createdAt) ? latest.requestQuery ?? latest.query : undefined;
  const dto = candidateResultDto(lookup, latestQuery);
  return { ...dto, candidates: dto.candidates.filter(candidate => ids.has(candidate.candidateId)) };
}
export async function publishCandidateResult(ctx: CandidateResultContext, snapshot: LastReferenceLookup, append = false) {
  let lookup: LastReferenceLookup;
  let solutionState = null;
  if (ctx.candidatePublication === "READ_ONLY_ADVICE") {
    const conversation = await assertSolutionAccess(ctx.app.db, ctx.user, ctx.conversation.id);
    if (conversation.projectId !== ctx.conversation.projectId) throw new Error("会话所属项目已变化，请重新查询。");
    lookup = { ...snapshot, candidateQueryRevision: (ctx.taskState?.lastReferenceLookup?.candidateQueryRevision ?? 0) + 1, projectId: conversation.projectId };
    await saveConversationTaskState(ctx.app, ctx.conversation.id, { ...(ctx.taskState ?? { taskType: "GENERAL" }), lastReferenceLookup: lookup,
      pendingAdviceGoal: undefined, adviceBusinessContext: undefined });
  } else if (ctx.user.clientType === "C_APP" || ctx.user.clientType === "PC_AI") {
    const active = await loadActiveTask(ctx.app.db, ctx.user.id, ctx.conversation.id);
    if (active && !selectionTaskDto(active.task, active.parts).progress.canEnterStep4) {
      ctx.onEvent?.("solution_state", { selectionTask: selectionTaskDto(active.task, active.parts) });
      return { lookup: snapshot, solutionState: null };
    }
    const recorded = await recordCandidateResult(ctx, snapshot, append);
    if (active) await settleSelectionPart(ctx.app.db, active, snapshot.candidates.length > 0 ? "READY" : "NO_MATCH");
    lookup = recorded.lookup;
    solutionState = recorded.solutionState;
  } else {
    lookup = { ...snapshot, candidateQueryRevision: (ctx.taskState?.lastReferenceLookup?.candidateQueryRevision ?? 0) + 1,
      projectId: ctx.conversation.projectId };
    await saveConversationTaskState(ctx.app, ctx.conversation.id, { ...(ctx.taskState ?? { taskType: "GENERAL" }), lastReferenceLookup: lookup });
  }
  ctx.taskState ??= { taskType: "GENERAL" };
  ctx.taskState.lastReferenceLookup = lookup;
  ctx.onEvent?.("reference_candidates", candidateResultDto(lookup));
  if (solutionState) ctx.onEvent?.("solution_state", { solutionState });
  /**
   * 分层口径没有参考页（当量走 referenceQuery 那条路，分层不经过），
   * 客户看到「具体数值见上方表格」但上方是空的。
   *
   * 补发必须**精确**：按候选构造编号找页，并且只保留 renderModel 里真有该构造的页；
   * 每个构造只取首页，避免同一张表在多个页/多个版本里重复出现
   * （实测 2026-12-01 早期版本按 parsedText 模糊匹配，一次发出 10 页、还混进别的体系）。
   */
  try {
    /**
     * 候选里的构造编号字段叫 `constructionCode`，不是 `schemeCode`
     * （两边都写成 schemeCode 时永远拿到 undefined，页就一页都找不到，
     *  实测 2026-12-01：分层 0 页、当量 4 页，差别只在这条）。
     */
    const wanted = (lookup.candidates ?? []).filter(candidate => candidate.constructionCode);
    if (wanted.length) {
      /**
       * 同一构造编号可能有多条候选（不同 K / 不同厚度），只留第一条会让后面的高亮全部落空
       * （实测只命中 1 页）。按编号分组保存，匹配时任一条的 K 命中即可。
       */
      type WantedCandidate = { constructionCode: string, systemName?: string | null, thicknessMm?: number | null, kValue?: number | null };
      const byCode = new Map<string, WantedCandidate[]>();
      for (const candidate of wanted) {
        const code = String(candidate.constructionCode).replace(/^外墙/, "");
        byCode.set(code, [...(byCode.get(code) ?? []), candidate as WantedCandidate]);
      }
      const pageIds: string[] = [];
      for (const code of byCode.keys()) {
        const hits = await ctx.app.db.select({ id: knowledgePages.id }).from(knowledgePages)
          .where(and(eq(knowledgePages.parseStatus, "PARSED"), like(knowledgePages.parsedText, `%${code}%`))).limit(3);
        for (const hit of hits) {
          if (!pageIds.includes(hit.id)) pageIds.push(hit.id);
          if (pageIds.length >= 8) break;
        }
        if (pageIds.length >= 8) break;
      }
      console.log("[BAK_DEBUG] wanted=%d codes=%j pageIds=%d", wanted.length, [...byCode.keys()], pageIds.length);
      console.log("[BAK_DEBUG] wanted=%d codes=%j pageIds=%d", wanted.length, [...byCode.keys()], pageIds.length);
      if (pageIds.length) {
        const rows = await readConsumableReferencePages(ctx.app, pageIds, ctx.conversation.projectId ?? null, { allowNonCurrent: true });
        const blocks = await Promise.all(rows.map(row => toReferencePageBlock(ctx.app, row)));
        /** 每个构造只保留第一张含它的页，其余丢弃 */
        const kept: typeof blocks = [];
        const covered = new Set<string>();
        for (const block of blocks) {
          const codes = new Set((block.renderModel?.constructions ?? [])
            .map(item => String(item.constructionCode ?? "").replace(/^外墙/, "")).filter(Boolean));
          const fresh = [...codes].filter(code => byCode.has(code) && !covered.has(code));
          if (!fresh.length) continue;
          for (const code of fresh) covered.add(code);
          /**
           * 两个修正：
           * ① 页里的 systemName 常是构造编号本身（「外墙A1-1」），前端会用它是当标题显示，
           *    客户看到的就是一串编号而不是他选的系统名。这里换成候选登记的系统名。
           * ② 补 matches：没有 matches 前端就不出「推荐 xxx：保温厚度 35mm，K 0.262」那块，
           *    客户只看到一张没有任何标记的表。按 K 值对齐（两种口径 K 相同）。
           */
          /**
           * 分层档位要换成库里的 LAYERED 档位：图集页解析出来的 options 是当量表
           * （A1-1 是 15~90mm 共 27 档），分层档是另一套（5~30mm 共 7 档）。
           * 不换的话，分层候选的 K（0.277）在页内根本找不到，表格就没有任何高亮，
           * 客户看到一张全是当量档位、跟他问的分层无关的表。
           */
          const mode = String((lookup as { calculationMode?: string }).calculationMode ?? "");
          let optionsSource = block.renderModel?.constructions ?? [];
          if (mode === "LAYERED") {
            try {
              const codesInPage = optionsSource.map(item => String(item.constructionCode ?? ""));
              const layeredRows = codesInPage.length
                ? await ctx.app.db.select({
                    code: constructionSchemes.schemeCode, thickness: thermalReferenceRows.thicknessMm,
                    productR: thermalReferenceRows.productThermalResistance,
                    totalR: thermalReferenceRows.totalThermalResistance, kValue: thermalReferenceRows.kValue
                  }).from(thermalReferenceRows)
                    .innerJoin(constructionSchemes, eq(constructionSchemes.id, thermalReferenceRows.schemeId))
                    .where(and(inArray(constructionSchemes.schemeCode, codesInPage), eq(thermalReferenceRows.calculationMode, "LAYERED")))
                : [];
              if (layeredRows.length) {
                const grouped = new Map<string, typeof layeredRows>();
                for (const row of layeredRows) grouped.set(row.code, [...(grouped.get(row.code) ?? []), row]);
                optionsSource = optionsSource.map(construction => {
                  const rows = grouped.get(String(construction.constructionCode ?? ""));
                  if (!rows?.length) return construction;
                  return {
                    ...construction,
                    // 分层表里没有「产品整体热阻」这一列，对应字段留空
                    options: rows.map((row, index) => ({
                      optionId: `${construction.constructionId}-l${index}`,
                      thicknessMm: Number(row.thickness),
                      totalThermalResistance: row.totalR == null ? null : Number(row.totalR),
                      kValue: row.kValue == null ? null : Number(row.kValue)
                    }))
                  };
                });
              }
            } catch { /* 取不到就保留当量档位 */ }
          }
          const matched: typeof block = {
            ...block,
            renderModel: block.renderModel ? {
              ...block.renderModel,
              constructions: (block.renderModel.constructions ?? []).map(construction => {
                const code = String(construction.constructionCode ?? "").replace(/^外墙/, "");
                const group = byCode.get(code);
                if (!group?.length) return construction;
                return { ...construction, systemName: String(group[0]!.systemName ?? construction.systemName ?? "") };
              })
            } : block.renderModel
          };
          const matches = (block.renderModel?.constructions ?? []).flatMap(construction => {
            const code = String(construction.constructionCode ?? "").replace(/^外墙/, "");
            const group = byCode.get(code) ?? [];
            const option = (construction.options ?? []).find(item =>
              group.some(candidate => candidate.kValue != null && Math.abs(Number(item.kValue) - Number(candidate.kValue)) < 5e-4));
            if (!option) return [];
            return [{ pageId: block.page.pageId, constructionId: construction.constructionId, optionId: option.optionId, fieldKeys: ["kValue", "totalThermalResistance"] }];
          });
          kept.push((matches.length ? { ...matched, matches } : matched) as typeof blocks[number]);
        }
        console.log("[BAK_DEBUG] rows=%d blocks=%d kept=%d", rows.length, blocks.length, kept.length);
        console.log("[BAK_DEBUG] rows=%d blocks=%d kept=%d", rows.length, blocks.length, kept.length);
        if (kept.length) ctx.onEvent?.("reference_pages", { referencePages: kept });
      }
    }
  } catch (error) {
    ctx.app.log?.warn?.({ errorType: error instanceof Error ? error.name : "UNKNOWN" }, "选型参考页补发失败");
  }

  return { lookup, solutionState };
}

async function settleSelectionPart(
  db: CandidateResultContext["app"]["db"],
  active: NonNullable<Awaited<ReturnType<typeof loadActiveTask>>>,
  outcome: "READY" | "NO_MATCH"
) {
  const part = active.parts.find(item => item.id === active.task.activePartId)
    ?? (active.parts.length === 1 ? active.parts[0] : undefined);
  if (!part) return;
  await db.update(taskParts).set({ readiness: outcome, invalidReason: null, updatedAt: new Date() }).where(eq(taskParts.id, part.id));
}
