#!/usr/bin/env node
/**
 * 数据库目标保护。
 *
 * 背景：本机 DATABASE_URL 指向共享 PostgreSQL 实例上的生产库 lg_vicp_backend，
 * 直接执行 drizzle 迁移会改动生产结构。此脚本在任何迁移前确认目标库，
 * 命中生产库黑名单时要求显式设置 ALLOW_PROD_DB_MIGRATION=1 才放行。
 *
 * 用法：
 *   node scripts/guard-db-target.mjs                                  # 只打印当前目标
 *   node scripts/guard-db-target.mjs --env .env.dev                    # 只打印 .env.dev 解析后的目标
 *   node scripts/guard-db-target.mjs --env .env.dev -- drizzle-kit migrate
 *
 * .env.dev 只需声明 DATABASE_DB_NAME，连接串由 .env 的 DATABASE_URL 换库名派生，
 * 避免把口令复制到第二个文件。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { config } from "dotenv";

/** 共享实例上的生产库：默认拒绝迁移，必须显式放行。 */
const PROTECTED_DATABASES = new Set([
  "lg_vicp_backend",
  "lg_vicp_backend_before_20261013",
  "lg_vicp_backend_migrate",
  "vicp_uat_cfg"
]);

const argv = process.argv.slice(2);
let envFile = null;
let dbNameOverride = null;
let command = [];
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  if (arg === "--env") { envFile = argv[index + 1]; index += 1; continue; }
  if (arg === "--db-name") { dbNameOverride = argv[index + 1]; index += 1; continue; }
  if (arg === "--") { command = argv.slice(index + 1); break; }
  fail(`无法识别的参数：${arg}`);
}

config({ quiet: true });
if (envFile) {
  if (!existsSync(envFile)) fail(`找不到环境文件：${envFile}`);
  config({ path: envFile, override: false, quiet: true });
}

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) fail("缺少 DATABASE_URL，无法判定迁移目标");

const target = new URL(baseUrl);
const dbName = dbNameOverride ?? process.env.DATABASE_DB_NAME ?? target.pathname.replace(/^\//, "");
if (!dbName) fail("无法从 DATABASE_URL 解析目标库名");
target.pathname = `/${dbName}`;
process.env.DATABASE_URL = target.toString();

const masked = `${target.hostname}:${target.port || "5432"}/${dbName}`;
const protectedTarget = PROTECTED_DATABASES.has(dbName);
if (protectedTarget && process.env.ALLOW_PROD_DB_MIGRATION !== "1") {
  console.error(`已拒绝：目标是生产库 ${masked}`);
  console.error("如需对生产库执行迁移，请先获得授权并显式设置 ALLOW_PROD_DB_MIGRATION=1。");
  process.exit(1);
}

console.info(`数据库目标：${masked}${protectedTarget ? "（生产库，已显式放行）" : ""}`);
if (!command.length) process.exit(0);

const child = spawn(command[0], command.slice(1), {
  stdio: "inherit",
  env: process.env,
  shell: process.platform === "win32"
});
child.on("exit", code => process.exit(code ?? 1));
child.on("error", error => fail(`执行失败：${error.message}`));

function fail(message) {
  console.error(message);
  process.exit(1);
}
