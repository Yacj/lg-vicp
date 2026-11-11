import "dotenv/config";
import { describe, expect, it } from "vitest";
import {
  parseAiSummaryPayload,
  readStoredAiSummary,
  summarizeCollectionPage
} from "./collection-site.ai-summary.js";

describe("AI 摘要输出解析", () => {
  it("解析裸 JSON", () => {
    const parsed = parseAiSummaryPayload(
      '{"summary":"霍邱县公开出让一宗国有建设用地使用权。","findings":[{"keyword":"土地位置","value":"某路东侧"}]}'
    );
    expect(parsed?.summary).toContain("霍邱县");
    expect(parsed?.findings).toEqual([{ keyword: "土地位置", value: "某路东侧" }]);
  });

  it("容忍 ```json 代码块与前后说明文字", () => {
    const parsed = parseAiSummaryPayload(
      '好的：\n```json\n{"summary":"某地块挂牌出让公告。","findings":[]}\n```\n以上。'
    );
    expect(parsed?.summary).toBe("某地块挂牌出让公告。");
  });

  it("结构不对或摘要为空时返回 null（调用方回退截断摘要）", () => {
    expect(parseAiSummaryPayload("")).toBeNull();
    expect(parseAiSummaryPayload("抱歉，我无法完成")).toBeNull();
    expect(parseAiSummaryPayload('{"findings":[]}')).toBeNull();
    expect(parseAiSummaryPayload('{"summary":"   "}')).toBeNull();
  });

  it("丢弃空字段与重复信息点，数量有上限", () => {
    const findings = Array.from({ length: 20 }, (_, index) => ({
      keyword: "土地",
      value: `第${index}条`
    }));
    const parsed = parseAiSummaryPayload(
      JSON.stringify({
        summary: "某地块出让公告。",
        findings: [{ keyword: "", value: "x" }, { keyword: "土地", value: "" }, ...findings]
      })
    );
    expect(parsed?.findings).toHaveLength(12);
  });
});

describe("读回已存的 AI 摘要", () => {
  it("结构正确时读回摘要与命中信息", () => {
    const stored = readStoredAiSummary({
      aiSummary: {
        text: "某地块挂牌出让。",
        findings: [{ keyword: "土地用途", value: "工业用地" }],
        model: "deepseek-chat"
      }
    });
    expect(stored).toEqual({
      summary: "某地块挂牌出让。",
      findings: [{ keyword: "土地用途", value: "工业用地" }],
      model: "deepseek-chat"
    });
  });

  it("没有 AI 摘要或结构损坏时返回 null", () => {
    expect(readStoredAiSummary(null)).toBeNull();
    expect(readStoredAiSummary({})).toBeNull();
    expect(readStoredAiSummary({ aiSummary: null })).toBeNull();
    expect(readStoredAiSummary({ aiSummary: { findings: [] } })).toBeNull();
  });
});

describe("未配置模型时不阻塞采集", () => {
  it("没有可用模型时返回 null，由调用方回退", async () => {
    const emptyDb = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({ where: () => ({ orderBy: async () => [] }) })
        })
      })
    };
    await expect(
      summarizeCollectionPage(emptyDb as never, {
        title: "某地块出让公告",
        text: "正文内容",
        keywords: ["土地"]
      })
    ).resolves.toBeNull();
  });
});
