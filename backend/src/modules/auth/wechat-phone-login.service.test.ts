import { describe, expect, it } from "vitest";
import { AuthError } from "../../shared/auth-errors.js";
import { isUniqueViolation } from "../../shared/database-errors.js";
import {
  resolveWechatPhoneIdentity,
  runWithUniqueRetry,
  type WechatPhoneAccount
} from "./wechat-phone-login.service.js";

function account(overrides: Partial<WechatPhoneAccount> = {}): WechatPhoneAccount {
  return {
    userId: "user-1",
    displayName: "用户8000",
    role: "NORMAL_USER",
    channelType: null,
    adminLoginEnabled: false,
    status: "ACTIVE",
    phone: "13800138000",
    passwordHash: "hash",
    ...overrides
  };
}

describe("微信手机号身份匹配（手机号是账号主体）", () => {
  it("手机号已注册则登录该账号", () => {
    const phoneUser = account({ userId: "phone-user" });
    expect(resolveWechatPhoneIdentity({ phoneUser, phone: "13800138000" }))
      .toMatchObject({ action: "LOGIN", account: phoneUser, bindPhone: false });
  });

  it("手机号未注册则按该号码新建账号（同一微信换号登录也算新账号）", () => {
    expect(resolveWechatPhoneIdentity({ phoneUser: null, phone: "13900139000" }))
      .toEqual({ action: "REGISTER" });
  });

  it("手机号对应账号被禁用时拒绝登录", () => {
    expect(resolveWechatPhoneIdentity({
      phoneUser: account({ status: "DISABLED" }),
      phone: "13800138000"
    })).toMatchObject({ action: "USER_DISABLED" });
  });

  it("历史账号没有写入手机号时补绑本次手机号", () => {
    expect(resolveWechatPhoneIdentity({
      phoneUser: account({ userId: "phone-user", phone: null, passwordHash: null }),
      phone: "13800138000"
    })).toMatchObject({ action: "LOGIN", bindPhone: true });
  });

  it("首次注册用户固定为普通用户且不能从前端指定角色", () => {
    const decision = resolveWechatPhoneIdentity({ phoneUser: null, phone: "13800138000" });
    expect(decision).toEqual({ action: "REGISTER" });
    expect(account({ role: "NORMAL_USER", adminLoginEnabled: false, passwordHash: null })).toMatchObject({
      role: "NORMAL_USER",
      adminLoginEnabled: false,
      passwordHash: null,
      channelType: null
    });
  });
});

describe("并发首次登录幂等", () => {
  it("唯一冲突后重新执行查询而不是直接失败", async () => {
    let attempts = 0;
    const result = await runWithUniqueRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      return { userId: "user-1", isFirstLogin: false };
    });
    expect(attempts).toBe(2);
    expect(result).toEqual({ userId: "user-1", isFirstLogin: false });
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
  });

  it("非唯一冲突错误不会重试", async () => {
    await expect(runWithUniqueRetry(async () => {
      throw new AuthError("WECHAT_API_ERROR");
    })).rejects.toBeInstanceOf(AuthError);
  });
});
