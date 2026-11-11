import { ConflictError } from "./errors.js";

/**
 * 在 cause 链里找 Postgres 原始错误。
 * drizzle 会把驱动异常包成 `DrizzleQueryError`，`code` 只在 `cause` 上，
 * 只判外层 `error.code` 会把唯一键冲突漏掉（采集重复入库就是这么漏的）。
 */
function findDatabaseError(error: unknown): { code?: unknown; constraint?: unknown } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current !== "object") return null;
    const node = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (node.code !== undefined || node.constraint !== undefined) return node;
    current = node.cause;
  }
  return null;
}

export function isUniqueViolation(error: unknown): boolean {
  return findDatabaseError(error)?.code === "23505";
}

export function uniqueViolationMessage(error: unknown, fallback = "数据已存在，请勿重复提交"): string {
  const constraint = findDatabaseError(error)?.constraint;
  switch (constraint) {
    case "user_identities_identifier_unique":
    case "user_identities_type_identifier_unique":
      return "登录账号已存在";
    case "users_phone_unique":
      return "手机号已存在";
    case "users_email_unique":
      return "邮箱已存在";
    case "user_app_access_user_app_unique":
      return "该端访问身份已存在";
    default:
      return fallback;
  }
}

export function asConflictError(error: unknown, fallback?: string): ConflictError | null {
  return isUniqueViolation(error) ? new ConflictError(uniqueViolationMessage(error, fallback)) : null;
}
