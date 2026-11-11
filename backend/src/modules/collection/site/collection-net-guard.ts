/**
 * 站点采集网络守卫：所有出网请求必须经此处。
 * 防护范围：scheme/端口限制、私网/回环/链路本地/保留地址、DNS 重绑定（连接固定到已校验 IP）、
 * 重定向逐跳校验、响应体字节上限、超时。URL 由 B 端显式配置，网页内容不参与任何系统指令。
 */
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Transform, type Readable } from "node:stream";
import { env } from "../../../config/env.js";

export class CollectionNetError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CollectionNetError";
    this.code = code;
  }
}

const v4BlockList = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4]
] as const) {
  v4BlockList.addSubnet(network, prefix, "ipv4");
}

const v6BlockList = new BlockList();
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["64:ff9b::", 96]
] as const) {
  v6BlockList.addSubnet(network, prefix, "ipv6");
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data"
]);

function ipv4FromMapped(ip: string): string | null {
  const dot = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(ip);
  if (dot) return dot[1]!;
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (!hex) return null;
  const high = Number.parseInt(hex[1]!, 16);
  const low = Number.parseInt(hex[2]!, 16);
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
}

/** 私网/回环/链路本地/保留地址一律拒绝（IPv4-mapped IPv6 也按内嵌 IPv4 判断） */
export function isBlockedIp(ip: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const family = isIP(clean);
  if (family === 4) return v4BlockList.check(clean, "ipv4");
  if (family === 6) {
    const mapped = ipv4FromMapped(clean);
    if (mapped) return v4BlockList.check(mapped, "ipv4");
    return v6BlockList.check(clean, "ipv6");
  }
  return true;
}

/** 仅非生产环境生效：允许把 127.0.0.1 等用于真实采集冒烟（隔离验收用） */
function allowlistedHosts(): Set<string> {
  if (env.NODE_ENV === "production") return new Set();
  const raw = process.env.COLLECTION_SITE_ALLOW_PRIVATE_HOSTS ?? "";
  return new Set(raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean));
}

export function isPrivateHostAllowlisted(hostname: string, port: number): boolean {
  const list = allowlistedHosts();
  if (list.size === 0) return false;
  const host = hostname.toLowerCase();
  return list.has(host) || list.has(`${host}:${port}`);
}

function allowedPorts(): Set<number> {
  const configured = (process.env.COLLECTION_SITE_ALLOWED_PORTS ?? "")
    .split(",")
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((item) => Number.isInteger(item) && item > 0 && item < 65536);
  const ports = new Set<number>([80, 443]);
  for (const port of configured) ports.add(port);
  return ports;
}

export function effectivePort(url: URL): number {
  if (url.port) return Number.parseInt(url.port, 10);
  return url.protocol === "https:" ? 443 : 80;
}

/**
 * 校验单个 URL：只允许 http/https、无凭据、端口在白名单、主机名不是本机别名。
 * 不做 DNS 解析（由 resolveTarget 执行），便于单测与创建时快速反馈。
 */
export function assertAllowedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new CollectionNetError("COLLECTION_URL_INVALID", "网址格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CollectionNetError("COLLECTION_URL_SCHEME", "只允许 http/https 网址");
  }
  if (url.username || url.password) {
    throw new CollectionNetError("COLLECTION_URL_CREDENTIALS", "网址不允许携带账号密码");
  }
  const port = effectivePort(url);
  const host = url.hostname.toLowerCase();
  if (!host) throw new CollectionNetError("COLLECTION_URL_INVALID", "网址缺少主机名");
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".local")) {
    if (!isPrivateHostAllowlisted(host, port)) {
      throw new CollectionNetError("COLLECTION_URL_PRIVATE", "不允许采集本机或内网地址");
    }
  }
  if (!allowedPorts().has(port) && !isPrivateHostAllowlisted(host, port)) {
    throw new CollectionNetError("COLLECTION_URL_PORT", `端口 ${port} 不在允许范围（80/443）`);
  }
  url.hash = "";
  return url;
}

export type ResolvedTarget = { url: URL; address: string; family: 4 | 6 };

/** 解析并校验目标 IP；域名解析到任一私网地址即整体拒绝，避免轮询绕过 */
export async function resolveTarget(rawUrl: string | URL): Promise<ResolvedTarget> {
  const url = typeof rawUrl === "string" ? assertAllowedUrl(rawUrl) : rawUrl;
  const port = effectivePort(url);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateHostAllowlisted(host, port)) {
    const literal = isIP(host);
    if (literal === 4 || literal === 6) {
      return { url, address: host, family: literal };
    }
    const records = await dnsLookup(host, { all: true });
    const first = records[0];
    if (!first) throw new CollectionNetError("COLLECTION_DNS_FAILED", "域名解析失败");
    return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
  }
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    if (isBlockedIp(host)) {
      throw new CollectionNetError("COLLECTION_URL_PRIVATE", "不允许采集内网或保留地址");
    }
    return { url, address: host, family: literal };
  }
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookup(host, { all: true });
  } catch {
    throw new CollectionNetError("COLLECTION_DNS_FAILED", "域名解析失败");
  }
  if (records.length === 0) throw new CollectionNetError("COLLECTION_DNS_FAILED", "域名解析失败");
  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new CollectionNetError("COLLECTION_URL_PRIVATE", "域名解析到内网或保留地址，已拒绝");
    }
  }
  const first = records[0]!;
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

export type SafeFetchOptions = {
  timeoutMs: number;
  maxBytes: number;
  headers?: Record<string, string>;
  maxRedirects?: number;
  accept?: string;
  method?: "GET" | "HEAD";
};

