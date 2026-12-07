import { and, eq, isNull } from "drizzle-orm";
import type { Database, DbExecutor } from "../../db/client.js";
import { userIdentities, users } from "../../db/schema.js";
import { AuthError } from "../../shared/auth-errors.js";
import { isUniqueViolation } from "../../shared/database-errors.js";
import { normalizeLoginIdentifier, normalizePhone } from "../../shared/login-identifier.js";
import { ensureClientAppAccess } from "./user-app-access.service.js";

export const WECHAT_MINI_IDENTITY_TYPE = "WECHAT_OPENID" as const;

export type WechatPhoneAccount = {
  userId: string;
  displayName: string;
  role: "SUPER_ADMIN" | "CHANNEL_USER" | "NORMAL_USER";
  channelType: "DEALER" | "SALESPERSON" | null;
  adminLoginEnabled: boolean;
  status: "ACTIVE" | "DISABLED";
  phone: string | null;
  passwordHash: string | null;
};

export type WechatPhoneIdentityDecision =
  | { action: "LOGIN"; account: WechatPhoneAccount; bindPhone: boolean }
  | { action: "REGISTER" }
  | { action: "USER_DISABLED"; account: WechatPhoneAccount };

export type WechatPhoneLoginOutcome = {
  account: WechatPhoneAccount;
  isFirstLogin: boolean;
  passwordSet: boolean;
  phoneMerged: boolean;
  wechatBound: boolean;
  /** 此次登录把微信记录从另一个账号迁移过来（同一微信换了手机号登录） */
  wechatRebound: boolean;
  phoneMismatch: boolean;
};

const MAX_UNIQUE_RETRIES = 3;

/**
 * 微信手机号快捷登录的身份判定：**手机号是账号主体**。
 *
 * 微信只负责证明「这个号码确实属于当前用户」，openid 不再决定登录哪个账号：
 * - 号码已注册账号 → 登录该账号（openid 记录随后迁到该账号）；
 * - 号码没注册 → 新建账号（即使同一个微信此前登录过别的号码）；
 * - 号码账号被禁用 → 拒绝。
 *
 * 这样同一个微信先登 A 号、退出再登 B 号，得到的就是两个独立账号。
 */
export function resolveWechatPhoneIdentity(input: {
  phoneUser: WechatPhoneAccount | null;
  phone: string;
}): WechatPhoneIdentityDecision {
  const { phoneUser } = input;
  if (!phoneUser) return { action: "REGISTER" };
  if (phoneUser.status !== "ACTIVE") return { action: "USER_DISABLED", account: phoneUser };
  return { action: "LOGIN", account: phoneUser, bindPhone: !phoneUser.phone };
}

export async function loginWithWechatPhone(db: Pick<Database, "transaction">, input: {
  openid: string;
  unionid?: string;
  phone: string;
}): Promise<WechatPhoneLoginOutcome> {
  const openid = normalizeLoginIdentifier(input.openid);
  const phone = normalizePhone(input.phone);
  const unionid = input.unionid ? normalizeLoginIdentifier(input.unionid) : undefined;
  return runWithUniqueRetry(() => db.transaction((tx) => applyWechatPhoneLogin(tx, { openid, unionid, phone })));
}

export async function runWithUniqueRetry<T>(run: () => Promise<T>, retries = MAX_UNIQUE_RETRIES): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (!isUniqueViolation(error) || attempt === retries) throw error;
    }
  }
  throw lastError;
}

async function applyWechatPhoneLogin(tx: DbExecutor, input: {
  openid: string;
  unionid?: string;
  phone: string;
}): Promise<WechatPhoneLoginOutcome> {
  // 只按手机号找账号：openid 不参与「登录谁」的判定。
  const phoneUser = await findAccountByPhone(tx, input.phone);
  const decision = resolveWechatPhoneIdentity({ phoneUser, phone: input.phone });

  if (decision.action === "USER_DISABLED") throw new AuthError("USER_DISABLED");

  if (decision.action === "LOGIN") {
    if (decision.bindPhone) {
      await ensurePhoneIdentity(tx, decision.account.userId, input.phone);
    }
    // 微信记录跟着本次手机号账号走；若此前绑在别的账号上则迁移过来。
    const wechatRebound = await bindWechatIdentityToUser(tx, decision.account.userId, input.openid, input.unionid);
    const account = await loadAccountById(tx, decision.account.userId);
    return {
      account,
      isFirstLogin: false,
      passwordSet: Boolean(account.passwordHash),
      phoneMerged: decision.bindPhone,
      wechatBound: true,
      wechatRebound,
      phoneMismatch: false
    };
  }

  const created = await createWechatPhoneUser(tx, input);
  return {
    account: created.account,
    isFirstLogin: true,
    passwordSet: false,
    phoneMerged: false,
    wechatBound: true,
    wechatRebound: created.wechatRebound,
    phoneMismatch: false
  };
}

