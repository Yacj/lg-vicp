import type { Env } from "../config/env.js";
import { CtyunObsStorage } from "./ctyun-obs-storage.js";
import { MinioStorage } from "./minio-storage.js";
import { OssStorage } from "./oss-storage.js";
import type { ObjectStorage } from "./storage.js";

export type { ObjectStorage, StoredObjectInfo, UploadUrlResult } from "./storage.js";

export function createObjectStorage(env: Env): ObjectStorage {
  if (env.STORAGE_PROVIDER === "minio") return new MinioStorage(env);
  if (env.STORAGE_ACTIVE === "ctyun") return new CtyunObsStorage(env);
  return new OssStorage(env);
}