export type SafeFetchResult = {
  status: number;
  finalUrl: string;
  contentType: string;
  body: Buffer;
  truncated: boolean;
  redirects: string[];
};

type RawResponse = {
  status: number;
  location: string | null;
  contentType: string;
  body: Buffer;
  truncated: boolean;
};

function decodeBody(stream: Readable, encoding: string, maxBytes: number): Promise<{ body: Buffer; truncated: boolean }> {
  let source: Readable = stream;
  const normalized = encoding.trim().toLowerCase();
  if (normalized === "gzip" || normalized === "x-gzip") source = stream.pipe(createGunzip());
  else if (normalized === "deflate") source = stream.pipe(createInflate());
  else if (normalized === "br") source = stream.pipe(createBrotliDecompress());
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let truncated = false;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({ body: Buffer.concat(chunks), truncated });
    };
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, callback) {
        if (truncated) return callback();
        const remaining = maxBytes - total;
        if (chunk.length >= remaining) {
          if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
          total = maxBytes;
          truncated = true;
          callback();
          return;
        }
        chunks.push(chunk);
        total += chunk.length;
        callback();
      }
    });
    source.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    source.pipe(limiter);
    limiter.on("data", () => { /* 数据在 transform 内累积 */ });
    limiter.on("end", finish);
    limiter.on("close", finish);
    stream.on("aborted", finish);
    stream.on("close", finish);
  });
}

function requestOnce(target: ResolvedTarget, options: SafeFetchOptions): Promise<RawResponse> {
  const { url, address, family } = target;
  const transport = url.protocol === "https:" ? https : http;
  const headers: Record<string, string> = {
    "User-Agent": env.COLLECTION_SITE_USER_AGENT,
    "Accept": options.accept ?? "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6",
    "Accept-Encoding": "identity",
    ...options.headers
  };
  return new Promise<RawResponse>((resolve, reject) => {
    const requestOptions = {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      port: effectivePort(url),
      path: `${url.pathname}${url.search}`,
      method: options.method ?? "GET",
      headers,
      agent: false,
      autoSelectFamily: false,
      servername: url.hostname.replace(/^\[|\]$/g, ""),
      // 关键：连接固定到已校验 IP，浏览器/系统层面不会二次解析（DNS rebinding 防护）
      // Node 20+ 在 autoSelectFamily 下会以 { all: true } 调用 lookup，必须返回地址数组
      lookup: (_hostname: string, lookupOptions: { all?: boolean }, callback: (...args: never[]) => void) => {
        const respond = callback as unknown as (...args: unknown[]) => void;
        if (lookupOptions?.all) {
          respond(null, [{ address, family }]);
          return;
        }
        respond(null, address, family);
      }
    } as unknown as https.RequestOptions;
    const requestFn = transport.request.bind(transport) as unknown as (
      requestOptions: https.RequestOptions,
      onResponse: (response: http.IncomingMessage) => void
    ) => http.ClientRequest;
    const request = requestFn(requestOptions, (response) => {
      const location = typeof response.headers.location === "string" ? response.headers.location : null;
      const contentType = String(response.headers["content-type"] ?? "");
      const encoding = String(response.headers["content-encoding"] ?? "");
      decodeBody(response, encoding, options.maxBytes)
        .then(({ body, truncated }) => resolve({ status: response.statusCode ?? 0, location, contentType, body, truncated }))
        .catch(reject);
    });
    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new CollectionNetError("COLLECTION_FETCH_TIMEOUT", "页面请求超时"));
    });
    request.on("error", (error) => {
      reject(error instanceof CollectionNetError
        ? error
        : new CollectionNetError("COLLECTION_FETCH_FAILED", error.message.slice(0, 200)));
    });
    request.end();
  });
}

/**
 * 安全抓取：手动跟随重定向，每一跳都重新做 URL 与 IP 校验；
 * 禁止 https→http 降级，重定向次数受限。
 */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? 5;
  const redirects: string[] = [];
  let current = assertAllowedUrl(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const target = await resolveTarget(current);
    const response = await requestOnce(target, options);
    if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
      if (hop === maxRedirects) {
        throw new CollectionNetError("COLLECTION_TOO_MANY_REDIRECTS", "重定向次数过多");
      }
      const next = new URL(response.location, current);
      const nextUrl = assertAllowedUrl(next.toString());
      if (current.protocol === "https:" && nextUrl.protocol === "http:") {
        throw new CollectionNetError("COLLECTION_INSECURE_REDIRECT", "拒绝从 https 降级到 http");
      }
      redirects.push(nextUrl.toString());
      current = nextUrl;
      continue;
    }
    return {
      status: response.status,
      finalUrl: current.toString(),
      contentType: response.contentType,
      body: response.body,
      truncated: response.truncated,
      redirects
    };
  }
  throw new CollectionNetError("COLLECTION_TOO_MANY_REDIRECTS", "重定向次数过多");
}

export function isHtmlContentType(contentType: string): boolean {
  const value = contentType.toLowerCase();
  return value.includes("text/html") || value.includes("application/xhtml+xml") || value.includes("text/plain");
}

/** 同源判断：协议 + 主机 + 端口一致，禁止跨授权域 */
export function isSameOrigin(a: string | URL, b: string | URL): boolean {
  try {
    const left = typeof a === "string" ? new URL(a) : a;
    const right = typeof b === "string" ? new URL(b) : b;
    if (left.protocol !== right.protocol) return false;
    if (left.hostname.replace(/^\[|\]$/g, "").toLowerCase() !== right.hostname.replace(/^\[|\]$/g, "").toLowerCase()) return false;
    return effectivePort(left) === effectivePort(right);
  } catch {
    return false;
  }
}
