import { z } from "zod";

const optionalString = z.preprocess((value) => value === "" ? undefined : value, z.string().optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(30).default(5),
  JWT_SECRET: z.string().min(16),
  JWT_B_ACCESS_EXPIRES_IN: z.string().default("24h"),
  JWT_C_ACCESS_EXPIRES_IN: z.string().default("30d"),
  JWT_PC_AI_ACCESS_EXPIRES_IN: z.string().default("30d"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  AI_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(20),
  // 知识库发布校验：默认只警告，严格模式阻止 AI_ENABLED 版本发布
  STRICT_KNOWLEDGE_PUBLISH_CHECK: z.stringbool().default(false),
  KNOWLEDGE_MAPPING_MIN_AI_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.85),
  // PDF 页面预览（P0-4）：逐页渲染 ORIGINAL PDF → OSS；低 DPI 满足移动端阅读，禁止全量页常驻内存
  PDF_PREVIEW_ENABLED: z.stringbool().default(true),
  PDF_PREVIEW_DPI: z.coerce.number().int().min(72).max(300).default(130),
  PDF_PREVIEW_FORMAT: z.enum(["png", "webp"]).default("png"),
  // PDF 文本层判定阈值：全文提取字符数低于该值视为 NO_TEXT_LAYER（转曲/扫描件），不是解析失败
  PDF_TEXT_LAYER_MIN_CHARS: z.coerce.number().int().min(0).default(20),
  // DOCX→LibreOffice→PDF 页图：正式知识入库默认关闭，改为离线高保真 PNG 上传；保留代码作 fallback
  DOCX_RENDER_ENABLED: z.stringbool().default(false),
  /** soffice 可执行文件路径；未配置时尝试 PATH 中的 soffice */
  SOFFICE_PATH: optionalString,
  DOCX_RENDER_TIMEOUT_MS: z.coerce.number().int().min(5000).max(600000).default(180000),
  AI_MAX_CONCURRENT_GENERATIONS: z.coerce.number().int().min(1).default(2),
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).default(200),
  AI_CONTEXT_MAX_MESSAGES: z.coerce.number().int().min(2).max(100).default(20),
  AI_CONTEXT_OUTPUT_RESERVE_RATIO: z.coerce.number().min(0).max(0.5).default(0.1),
  AI_SUMMARY_MESSAGE_THRESHOLD: z.coerce.number().int().min(4).max(200).default(12),
  AI_SUMMARY_TOKEN_THRESHOLD: z.coerce.number().int().min(500).max(20000).default(4000),
  AI_AGENT_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(8),
  AI_AGENT_MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(40).default(12),
  AI_AGENT_OVERALL_TIMEOUT_MS: z.coerce.number().int().min(10000).max(600000).default(120000),
  AI_AGENT_DUPLICATE_TOOL_LIMIT: z.coerce.number().int().min(2).max(10).default(2),
  AI_MEMORY_IDLE_MS: z.coerce.number().int().min(60000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
  AI_CONTEXT_BUCKET_SUMMARY_TOKENS: z.coerce.number().int().min(100).max(4000).default(800),
  AI_CONTEXT_BUCKET_MEMORY_TOKENS: z.coerce.number().int().min(100).max(4000).default(600),
  AI_CONTEXT_BUCKET_ATTACHMENT_TOKENS: z.coerce.number().int().min(100).max(4000).default(600),
  AI_CONTEXT_BUCKET_KNOWLEDGE_TOKENS: z.coerce.number().int().min(200).max(8000).default(2000),
  AI_CONTEXT_BUCKET_TOOL_TOKENS: z.coerce.number().int().min(200).max(8000).default(1500),
  AI_CONFIG_ENCRYPTION_KEY: z.string().refine(
    (value) => Buffer.byteLength(value, "utf8") === 32,
    "必须恰好为 32 字节"
  ),
  STORAGE_PROVIDER: z.enum(["minio", "oss"]).default("oss"),
  /** 对象存储实际读写目标。aliyun 使用下方 OSS_* 与 STORAGE_ACCESS_KEY；ctyun 使用 CTYUN_OBS_*。只改这一项即可切回。 */
  STORAGE_ACTIVE: z.enum(["aliyun", "ctyun"]).default("aliyun"),
  STORAGE_BUCKET: z.string().min(3).default("lg-vicp"),
  STORAGE_ENDPOINT: z.string().default("localhost"),
  STORAGE_PORT: z.coerce.number().int().positive().default(9000),
  STORAGE_USE_SSL: z.stringbool().default(false),
  STORAGE_PUBLIC_ENDPOINT: z.string().default("localhost"),
  STORAGE_PUBLIC_PORT: z.coerce.number().int().positive().default(9000),
  STORAGE_PUBLIC_USE_SSL: z.stringbool().default(false),
  STORAGE_ACCESS_KEY: z.string().min(1),
  STORAGE_SECRET_KEY: z.string().min(1),
  OSS_REGION: z.string().default("oss-cn-hangzhou"),
  OSS_ENDPOINT: optionalString,
  OSS_INTERNAL: z.stringbool().default(false),
  /** 天翼云 OBS 区域 endpoint，例如 https://obs.cn-ahwh1.ctyun.cn */
  CTYUN_OBS_ENDPOINT: optionalString,
  CTYUN_OBS_REGION: z.string().default("cn-ahwh1"),
  CTYUN_OBS_BUCKET: optionalString,
  CTYUN_OBS_ACCESS_KEY: optionalString,
  CTYUN_OBS_SECRET_KEY: optionalString,
  STORAGE_PRESIGN_EXPIRES_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  // 单文件上传上限：默认 1GB（甲方图纸/规范文件可达数百 MB），对象存储直传本身无此限制
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(1024 * 1024 * 1024),
  // 站点采集（01 模块）：限额由 Backend 强制，Skill 与前端只能在其内收敛，不能放大
  COLLECTION_SITE_MAX_PAGES: z.coerce.number().int().min(1).max(200).default(30),
  COLLECTION_SITE_MAX_DEPTH: z.coerce.number().int().min(0).max(5).default(2),
  COLLECTION_SITE_MAX_BYTES_PER_PAGE: z.coerce.number().int().min(10_000).max(20 * 1024 * 1024).default(2 * 1024 * 1024),
  COLLECTION_SITE_MAX_TOTAL_BYTES: z.coerce.number().int().min(100_000).max(200 * 1024 * 1024).default(20 * 1024 * 1024),
  COLLECTION_SITE_MAX_DURATION_MS: z.coerce.number().int().min(5_000).max(1_800_000).default(180_000),
  COLLECTION_SITE_MIN_INTERVAL_MS: z.coerce.number().int().min(200).max(60_000).default(800),
  COLLECTION_SITE_USER_AGENT: z.string().default("lg-vicp-collector/1.0 (+collection; contact: admin)"),
  COLLECTION_SITE_MAX_RECORDS: z.coerce.number().int().min(1).max(2000).default(200),
  /** 单次采集最多生成多少条 AI 摘要，避免一个数据源跑掉大量模型调用 */
  COLLECTION_AI_SUMMARY_PER_RUN: z.coerce.number().int().min(0).max(200).default(20),
  // 页面图片批量上传保护（P1）：单次批次总字节上限（默认 300MB，与 ZIP 解压上限对齐）
  PAGE_BATCH_MAX_TOTAL_BYTES: z.coerce.number().int().positive().default(300 * 1024 * 1024),
  // 页面图片批量上传保护：单次批次图片数量上限（默认 200，与 ZIP 条目上限对齐）
  PAGE_BATCH_MAX_ITEMS: z.coerce.number().int().min(1).max(2000).default(200),
  // 批量上传预检的并发读取上限（避免一次性把所有图片 Buffer 常驻内存）
  PAGE_BATCH_READ_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  // 页面识别任务对账阈值：PENDING/PROCESSING 超过该分钟数且无对应队列任务时判定为 stale 并恢复
  PAGE_RECOGNITION_STALE_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: optionalString,
  BOOTSTRAP_ADMIN_USERNAME: z.string().min(3).default("admin"),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(5),
  /** 内部服务间调用密钥（/api/v1/internal/* 鉴权）；空值视为未配置，内部接口整体禁用 */
  INTERNAL_API_KEY: z.preprocess((value) => value === "" ? undefined : value, z.string().min(16).optional()),
  /** 百度短语音识别极速版：API Key（未配置时语音识别接口返回 503） */
  BAIDU_ASR_API_KEY: optionalString,
  /** 百度短语音识别极速版：Secret Key */
  BAIDU_ASR_SECRET_KEY: optionalString,
  /** 微信小程序 AppID；与 AppSecret 同时配置后才开放微信手机号登录 */
  WECHAT_MINI_APP_ID: optionalString,
  /** 微信小程序 AppSecret，仅服务端使用，禁止返回前端 */
  WECHAT_MINI_APP_SECRET: optionalString
}).superRefine((value, context) => {
  if (value.STORAGE_ACTIVE !== "ctyun") return;
  for (const key of ["CTYUN_OBS_ENDPOINT", "CTYUN_OBS_BUCKET", "CTYUN_OBS_ACCESS_KEY", "CTYUN_OBS_SECRET_KEY"] as const) {
    if (!value[key]) context.addIssue({ code: "custom", path: [key], message: "STORAGE_ACTIVE=ctyun 时必填" });
  }
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`环境变量配置无效：${details}`);
  }

  return parsed.data;
}

export const env = loadEnv();
