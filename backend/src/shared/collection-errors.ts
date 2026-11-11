import { AppError } from "./errors.js";

export const COLLECTION_ERROR_CODES = {
  COLLECTION_TASK_NOT_CONFIRMABLE: "COLLECTION_TASK_NOT_CONFIRMABLE",
  COLLECTION_TASK_ALREADY_IMPORTED: "COLLECTION_TASK_ALREADY_IMPORTED",
  COLLECTION_RESULT_MISSING: "COLLECTION_RESULT_MISSING",
  COLLECTION_SOURCE_DISABLED: "COLLECTION_SOURCE_DISABLED",
  COLLECTION_SOURCE_DUPLICATE: "COLLECTION_SOURCE_DUPLICATE",
  COLLECTION_INFLIGHT: "COLLECTION_INFLIGHT",
  COLLECTION_URL_PRIVATE: "COLLECTION_URL_PRIVATE",
  COLLECTION_URL_INVALID: "COLLECTION_URL_INVALID",
  COLLECTION_URL_SCHEME: "COLLECTION_URL_SCHEME",
  COLLECTION_URL_PORT: "COLLECTION_URL_PORT",
  COLLECTION_DISABLED: "COLLECTION_DISABLED",
  COLLECTION_RUN_NOT_RUNNING: "COLLECTION_RUN_NOT_RUNNING",
  COLLECTION_RUN_RUNNING: "COLLECTION_RUN_RUNNING",
  COLLECTION_RUN_MISMATCH: "COLLECTION_RUN_MISMATCH"
} as const;

export type CollectionErrorCode = (typeof COLLECTION_ERROR_CODES)[keyof typeof COLLECTION_ERROR_CODES];

const SPECS: Record<CollectionErrorCode, { statusCode: number; message: string }> = {
  COLLECTION_TASK_NOT_CONFIRMABLE: { statusCode: 400, message: "当前采集任务不在待确认状态，不能导入知识库" },
  COLLECTION_TASK_ALREADY_IMPORTED: { statusCode: 409, message: "该采集任务已经导入知识库，不能重复入库" },
  COLLECTION_RESULT_MISSING: { statusCode: 400, message: "采集任务没有可用结果文件，不能导入知识库" },
  COLLECTION_SOURCE_DISABLED: { statusCode: 400, message: "采集源已停用" },
  COLLECTION_SOURCE_DUPLICATE: { statusCode: 409, message: "该网站地址已存在数据源，请直接编辑已有数据源" },
  COLLECTION_INFLIGHT: { statusCode: 409, message: "该采集源已有进行中的任务，请等待完成后再触发" },
  COLLECTION_URL_PRIVATE: { statusCode: 400, message: "网址解析到内网或保留地址，已拒绝" },
  COLLECTION_URL_INVALID: { statusCode: 400, message: "网址格式不正确" },
  COLLECTION_URL_SCHEME: { statusCode: 400, message: "只允许 http/https 网址" },
  COLLECTION_URL_PORT: { statusCode: 400, message: "网址端口不在允许范围（80/443）" },
  COLLECTION_DISABLED: { statusCode: 400, message: "该采集任务已停用，请先启用" },
  COLLECTION_RUN_NOT_RUNNING: { statusCode: 400, message: "该运行已结束，无法取消" },
  COLLECTION_RUN_RUNNING: { statusCode: 409, message: "该运行仍在进行，不能重试" },
  COLLECTION_RUN_MISMATCH: { statusCode: 400, message: "运行与任务不匹配" }
};

export class CollectionError extends AppError {
  constructor(code: CollectionErrorCode, message?: string) {
    const spec = SPECS[code];
    super(code, message ?? spec.message, spec.statusCode, { errorCode: code });
  }
}
