/**
 * 把阿里云桶按 object key 复制到天翼云。
 * 只对阿里云做 list / head / getStream，不删除、不覆盖源对象。
 * 天翼云上大小一致的 key 会跳过，因此再次执行就是增量。
 */
import OSS from "ali-oss";
import { HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import postgres from "postgres";
import { readDotEnv, requireEnv } from "./obs-env.mjs";

const env = readDotEnv(new URL("../.env", import.meta.url));
const dryRun = process.argv.includes("--dry-run");
const concurrency = 4;

const source = new OSS({
  region: requireEnv(env, "OSS_REGION"),
  accessKeyId: requireEnv(env, "STORAGE_ACCESS_KEY"),
  accessKeySecret: requireEnv(env, "STORAGE_SECRET_KEY"),
  bucket: requireEnv(env, "STORAGE_BUCKET"),
  endpoint: env.OSS_ENDPOINT || undefined,
  internal: env.OSS_INTERNAL === "true",
  secure: true
});

const destBucket = requireEnv(env, "CTYUN_OBS_BUCKET");
const destEndpoint = requireEnv(env, "CTYUN_OBS_ENDPOINT");
const dest = new S3Client({
  region: env.CTYUN_OBS_REGION || "cn-ahwh1",
  endpoint: destEndpoint.startsWith("http") ? destEndpoint : `https://${destEndpoint}`,
  credentials: {
    accessKeyId: requireEnv(env, "CTYUN_OBS_ACCESS_KEY"),
    secretAccessKey: requireEnv(env, "CTYUN_OBS_SECRET_KEY")
  },
  forcePathStyle: false,
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED"
});

function statusOf(error) {
  return error?.code || error?.name || error?.$metadata?.httpStatusCode || error?.message || "unknown";
}

async function destHead(key) {
  try {
    const result = await dest.send(new HeadObjectCommand({ Bucket: destBucket, Key: key }));
    return { size: Number(result.ContentLength ?? 0), contentType: result.ContentType ?? "" };
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    const name = error?.name;
    if (status === 404 || name === "NotFound" || name === "NoSuchKey") return null;
    throw error;
  }
}

async function mapPool(items, limit, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

const stats = { sourceCount: 0, sourceBytes: 0, copied: 0, skipped: 0, failed: 0 };

async function copyOne(object) {
  const key = object.name;
  const size = Number(object.size ?? 0);
  stats.sourceCount += 1;
  stats.sourceBytes += size;
  if (dryRun) return;
  try {
    const existing = await destHead(key);
    if (existing && existing.size === size) {
      stats.skipped += 1;
      return;
    }
    const head = await source.head(key);
    const contentType = head.res.headers["content-type"] || "application/octet-stream";
    const stream = await source.getStream(key);
    await new Upload({
      client: dest,
      params: {
        Bucket: destBucket,
        Key: key,
        Body: stream.stream,
        ContentType: contentType,
        ContentLength: size
      }
    }).done();
    stats.copied += 1;
  } catch (error) {
    stats.failed += 1;
    console.log(`复制失败 ${key}: ${statusOf(error)}`);
  }
  if (stats.sourceCount % 50 === 0) {
    console.log(`进度 源对象 ${stats.sourceCount} 已复制 ${stats.copied} 已跳过 ${stats.skipped} 失败 ${stats.failed}`);
  }
}

let marker;
do {
  const page = await source.list({ marker, "max-keys": 1000 });
  const objects = page.objects ?? [];
  await mapPool(objects, concurrency, copyOne);
  marker = page.nextMarker;
  if (!page.isTruncated) break;
} while (marker);

async function destTotals() {
  let count = 0;
  let bytes = 0;
  let token;
  do {
    const page = await dest.send(new ListObjectsV2Command({ Bucket: destBucket, ContinuationToken: token, MaxKeys: 1000 }));
    for (const item of page.Contents ?? []) {
      count += 1;
      bytes += Number(item.Size ?? 0);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return { count, bytes };
}

const destination = dryRun ? { count: null, bytes: null } : await destTotals();

let sample = [];
if (!dryRun && env.DATABASE_URL) {
  const sql = postgres(env.DATABASE_URL, { max: 1, connect_timeout: 5 });
  try {
    const rows = await sql`
      select object_key, size_bytes
      from files
      where deleted_at is null and status = 'READY'
      order by random()
      limit 20
    `;
    for (const row of rows) {
      const remote = await destHead(row.object_key);
      let sourceBytes = null;
      try {
        const head = await source.head(row.object_key);
        sourceBytes = Number(head.res.headers["content-length"] ?? 0);
      } catch {
        sourceBytes = null;
      }
      const databaseBytes = Number(row.size_bytes ?? 0);
      sample.push({
        key: row.object_key,
        databaseBytes,
        sourceBytes,
        destBytes: remote ? remote.size : null,
        match: remote !== null && sourceBytes !== null && remote.size === sourceBytes
      });
    }
  } catch (error) {
    console.log(`数据库抽样未完成: ${statusOf(error)}`);
  } finally {
    await sql.end({ timeout: 2 });
  }
}

const sampleMatched = sample.filter((item) => item.match).length;
console.log(JSON.stringify({
  dryRun,
  sourceBucket: env.STORAGE_BUCKET,
  destBucket,
  sourceCount: stats.sourceCount,
  sourceBytes: stats.sourceBytes,
  copied: stats.copied,
  skipped: stats.skipped,
  failed: stats.failed,
  destCount: destination.count,
  destBytes: destination.bytes,
  sampleChecked: sample.length,
  sampleMatched
}, null, 2));

if (sample.some((item) => !item.match)) {
  console.log("抽样不一致的 key:");
  for (const item of sample.filter((row) => !row.match)) console.log(`${item.key} 库 ${item.databaseBytes} 天翼云 ${item.destBytes}`);
}

const ok = stats.failed === 0 && (dryRun || sample.every((item) => item.match));
console.log(ok ? "COPY_OK" : "COPY_FAILED");
process.exit(ok ? 0 : 1);
