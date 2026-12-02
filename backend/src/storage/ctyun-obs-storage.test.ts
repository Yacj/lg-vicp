import { expect, it } from "vitest";
import type { Env } from "../config/env.js";
import { CtyunObsStorage } from "./ctyun-obs-storage.js";
import { createObjectStorage } from "./index.js";
import { OssStorage } from "./oss-storage.js";

const ctyunEnv = {
  STORAGE_PROVIDER: "oss",
  STORAGE_ACTIVE: "ctyun",
  STORAGE_BUCKET: "other-bucket",
  CTYUN_OBS_ENDPOINT: "https://obs.cn-ahwh1.ctyun.cn",
  CTYUN_OBS_REGION: "cn-ahwh1",
  CTYUN_OBS_BUCKET: "lcvp-files",
  CTYUN_OBS_ACCESS_KEY: "fixture-access",
  CTYUN_OBS_SECRET_KEY: "fixture-secret"
} as Env;

it("天翼云签名使用 HTTPS，预览 inline 与下载 attachment 分开，PUT 签入 content-type", async () => {
  const storage = new CtyunObsStorage(ctyunEnv);
  const preview = new URL(await storage.createPreviewUrl("reports/fixture.pdf", 60));
  const download = new URL(await storage.createDownloadUrl("reports/fixture.pdf", "方案.pdf", 60));
  const upload = await storage.createUploadUrl("reports/fixture.pdf", "application/pdf", 60);
  const uploadUrl = new URL(upload.url);

  expect(preview.protocol).toBe("https:");
  expect(download.protocol).toBe("https:");
  expect(uploadUrl.protocol).toBe("https:");
  expect(preview.hostname).toBe("lcvp-files.obs.cn-ahwh1.ctyun.cn");
  expect(preview.searchParams.get("response-content-disposition")).toBe("inline");
  expect(download.searchParams.get("response-content-disposition")).toContain("attachment");
  expect(uploadUrl.searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? []).toContain("content-type");
  expect(uploadUrl.searchParams.get("x-amz-content-sha256")).toBe("UNSIGNED-PAYLOAD");
  expect(upload.headers["content-type"]).toBe("application/pdf");
});

it("STORAGE_ACTIVE 在阿里云与天翼云之间切换，数据库提供方名称仍是 oss", () => {
  const aliyun = createObjectStorage({
    ...ctyunEnv,
    STORAGE_ACTIVE: "aliyun",
    OSS_REGION: "oss-cn-beijing",
    STORAGE_ACCESS_KEY: "fixture-access",
    STORAGE_SECRET_KEY: "fixture-secret",
    STORAGE_BUCKET: "lcvp-files",
    OSS_INTERNAL: false
  });
  const ctyun = createObjectStorage(ctyunEnv);

  expect(aliyun).toBeInstanceOf(OssStorage);
  expect(ctyun).toBeInstanceOf(CtyunObsStorage);
  expect(aliyun.provider).toBe("oss");
  expect(ctyun.provider).toBe("oss");
  expect(ctyun.bucket).toBe("lcvp-files");
});
