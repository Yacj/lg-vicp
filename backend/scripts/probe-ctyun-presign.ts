import { createHash, createHmac } from "node:crypto";
import { Sha256 } from "@aws-crypto/sha256-js";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { formatUrl } from "@aws-sdk/core/util";
import { HttpRequest } from "@smithy/protocol-http";
import { SignatureV4 } from "@smithy/signature-v4";
import type { Env } from "../src/config/env.js";
import { CtyunObsStorage } from "../src/storage/ctyun-obs-storage.js";
import { readDotEnv, requireEnv } from "./obs-env.mjs";

const envFile = readDotEnv(new URL("../.env", import.meta.url));
const endpoint = requireEnv(envFile, "CTYUN_OBS_ENDPOINT");
const region = envFile.CTYUN_OBS_REGION || "cn-ahwh1";
const bucket = requireEnv(envFile, "CTYUN_OBS_BUCKET");
const accessKeyId = requireEnv(envFile, "CTYUN_OBS_ACCESS_KEY");
const secretAccessKey = requireEnv(envFile, "CTYUN_OBS_SECRET_KEY");
const storage = new CtyunObsStorage({
  STORAGE_BUCKET: bucket,
  CTYUN_OBS_ENDPOINT: endpoint,
  CTYUN_OBS_REGION: region,
  CTYUN_OBS_BUCKET: bucket,
  CTYUN_OBS_ACCESS_KEY: accessKeyId,
  CTYUN_OBS_SECRET_KEY: secretAccessKey
} as Env);

const key = `probe/ctyun-presign-${Date.now()}.txt`;
const host = `${bucket}.${endpoint.replace(/^https?:\/\//, "")}`;
let oursCanonical = "";
class LoggingSigner extends SignatureV4 {
  async getSignature(longDate, scope, keyPromise, canonicalRequest) {
    oursCanonical = String(canonicalRequest);
    return super.getSignature(longDate, scope, keyPromise, canonicalRequest);
  }
}
const signer = new LoggingSigner({
  credentials: { accessKeyId, secretAccessKey },
  region,
  service: "s3",
  sha256: Sha256,
  uriEscapePath: false
});
const signed = await signer.presign(new HttpRequest({
  protocol: "https:",
  hostname: host,
  method: "PUT",
  path: `/${key}`,
  headers: { host, "content-type": "text/plain" }
}), { expiresIn: 300 });
const upload = { url: formatUrl(signed), headers: { "content-type": "text/plain" } };
const response = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: "signed put ok" });
const text = await response.text();
const unescapeXml = (value: string) => value.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
const canonical = unescapeXml(text.match(/<CanonicalRequest>([\s\S]*?)<\/CanonicalRequest>/)?.[1] ?? "");
const stringToSign = unescapeXml(text.match(/<StringToSign>([\s\S]*?)<\/StringToSign>/)?.[1] ?? "");
const provided = text.match(/<SignatureProvided>([\s\S]*?)<\/SignatureProvided>/)?.[1] ?? "";
const [dateStamp, regionInScope, service] = (stringToSign.split("\n")[2] ?? "").split("/");
const kDate = createHmac("sha256", `AWS4${secretAccessKey}`).update(dateStamp).digest();
const kRegion = createHmac("sha256", kDate).update(regionInScope).digest();
const kService = createHmac("sha256", kRegion).update(service).digest();
const signingKey = createHmac("sha256", kService).update("aws4_request").digest();
const local = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
const sent = new URL(upload.url).searchParams.get("X-Amz-Signature");
console.log("presign", response.status, "serverStringMatchesSent", local === sent, "providedMatchesSent", provided === sent);
const theirHash = stringToSign.split("\n")[3] ?? "";
console.log("canonicalConsistent", theirHash === createHash("sha256").update(canonical).digest("hex"));
let index = 0;
while (index < oursCanonical.length && index < canonical.length && oursCanonical[index] === canonical[index]) index += 1;
console.log("diffAt", index, "oursLen", oursCanonical.length, "serverLen", canonical.length);
const hide = (value: string) => value.replaceAll(accessKeyId, "[ak]");
console.log("oursAround", JSON.stringify(hide(oursCanonical.slice(Math.max(0, index - 30), index + 80))));
console.log("serverAround", JSON.stringify(hide(canonical.slice(Math.max(0, index - 30), index + 80))));

try {
  const { PutObjectCommand, S3Client: Client } = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const signer = new Client({
    region,
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: false,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED"
  });
  const sdkKey = `probe/ctyun-sdk-presign-${Date.now()}.txt`;
  const sdkUrl = await getSignedUrl(signer, new PutObjectCommand({ Bucket: bucket, Key: sdkKey, ContentType: "text/plain" }), { expiresIn: 300 });
  const sdkResponse = await fetch(sdkUrl, { method: "PUT", headers: { "content-type": "text/plain" }, body: "sdk" });
  const sdkText = await sdkResponse.text();
  console.log("sdk-presign", sdkResponse.status, sdkText.replaceAll(accessKeyId, "[ak]").match(/<Code>([\s\S]*?)<\/Code>/)?.[1] ?? "OK");
  console.log("sdk-query", [...new URL(sdkUrl).searchParams.keys()].join(","));
  await storage.removeObject(sdkKey).catch(() => undefined);
} catch (error) {
  console.log("sdk-presign-skip", error instanceof Error ? error.message : "unavailable");
}
await storage.removeObject(key).catch(() => undefined);

const client = new S3Client({
  region,
  endpoint,
  credentials: { accessKeyId, secretAccessKey },
  forcePathStyle: false,
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED"
});
const deleted = await client.send(new DeleteObjectCommand({
  Bucket: bucket,
  Key: "probe/ctyun-anon-1796197443605.txt"
}));
console.log("delete-old", deleted.$metadata.httpStatusCode);
