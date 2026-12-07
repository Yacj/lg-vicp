import { describe, expect, it } from "vitest";
import { isIdentityOrCapabilityQuestion } from "./identity-question.js";
import { decideDomainTurn } from "../modules/ai/ai-domain-turn-decision.js";

/**
 * 线上事故：会话里挂着一个没做完的选型任务时，客户问「介绍下自己」「你好 你是谁」，
 * 收到的却是「要更好地为你推荐，还需要知道项目在哪个城市…」——
 * 选型吸收把任何一句话都当成在补条件，把自我介绍盖掉了。
 *
 * 这组用例锁两件事：
 *   1. 身份/能力问题必须被认出来，才能绕开选型；
 *   2. 带业务词的句子不能被误判，否则真的选型需求会被当成闲聊放走。
 */
describe("身份与能力问题识别", () => {
  it("认出常见的自我介绍问法", () => {
    for (const message of [
      "你是谁",
      "你好 你是谁",
      "你叫什么名字",
      "介绍下自己",
      "介绍一下你自己",
      "说说你能做什么",
      "你能干什么",
      "你能帮我做什么",
      "你可以做什么",
      "你有哪些功能",
      "你都有什么能力",
      "你是干什么的",
      "怎么用你",
    ]) {
      expect(isIdentityOrCapabilityQuestion(message), message).toBe(true);
    }
  });

  it("带业务词的句子不抢答：那是真的在问业务", () => {
    for (const message of [
      "你们能做什么保温系统",
      "你能帮我选外墙方案吗",
      "你能算一下这个构造的传热系数吗",
      "介绍一下Ⅲ型VICP屋面保温系统",
      "你们有什么产品",
      "这个项目在哪个城市能做",
    ]) {
      expect(isIdentityOrCapabilityQuestion(message), message).toBe(false);
    }
  });

  it("长句和空消息交给正常流程", () => {
    expect(isIdentityOrCapabilityQuestion("")).toBe(false);
    expect(isIdentityOrCapabilityQuestion(null)).toBe(false);
    expect(isIdentityOrCapabilityQuestion("你好，我们是哈尔滨的一个住宅项目，外墙想做到 0.30，麻烦帮我看看有没有合适的系统，顺便介绍下你们公司"))
      .toBe(false);
  });
});

describe("身份问题在决策层直接放行", () => {
  it("不再进入语义澄清，按 GENERAL 交给模型自我介绍", () => {
    const decision = decideDomainTurn("介绍下自己", null);
    expect(decision.intent).toBe("GENERAL");
    expect(decision.policyReason).toBe("IDENTITY_QUESTION");
  });

  it("真正的选型/业务提问仍然走语义判定", () => {
    expect(decideDomainTurn("外墙 K 不超过 0.30", null).policyReason).toBe("SEMANTIC_REQUIRED");
  });
});
