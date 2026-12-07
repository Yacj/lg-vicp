import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { readDotEnv, requireEnv } from "./obs-env.mjs";

const env = readDotEnv(new URL("../.env", import.meta.url));
const endpoint = requireEnv(env, "CTYUN_OBS_ENDPOINT");
const client = new S3Client({
  region: env.CTYUN_OBS_REGION || "cn-ahwh1",
  endpoint,
  credentials: {
    accessKeyId: requireEnv(env, "CTYUN_OBS_ACCESS_KEY"),
    secretAccessKey: requireEnv(env, "CTYUN_OBS_SECRET_KEY")
  },
  forcePathStyle: false,
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED"
});
let count = 0;
let bytes = 0;
let token;
do {
  const page = await client.send(new ListObjectsV2Command({
    Bucket: requireEnv(env, "CTYUN_OBS_BUCKET"),
    ContinuationToken: token,
    MaxKeys: 1000
  }));
  for (const item of page.Contents ?? []) {
    count += 1;
    bytes += Number(item.Size ?? 0);
  }
  token = page.IsTruncated ? page.NextContinuationToken : undefined;
} while (token);
console.log(JSON.stringify({ count, bytes }));
