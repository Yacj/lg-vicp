/**
 * 采集记录的 AI 摘要。
 *
 * 只在数据源显式开启 `aiSummaryEnabled` 时调用：把公告正文压成一句摘要，
 * 并按关键词抽出「从正文里找到了什么」。模型未配置或调用失败一律返回 null，
 * 调用方回退到截断摘要，采集流程不因为模型问题失败。
 */
import { generateText } from "ai";
import type { Database } from "../../../db/client.js";
import { resolveAgentModelOrNull } from "../../ai-config/ai-config.service.js";
import { languageModelCallOptions } from "../../ai-config/ai-task-runtime-policy.js";

export type CollectionKeywordFinding = { keyword: string; value: string };

export type CollectionAiSummary = {
  summary: string;
  findings: CollectionKeywordFinding[];
  model: string;
};

/** 政务公告正文动辄上万字，按 6000 字截断足够覆盖关键条款，也不会把上下文撑爆 */
const MAX_INPUT_CHARS = 6000;
const MAX_FINDINGS = 12;
const MAX_SUMMARY_CHARS = 400;
const MAX_FINDING_VALUE_CHARS = 120;
/** 巡采里单条摘要最多等 20 秒，超时就退回截断摘要，不能拖垮整次运行 */
const SUMMARY_TIMEOUT_MS = 20_000;

const SYSTEM_PROMPT = [
  "你在整理政府采购、土地出让、招投标类公告。",
  "只依据给定正文作答，不要补充外部知识，不要臆测没有出现过的数字。",
  "输出必须是单个 JSON 对象，不要 Markdown、不要代码块、不要解释。"
].join("");

function buildPrompt(input: { title: string; text: string; keywords: string[] }): string {
  const keywordList = input.keywords.length > 0 ? input.keywords.join("、") : "（未配置）";
  return [
    "任务一：summary —— 用不超过 120 字的中文说明这条公告讲了什么：",
    "谁发布的、什么地块或项目、公告编号、关键时间、关键要求。不要复述导航文字。",
    "任务二：findings —— 从正文中抽取与下面关键词相关的信息点。",
    `keyword 必须是这些词之一：${keywordList}；value 是原文里对应的值（尽量短）。`,
    "正文里没有出现的关键词不要编造，宁可不给。",
    "",
    '输出格式：{"summary":"…","findings":[{"keyword":"土地位置","value":"某区某路东侧"}]}',
    "",
    `标题：${input.title}`,
    "正文：",
    input.text
  ].join("\n");
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 解析模型输出。模型偶尔会套一层 ```json 或加说明文字，这里取第一个 JSON 对象，
 * 结构不对就返回 null（调用方回退），不做「尽力猜」。
 */
export function parseAiSummaryPayload(raw: string): {
  summary: string;
  findings: CollectionKeywordFinding[];
} | null {
  if (!raw) return null;
  const text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;

  const record = parsed as Record<string, unknown>;
  const summary = asText(record.summary).replace(/\s+/g, " ").slice(0, MAX_SUMMARY_CHARS);
  if (summary.length < 4) return null;

  const seen = new Set<string>();
  const findings: CollectionKeywordFinding[] = [];
  for (const item of Array.isArray(record.findings) ? record.findings : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const keyword = asText(row.keyword);
    const value = asText(row.value).replace(/\s+/g, " ").slice(0, MAX_FINDING_VALUE_CHARS);
    if (!keyword || !value) continue;
    const key = `${keyword}\u0000${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ keyword, value });
    if (findings.length >= MAX_FINDINGS) break;
  }

  return { summary, findings };
}

/**
 * 生成一条摘要。返回 null 表示「这次不做 AI 摘要」，调用方按原逻辑用截断摘要，
 * 不把模型故障当成采集失败。
 */
export async function summarizeCollectionPage(
  db: Database,
  input: { title: string; text: string; keywords: string[] }
): Promise<CollectionAiSummary | null> {
  if (!input.text.trim()) return null;

  let model;
  try {
    model = await resolveAgentModelOrNull(db);
  } catch {
    return null;
  }
  if (!model) return null;

  try {
    const result = await generateText({
      model: model.languageModel,
      system: SYSTEM_PROMPT,
      prompt: buildPrompt({
        title: input.title.slice(0, 200),
        text: input.text.slice(0, MAX_INPUT_CHARS),
        keywords: input.keywords.slice(0, 20)
      }),
      ...languageModelCallOptions("SUMMARY"),
      timeout: SUMMARY_TIMEOUT_MS
    });
    const parsed = parseAiSummaryPayload(result.text ?? "");
    if (!parsed) return null;

    // 只保留用户配置过的关键词，避免模型自己发明标签
    const allowed = new Set(input.keywords.map((item) => item.trim()).filter(Boolean));
    return {
      summary: parsed.summary,
      findings:
        allowed.size > 0
          ? parsed.findings.filter((item) => allowed.has(item.keyword))
          : parsed.findings,
      model: model.modelDisplayName || model.modelId
    };
  } catch {
    return null;
  }
}

/** 从记录 rawDataJson 里读回已存的 AI 摘要，结构不对就当没有 */
export function readStoredAiSummary(raw: unknown): {
  summary: string;
  findings: CollectionKeywordFinding[];
  model: string | null;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const stored = (raw as Record<string, unknown>).aiSummary;
  if (!stored || typeof stored !== "object") return null;
  const row = stored as Record<string, unknown>;
  const summary = asText(row.text);
  if (!summary) return null;

  const findings: CollectionKeywordFinding[] = [];
  for (const item of Array.isArray(row.findings) ? row.findings : []) {
    if (!item || typeof item !== "object") continue;
    const finding = item as Record<string, unknown>;
    const keyword = asText(finding.keyword);
    const value = asText(finding.value);
    if (keyword && value) findings.push({ keyword, value });
  }
  return {
    summary,
    findings: findings.slice(0, MAX_FINDINGS),
    model: asText(row.model) || null
  };
}
