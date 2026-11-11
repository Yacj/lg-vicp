import { describe, expect, it } from "vitest";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_TARGET_TYPE_LABELS,
  getAuditActionLabel,
  getAuditTargetTypeLabel
} from "./audit-labels.js";
import { AUDIT_ACTIONS } from "./constants.js";

describe("审计动作中文化", () => {
  it("已登记的常量全部有中文，避免界面回退成原码", () => {
    const missing = Object.values(AUDIT_ACTIONS).filter(action => !AUDIT_ACTION_LABELS[action]);
    expect(missing).toEqual([]);
  });

  it("热工计算动作已收口（此前硬编码导致漏翻）", () => {
    expect(getAuditActionLabel("thermal.calc_executed")).toBe("执行热工计算");
  });

  it("未登记动作回退原码，便于发现遗漏", () => {
    expect(getAuditActionLabel("unknown.action")).toBe("unknown.action");
  });
});

describe("审计目标类型中文化", () => {
  it("常见目标类型有中文名词", () => {
    expect(getAuditTargetTypeLabel("thermal_calc_record")).toBe("热工计算记录");
    expect(getAuditTargetTypeLabel("ai_message")).toBe("AI 消息");
    expect(getAuditTargetTypeLabel("report")).toBe("报告");
  });

  it("空值与未登记类型分别返回 null 与原码", () => {
    expect(getAuditTargetTypeLabel(null)).toBeNull();
    expect(getAuditTargetTypeLabel(undefined)).toBeNull();
    expect(getAuditTargetTypeLabel("legacy_target")).toBe("legacy_target");
  });

  it("目标类型映射没有空值，避免出现空白文案", () => {
    expect(Object.values(AUDIT_TARGET_TYPE_LABELS).every(label => label.trim().length > 0)).toBe(true);
  });
});
