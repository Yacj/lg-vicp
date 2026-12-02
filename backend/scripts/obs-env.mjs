import { readFileSync } from "node:fs";

export function readDotEnv(fileUrl) {
  const text = readFileSync(fileUrl, "utf8");
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

export function requireEnv(env, key) {
  const value = env[key];
  if (!value) throw new Error(`缺少环境变量 ${key}`);
  return value;
}