async function createWechatPhoneUser(tx: DbExecutor, input: {
  openid: string;
  unionid?: string;
  phone: string;
}): Promise<{ account: WechatPhoneAccount; wechatRebound: boolean }> {
  const [user] = await tx.insert(users).values({
    phone: input.phone,
    displayName: `用户${input.phone.slice(-4)}`,
    role: "NORMAL_USER",
    channelType: null,
    adminLoginEnabled: false,
    status: "ACTIVE"
  }).returning({
    userId: users.id,
    displayName: users.displayName,
    role: users.role,
    channelType: users.channelType,
    adminLoginEnabled: users.adminLoginEnabled,
    status: users.status,
    phone: users.phone
  });
  if (!user) throw new AuthError("WECHAT_API_ERROR", "注册失败，请稍后重试");

  await tx.insert(userIdentities).values({
    userId: user.userId,
    type: "PHONE",
    identifier: input.phone,
    passwordHash: null,
    verifiedAt: new Date()
  });
  // 微信此前可能绑在别的账号（同一微信换号登录），这里直接迁移，不再拒绝。
  const wechatRebound = await bindWechatIdentityToUser(tx, user.userId, input.openid, input.unionid);
  await ensureClientAppAccess(tx, user.userId);
  return { account: { ...user, passwordHash: null }, wechatRebound };
}

/**
 * 把 openid 记录挂到本次手机号账号：
 * 已存在且属于别的账号时**迁移该行**（`user_id` 改写），不新增行、不触发唯一索引冲突；
 * 返回是否发生了跨账号迁移，供登录日志追踪「微信换号登录」。
 */
async function bindWechatIdentityToUser(tx: DbExecutor, userId: string, openid: string, unionid?: string): Promise<boolean> {
  const [existing] = await tx.select({
    id: userIdentities.id,
    userId: userIdentities.userId,
    metadata: userIdentities.metadata
  }).from(userIdentities).where(and(
    eq(userIdentities.type, WECHAT_MINI_IDENTITY_TYPE),
    eq(userIdentities.identifier, openid),
    isNull(userIdentities.deletedAt)
  )).limit(1);
  if (existing) {
    const movedFromOtherUser = existing.userId !== userId;
    const unionidChanged = Boolean(unionid && existing.metadata?.unionid !== unionid);
    if (movedFromOtherUser || unionidChanged) {
      await tx.update(userIdentities).set({
        userId,
        metadata: unionid ? { ...existing.metadata, unionid } : existing.metadata,
        updatedAt: new Date()
      }).where(eq(userIdentities.id, existing.id));
    }
    return movedFromOtherUser;
  }
  await tx.insert(userIdentities).values({
    userId,
    type: WECHAT_MINI_IDENTITY_TYPE,
    identifier: openid,
    passwordHash: null,
    metadata: unionid ? { unionid } : null,
    verifiedAt: new Date()
  });
  return false;
}

async function ensurePhoneIdentity(tx: DbExecutor, userId: string, phone: string) {
  await tx.update(users).set({ phone, updatedAt: new Date() }).where(and(
    eq(users.id, userId),
    isNull(users.phone)
  ));
  const [existing] = await tx.select({ id: userIdentities.id, userId: userIdentities.userId }).from(userIdentities).where(and(
    eq(userIdentities.type, "PHONE"),
    eq(userIdentities.identifier, phone),
    isNull(userIdentities.deletedAt)
  )).limit(1);
  if (existing) {
    if (existing.userId !== userId) throw new AuthError("PHONE_IDENTITY_CONFLICT");
    return;
  }
  await tx.insert(userIdentities).values({
    userId,
    type: "PHONE",
    identifier: phone,
    passwordHash: null,
    verifiedAt: new Date()
  });
}

async function findAccountByIdentity(tx: DbExecutor, type: "PHONE" | "WECHAT_OPENID", identifier: string) {
  const [row] = await tx.select({ userId: users.id }).from(userIdentities).innerJoin(users, eq(users.id, userIdentities.userId)).where(and(
    eq(userIdentities.type, type),
    eq(userIdentities.identifier, identifier),
    isNull(userIdentities.deletedAt),
    isNull(users.deletedAt)
  )).limit(1);
  return row ? loadAccountById(tx, row.userId) : null;
}

async function findAccountByPhone(tx: DbExecutor, phone: string) {
  const byIdentity = await findAccountByIdentity(tx, "PHONE", phone);
  if (byIdentity) return byIdentity;
  const [row] = await tx.select({ userId: users.id }).from(users).where(and(
    eq(users.phone, phone),
    isNull(users.deletedAt)
  )).limit(1);
  return row ? loadAccountById(tx, row.userId) : null;
}

async function loadAccountById(tx: DbExecutor, userId: string): Promise<WechatPhoneAccount> {
  const [user] = await tx.select({
    userId: users.id,
    displayName: users.displayName,
    role: users.role,
    channelType: users.channelType,
    adminLoginEnabled: users.adminLoginEnabled,
    status: users.status,
    phone: users.phone
  }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
  if (!user) throw new AuthError("WECHAT_API_ERROR", "账号不存在");
  const [phoneIdentity] = await tx.select({ passwordHash: userIdentities.passwordHash }).from(userIdentities).where(and(
    eq(userIdentities.userId, userId),
    eq(userIdentities.type, "PHONE"),
    isNull(userIdentities.deletedAt)
  )).limit(1);
  return { ...user, passwordHash: phoneIdentity?.passwordHash ?? null };
}
