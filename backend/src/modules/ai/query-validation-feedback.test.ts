import { expect, it } from "vitest";
import { customerQueryValidationFeedback } from "./query-validation-feedback.js";
import type { SemanticQuery } from "../thermal/semantic-query.js";
it("墙体名称与大概厚度的校验失败，只问实际缺项，不要求原页或型号，不改变原约束", () => {
  const query = { queryMode: "NEW_QUERY", intent: "REFERENCE_LOOKUP", confidence: .95, preferences: [], unresolved: [],
    constraints: [{ type: "ENTITY", operation: "SET", field: "substrateMaterial", entityText: "某混凝土墙", evidence: "某混凝土墙", hard: true, confidence: .95 },
      { type: "THICKNESS", operation: "SET", field: "substrateThickness", operator: "APPROX", value: 180, evidence: "约十八厘米", hard: true, confidence: .95 }] } as SemanticQuery;
  const issues = [{ field: "substrateMaterial", reason: "原始身份校验失败" }, { field: "substrateThickness", reason: "原始精度校验失败" }];
  const before = structuredClone({ query, issues });
  const answer = customerQueryValidationFeedback(issues, query).join("");
  expect(answer).toContain("某混凝土墙"); expect(answer).toContain("墙厚也需要准确值");
  expect(answer).not.toContain("正式目录"); expect(answer).not.toContain("原页");
  expect({ query, issues }).toEqual(before);
});
it("不属于墙体缺项的校验继续保留真实原因，不能覆盖工程事实错误", () => {
  expect(customerQueryValidationFeedback([{ field: "metric", reason: "数值证据不足" }])).toEqual(["数值证据不足"]);
});

it("未知构造名称只解释该缺项，保留其他校验和原始查询，不输出内部诊断", () => {
  const query = { queryMode: "NEW_QUERY", intent: "REFERENCE_LOOKUP", confidence: .95, preferences: [], unresolved: [],
    constraints: [{ type: "ENTITY", operation: "SET", field: "schemeCode", entityText: "用户描述的某做法", evidence: "用户描述的某做法", hard: true, confidence: .95 },
      { type: "THICKNESS", operation: "SET", field: null, operator: "EXACT", value: 28, evidence: "28mm", hard: true, confidence: .95 }] } as SemanticQuery;
  const issues = [{ field: "schemeCode", reason: "指定对象对应多个记录或未匹配正式目录，请确认具体对象。" }, { field: "metric", reason: "指标尚未核验" }];
  const before = structuredClone({query, issues});
  const answer = customerQueryValidationFeedback(issues, query, "用户描述的某做法，28mm");
  expect(answer[0]).toContain("用户描述的某做法"); expect(answer[0]).toContain("构造做法");
  expect(answer[0]).not.toContain("指定对象"); expect(answer[1]).toBe("指标尚未核验");
  expect({query, issues}).toEqual(before);
  expect(customerQueryValidationFeedback(issues, query, "不含该名称")[0]).toBe(issues[0]!.reason);
});
