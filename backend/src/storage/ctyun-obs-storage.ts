import { Sha256 } from "@aws-crypto/sha256-js";
import { formatUrl } from "@aws-sdk/core/util";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { HttpRequest } from "@smithy/protocol-http";
import { SignatureV4 } from "@smithy/signature-v4";
import type { Env } from "../config/env.js";
import type { ObjectStorage, StoredObjectInfo, UploadUrlResult } from "./storage.js";

function normalizeEndpoint(endpoint: string): string {
  if (endpoint.startsWith("https://") || endpoint.startsWith("http://")) return endpoint;
  return `https://${endpoint}`;
}

function errorName(error: unknown): string {
  const value = error as { name?: string; Code?: string };
  return value.name || value.Code || "";
}

function errorStatus(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

function isAccessDenied(error: unknown): boolean {
  const name = errorName(error);
  return name === "AccessDenied" || name === "Forbidden" || errorStatus(error) === 403;
}

function isNotFound(error: unknown): boolean {
  const name = errorName(error);
  return name === "NotFound" || name === "NoSuchKey" || errorStatus(error) === 404;
}

function encodeObjectKey(objectKey: string): string {
  return objectKey.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

/** 天翼云 OBS，使用 S3 签名。数据库里的 storage_provider 仍写 oss。 */
export class CtyunObsStorage implements ObjectStorage {
  readonly provider = "oss" as const;
  readonly bucket: string;
  private readonly client: S3Client;
  private readonly signer: SignatureV4;
  private readonly host: string;

  constructor(env: Env) {
    const endpoint = env.CTYUN_OBS_ENDPOINT;
    const accessKeyId = env.CTYUN_OBS_ACCESS_KEY;
    const secretAccessKey = env.CTYUN_OBS_SECRET_KEY;
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error("天翼云 OBS 配置不完整");
    }
    this.bucket = env.CTYUN_OBS_BUCKET || env.STORAGE_BUCKET;
    const endpointUrl = new URL(normalizeEndpoint(endpoint));
    this.host = `${this.bucket}.${endpointUrl.hostname}`;
    const credentials = { accessKeyId, secretAccessKey };
    this.client = new S3Client({
      region: env.CTYUN_OBS_REGION,
      endpoint: endpointUrl.origin,
      credentials,
      forcePathStyle: false,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED"
    });
    // S3 预签名器会把 content-type 标成不参与签名。浏览器直传必须带上这个头，因此单独签名。
    this.signer = new SignatureV4({
      credentials,
      region: env.CTYUN_OBS_REGION,
      service: "s3",
      sha256: Sha256,
      uriEscapePath: false
    });
  }

  private async presign(method: "GET" | "PUT", objectKey: string, expiresSeconds: number, headers: Record<string, string>, query?: Record<string, string>): Promise<string> {
    const signed = await this.signer.presign(new HttpRequest({
      protocol: "https:",
      hostname: this.host,
      method,
      path: `/${encodeObjectKey(objectKey)}`,
      headers: { host: this.host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD", ...headers },
      query
    }), { expiresIn: expiresSeconds });
    return formatUrl(signed);
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (isAccessDenied(error)) return;
      throw error;
    }
  }

  async createUploadUrl(objectKey: string, contentType: string, expiresSeconds: number): Promise<UploadUrlResult> {
    const url = await this.presign("PUT", objectKey, expiresSeconds, { "content-type": contentType });
    return {
      url,
      headers: { "content-type": contentType },
      expiresAt: new Date(Date.now() + expiresSeconds * 1000)
    };
  }

  async createDownloadUrl(objectKey: string, fileName: string, expiresSeconds: number): Promise<string> {
    return this.presign("GET", objectKey, expiresSeconds, {}, {
      "response-content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
    });
  }

  async createPreviewUrl(objectKey: string, expiresSeconds: number): Promise<string> {
    return this.presign("GET", objectKey, expiresSeconds, {}, {
      "response-content-disposition": "inline"
    });
  }

  async statObject(objectKey: string): Promise<StoredObjectInfo | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }));
      return {
        size: Number(result.ContentLength ?? 0),
        contentType: result.ContentType,
        etag: result.ETag
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }));
    const bytes = await result.Body?.transformToByteArray();
    if (!bytes) throw new Error("对象内容为空");
    return Buffer.from(bytes);
  }

  async putObject(objectKey: string, data: Buffer, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      Body: data,
      ContentType: contentType
    }));
  }

  async removeObject(objectKey: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }));
  }

  async healthCheck(): Promise<void> {
    await this.ensureBucket();
  }
}
