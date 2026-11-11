import "dotenv/config";
import { describe, expect, it } from "vitest";
import { AppError } from "../../shared/errors.js";
import {
  assertLibraryCoverSize,
  assertLibraryCoverType,
  assertLibraryFileSize,
  assertLibraryFileType,
  buildLibraryObjectKey,
  libraryCoverMaxBytes,
  libraryFileMaxBytes
} from "./public-library.service.js";
import {
  isPublicLibraryCoverMime,
  isPublicLibraryFileMime,
  isPublicLibraryInlinePreviewMime,
  PUBLIC_LIBRARY_PERMISSION_SEEDS,
  PUBLIC_LIBRARY_PERMISSIONS
} from "../../shared/public-library-permissions.js";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PNG = "image/png";
const JPEG = "image/jpeg";

function expectForbidden(run: () => void, keyword: string) {
  try {
    run();
    throw new Error("期望抛出权限/类型错误，但未抛出");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(403);
    expect((error as AppError).message).toContain(keyword);
  }
}

describe("公开文库资料类型校验（MIME + 扩展名双命中）", () => {
  it("PDF / DOCX 与正确扩展名通过", () => {
    expect(() => assertLibraryFileType("图集.pdf", PDF)).not.toThrow();
    expect(() => assertLibraryFileType("图集.PDF", PDF)).not.toThrow();
    expect(() => assertLibraryFileType("技术方案.docx", DOCX)).not.toThrow();
  });

  it("类型不在白名单时拒绝（含 SVG/图片/压缩包）", () => {
    expectForbidden(() => assertLibraryFileType("图集.svg", "image/svg+xml"), "仅支持 PDF 与 DOCX");
    expectForbidden(() => assertLibraryFileType("图集.png", PNG), "仅支持 PDF 与 DOCX");
    expectForbidden(() => assertLibraryFileType("图集.zip", "application/zip"), "仅支持 PDF 与 DOCX");
  });

  it("扩展名与 MIME 不一致时拒绝（防伪装）", () => {
    expectForbidden(() => assertLibraryFileType("图集.exe", PDF), "扩展名与类型不一致");
    expectForbidden(() => assertLibraryFileType("图集.pdf", DOCX), "扩展名与类型不一致");
  });

  it("封面只允许 PNG/JPG，且扩展名一致", () => {
    expect(() => assertLibraryCoverType("封面.png", PNG)).not.toThrow();
    expect(() => assertLibraryCoverType("封面.jpeg", JPEG)).not.toThrow();
    expectForbidden(() => assertLibraryCoverType("封面.pdf", PDF), "封面仅支持 PNG 与 JPG");
    expectForbidden(() => assertLibraryCoverType("封面.svg", "image/svg+xml"), "封面仅支持 PNG 与 JPG");
    expectForbidden(() => assertLibraryCoverType("封面.gif", "image/gif"), "封面仅支持 PNG 与 JPG");
  });
});

describe("公开文库体积限制", () => {
  it("资料上限取 100MB 与全局上限的较小值", () => {
    expect(libraryFileMaxBytes()).toBeLessThanOrEqual(100 * 1024 * 1024);
    expect(() => assertLibraryFileSize(1024)).not.toThrow();
    expect(() => assertLibraryFileSize(libraryFileMaxBytes())).not.toThrow();
  });

  it("超过资料上限 / 0 字节被拒绝", () => {
    const max = libraryFileMaxBytes();
    expectForbidden(() => assertLibraryFileSize(max + 1), "不能超过");
    expectForbidden(() => assertLibraryFileSize(0), "必须大于 0");
  });

  it("封面上限取 5MB 与全局上限的较小值，超限被拒绝", () => {
    const max = libraryCoverMaxBytes();
    expect(max).toBeLessThanOrEqual(5 * 1024 * 1024);
    expect(() => assertLibraryCoverSize(max)).not.toThrow();
    expectForbidden(() => assertLibraryCoverSize(max + 1), "封面不能超过");
  });
});

describe("公开文库对象键命名空间隔离", () => {
  it("资料与封面分别落在 public-library/file 与 public-library/cover 前缀", () => {
    const fileKey = buildLibraryObjectKey("file", "11111111-1111-1111-1111-111111111111", "图集.PDF");
    const coverKey = buildLibraryObjectKey("cover", "22222222-2222-2222-2222-222222222222", "封面.png");
    expect(fileKey.startsWith("public-library/file/")).toBe(true);
    expect(fileKey.endsWith(".pdf")).toBe(true);
    expect(coverKey.startsWith("public-library/cover/")).toBe(true);
    expect(coverKey.endsWith(".png")).toBe(true);
    // 绝不进入知识库 / 项目前缀，避免被知识库扫描或复用
    expect(fileKey.startsWith("knowledge/")).toBe(false);
    expect(fileKey.startsWith("projects/")).toBe(false);
    expect(fileKey.startsWith("users/")).toBe(false);
  });

  it("扩展名被裁剪为小写且限制长度，异常文件名不产生越权路径", () => {
    const key = buildLibraryObjectKey("file", "33333333-3333-3333-3333-333333333333", "../../etc/passwd.PDF");
    expect(key).toContain("33333333-3333-3333-3333-333333333333");
    expect(key.includes("..")).toBe(false);
    expect(key.endsWith(".pdf")).toBe(true);
  });
});

describe("公开文库类型判定与预览模式", () => {
  it("资料 / 封面 MIME 判定互不串用", () => {
    expect(isPublicLibraryFileMime(PDF)).toBe(true);
    expect(isPublicLibraryFileMime(DOCX)).toBe(true);
    expect(isPublicLibraryFileMime(PNG)).toBe(false);
    expect(isPublicLibraryCoverMime(PNG)).toBe(true);
    expect(isPublicLibraryCoverMime(JPEG)).toBe(true);
    expect(isPublicLibraryCoverMime(PDF)).toBe(false);
  });

  it("PDF 与图片可内联预览，Word 只能下载", () => {
    expect(isPublicLibraryInlinePreviewMime(PDF)).toBe(true);
    expect(isPublicLibraryInlinePreviewMime(PNG)).toBe(true);
    expect(isPublicLibraryInlinePreviewMime(DOCX)).toBe(false);
  });
});

describe("公开文库权限码与知识库权限码分离", () => {
  it("权限码使用 system:library:* 命名空间，不复用 system:knowledge:*", () => {
    const codes = Object.values(PUBLIC_LIBRARY_PERMISSIONS);
    expect(codes).toHaveLength(5);
    for (const code of codes) {
      expect(code.startsWith("system:library:")).toBe(true);
      expect(code.startsWith("system:knowledge:")).toBe(false);
    }
  });

  it("种子元数据与常量一一对应且唯一", () => {
    const seeded = PUBLIC_LIBRARY_PERMISSION_SEEDS.map((row) => row.code);
    expect(new Set(seeded).size).toBe(seeded.length);
    expect(new Set(seeded)).toEqual(new Set(Object.values(PUBLIC_LIBRARY_PERMISSIONS)));
    for (const row of PUBLIC_LIBRARY_PERMISSION_SEEDS) {
      expect(row.resource).toBe("public_library");
      expect(row.name.length).toBeGreaterThan(0);
    }
  });
});
