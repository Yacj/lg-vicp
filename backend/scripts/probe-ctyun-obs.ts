/** 探测天翼云 OBS：密钥读写、预签名直传，并报告匿名公共读/公共写。不修改桶 ACL。 */
import { PutBucketCorsCommand, S3Client } from "@aws-sdk/client-s3";
import type { Env } from "../src/config/env.js";
import { CtyunObsStorage } from "../src/storage/ctyun-obs-storage.js";
import { readDotEnv, requireEnv } from "./obs-env.mjs";

const envFile = readDotEnv(new URL("../.env", import.meta.url));
const endpoint = requireEnv(envFile, "CTYUN_OBS_ENDPOINT");
const region = envFile.CTYUN_OBS_REGION || "cn-ahwh1";
const bucket = requireEnv(envFile, "CTYUN_OBS_BUCKET");
const accessKeyId = requireEnv(envFile, "CTYUN_OBS_ACCESS_KEY");
const secretAccessKey = requireEnv(envFile, "CTYUN_OBS_SECRET_KEY");
const setCors = process.argv.includes("--cors");
const host = endpoint.replace(/^https?:\/\//, "");

const storage = new CtyunObsStorage({
  STORAGE_BUCKET: bucket,
  CTYUN_OBS_ENDPOINT: endpoint,
  CTYUN_OBS_REGION: region,
  CTYUN_OBS_BUCKET: bucket,
  CTYUN_OBS_ACCESS_KEY: accessKeyId,
  CTYUN_OBS_SECRET_KEY: secretAccessKey
} as Env);

const key = `probe/ctyun-probe-${Date.now()}.txt`;
const payload = Buffer.from("lg-vicp ctyun probe ok\n");
let failed = false;

function statusOf(error: unknown): string {
  const value = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
  return [value.name, value.$metadata?.httpStatusCode].filter((item) => item !== undefined).join(" ") || value.message || "unknown";
}

try {
  await storage.putObject(key, payload, "text/plain");
  console.log("密钥写入: OK");
  const got = await storage.getObject(key);
  const matched = got.equals(payload);
  console.log(`密钥读取: ${matched ? "OK" : "内容不一致"}`);
  if (!matched) failed = true;

  const upload = await storage.createUploadUrl(`${key}.signed`, "text/plain", 300);
  const signedPut = await fetch(upload.url, {
    method: "PUT",
    headers: upload.headers,
    body: "signed put ok"
  });
  console.log(`预签名写入: HTTP ${signedPut.status}`);
  if (!signedPut.ok) failed = true;
  else {
    const signedBody = await storage.getObject(`${key}.signed`);
    const signedMatched = signedBody.toString() === "signed put ok";
    console.log(`预签名读回: ${signedMatched ? "OK" : "内容不一致"}`);
    if (!signedMatched) failed = true;
    await storage.removeObject(`${key}.signed`);
  }

} catch (error) {
  failed = true;
  console.log(`密钥读写失败: ${statusOf(error)}`);
} finally {
  try {
    await storage.removeObject(key);
    console.log("密钥删除: OK");
  } catch (error) {
    failed = true;
    console.log(`密钥删除失败: ${statusOf(error)}`);
  }
}

const anonymousKey = `probe/ctyun-anon-${Date.now()}.txt`;
const anonymousGet = await fetch(`https://${bucket}.${host}/${key}`);
const anonymousRead = anonymousGet.status === 200 || anonymousGet.status === 404
  ? "匿名请求未被拒绝，公共读可能已开放"
  : "未开放公共读";
console.log(`匿名读取: HTTP ${anonymousGet.status} ${anonymousRead}`);
const anonymousPut = await fetch(`https://${bucket}.${host}/${anonymousKey}`, {
  method: "PUT",
  headers: { "content-type": "text/plain" },
  body: "anonymous"
});
console.log(`匿名写入: HTTP ${anonymousPut.status} ${anonymousPut.ok ? "已开放公共写" : "未开放公共写"}`);
if (anonymousPut.ok) {
  const anonymousDelete = await fetch(`https://${bucket}.${host}/${anonymousKey}`, { method: "DELETE" });
  if (anonymousDelete.ok || anonymousDelete.status === 204) {
    console.log("匿名写入产生的对象已删除");
  } else {
    try {
      await storage.removeObject(anonymousKey);
      console.log("匿名写入产生的对象已删除");
    } catch (error) {
      failed = true;
      console.log(`匿名对象删除失败: ${anonymousKey} ${statusOf(error)}`);
    }
  }
}

if (setCors) {
  const client = new S3Client({
    region,
    endpoint: endpoint.startsWith("http") ? endpoint : `https://${endpoint}`,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: false,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED"
  });
  try {
    await client.send(new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [{
          AllowedOrigins: ["*"],
          AllowedMethods: ["GET", "PUT", "HEAD"],
          AllowedHeaders: ["*"],
          ExposeHeaders: ["ETag", "Content-Length", "Content-Type"],
          MaxAgeSeconds: 600
        }]
      }
    }));
    console.log("CORS: 已写入 GET/PUT/HEAD，来源 *");
  } catch (error) {
    failed = true;
    console.log(`CORS 写入失败: ${statusOf(error)}`);
  }
}

console.log(failed ? "PROBE_FAILED" : "PROBE_OK");
process.exit(failed ? 1 : 0);
