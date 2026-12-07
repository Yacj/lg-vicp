-- 设计师身份不再强制填写单位名称：放开 users 表的组合校验，保留身份取值校验。
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_designer_company_check";
-- 回滚（仅需恢复旧规则时手工执行）：
-- ALTER TABLE "users" ADD CONSTRAINT "users_designer_company_check" CHECK ("business_identity" IS DISTINCT FROM 'DESIGNER' OR ("company_name" IS NOT NULL AND btrim("company_name") <> ''));
