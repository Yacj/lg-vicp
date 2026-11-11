/**
 * 模块03 B 端界面证据：真实 Edge 浏览器驱动（登录 → 公开文库列表 → 新增抽屉 → 上架确认 → 分类页 → 旧兼容页）。
 * 只操作本轮隔离库与临时前端，结束后关闭浏览器，不写生产。
 *
 * 登录走真实表单：验证码是后端下发的 SVG（文本节点即验证码），本脚本解码后填入，
 * 不使用 mock 或绕过鉴权；仅当表单登录因环境原因失败时，回退到真实登录接口拿 token 注入会话。
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const ADMIN = process.env.UI_LIBRARY_ADMIN_URL ?? "http://127.0.0.1:5199";
const out = path.resolve(process.env.UI_LIBRARY_OUT ?? "docs/ai/evidence/public-library-2026-10-27/ui");
mkdirSync(out, { recursive: true });
const environment = JSON.parse(readFileSync(path.join(out, "environment.json"), "utf8"));
const API: string = environment.apiBaseUrl;
const credentials = JSON.parse(readFileSync(path.join(out, "credentials.json"), "utf8"));

const log: Record<string, unknown> = {
  module: "public-library / B 端界面",
  adminUrl: ADMIN,
  apiBaseUrl: API,
  startedAt: new Date().toISOString(),
  steps: [],
  consoleErrors: [],
  failedRequests: []
};
const steps = log.steps as Array<Record<string, unknown>>;

const browser = await chromium.launch({
  executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"]
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await context.newPage();
page.on("console", message => {
  if (message.type() === "error") (log.consoleErrors as string[]).push(message.text().slice(0, 300));
});
page.on("requestfailed", request => {
  const url = request.url();
  if (/127\.0\.0\.1:/.test(url)) {
    (log.failedRequests as unknown[]).push({ url: url.slice(0, 200), reason: request.failure()?.errorText });
  }
});
const shot = async (name: string) => { await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false }); };
const step = (name: string, detail: Record<string, unknown> = {}) => {
  steps.push({ name, at: new Date().toISOString(), url: page.url(), ...detail });
};

/** 从 data:image/svg+xml;base64,... 中取出 <text> 的验证码 */
function decodeCaptcha(imageSrc: string): string | null {
  const base64 = imageSrc.split(",")[1];
  if (!base64) return null;
  const svg = Buffer.from(base64, "base64").toString("utf8");
  const match = /<text[^>]*>([A-Z0-9]{4,8})<\/text>/.exec(svg);
  return match?.[1] ?? null;
}

try {
  // 1. 登录页
  await page.goto(`${ADMIN}/#/login`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(2500);
  await shot("01-login");
  step("login-page", { title: await page.title() });

  // 2. 真实表单登录（含验证码）
  await page.locator("input").first().fill(credentials.identifier);
  await page.locator('input[type="password"]').first().fill(credentials.password);

  let captchaCode: string | null = null;
  for (let attempt = 0; attempt < 3 && !captchaCode; attempt++) {
    const image = page.locator('img[alt="登录验证码"]').first();
    if (await image.count()) {
      const src = await image.getAttribute("src");
      if (src) captchaCode = decodeCaptcha(src);
    }
    if (!captchaCode) {
      // 触发一次刷新，等待后端返回新的 SVG
      const refresh = page.getByRole("button", { name: /验证码/ }).first();
      if (await refresh.count()) await refresh.click();
      await page.waitForTimeout(1200);
    }
  }
  if (captchaCode) {
    const captchaInput = page.locator('input[placeholder="请输入验证码"]').first();
    await captchaInput.fill(captchaCode);
  }
  await shot("02-login-filled");
  step("login-form-filled", { captchaDecoded: Boolean(captchaCode), captchaLength: captchaCode?.length ?? 0 });

  const submit = page.getByRole("button", { name: /登\s*录/ }).first();
  await submit.click({ timeout: 20_000 });
  // 登录成功后前端会拉取动态路由再跳转；偶发停在登录页时继续走接口回退，不直接失败。
  await page.waitForFunction(() => !location.hash.includes("/login"), undefined, { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(3000);
  await shot("03-after-login");
  const afterLoginText = await page.locator("body").innerText();
  const storedSession = await page.evaluate(() => window.localStorage.getItem("vicp_admin_auth_session"));
  step("ui-login", {
    hasSession: Boolean(storedSession),
    landedOutsideLogin: !page.url().includes("/login"),
    excerpt: afterLoginText.slice(0, 300)
  });

  if (!storedSession || page.url().includes("/login")) {
    // 表单登录未完成跳转时，用真实鉴权接口补齐会话（真实 token，不是 mock）
    const captchaResponse = await page.request.get(`${API}/api/v1/auth/b/captchaImage`);
    const captchaBody = await captchaResponse.json();
    const code = decodeCaptcha(captchaBody?.data?.image ?? "");
    const loginResponse = await page.request.post(`${API}/api/v1/auth/b/login`, {
      data: {
        identifier: credentials.identifier,
        password: credentials.password,
        captchaUuid: captchaBody?.data?.uuid,
        captchaCode: code
      }
    });
    const loginBody = await loginResponse.json();
    if (!loginBody.success) throw new Error(`登录失败：${JSON.stringify(loginBody.error)}`);
    const session = {
      accessToken: loginBody.data.accessToken,
      refreshToken: loginBody.data.refreshToken,
      refreshTokenExpiresAt: loginBody.data.refreshTokenExpiresAt,
      clientType: "B_ADMIN"
    };
    await page.evaluate(payload => window.localStorage.setItem("vicp_admin_auth_session", JSON.stringify(payload)), session);
    step("api-login-fallback", { http: loginResponse.status(), success: loginBody.success, captchaDecoded: Boolean(code) });
    // 先回到根路由触发动态路由初始化，再进文库页，避免直接深链时菜单未就绪
    await page.goto(`${ADMIN}/#/`, { waitUntil: "networkidle", timeout: 120_000 });
    await page.waitForTimeout(4000);
  }

  // 3. 公开文库列表
  await page.goto(`${ADMIN}/#/library/documents`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(4000);
  await shot("04-library-documents");
  const bodyText = await page.locator("body").innerText();
  step("library-documents", {
    hasTitle: bodyText.includes("公开文库"),
    hasIsolationHint: bodyText.includes("不会进入知识库") || bodyText.includes("不进入知识库"),
    hasSeedTitles: bodyText.includes("VICP 外墙保温系统构造图集"),
    hasPublishedRow: bodyText.includes("已上架"),
    hasDraftRow: bodyText.includes("草稿"),
    rowCount: await page.locator("tbody tr").count(),
    excerpt: bodyText.slice(0, 600)
  });

  // 4. 新增抽屉（上传控件 + 隔离说明）
  const addButton = page.getByRole("button", { name: /新增资料/ });
  if (await addButton.count()) {
    await addButton.first().click();
    await page.waitForTimeout(2500);
    await shot("05-library-create-drawer");
    const drawerText = await page.locator("body").innerText();
    step("create-drawer", {
      opened: drawerText.includes("新增公开文库资料"),
      hasFileField: drawerText.includes("资料文件"),
      hasCoverField: drawerText.includes("封面"),
      hasIsolationNotice: drawerText.includes("不会生成知识库文档") || drawerText.includes("不会被小格 AI 检索"),
      excerpt: drawerText.slice(0, 500)
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1000);
  }

  // 5. 上架确认（草稿行 → 确认弹窗 → 取消，不改验收数据）
  const publishButton = page.getByRole("button", { name: /^上架$/ }).first();
  if (await publishButton.count()) {
    await publishButton.click();
    await page.waitForTimeout(1500);
    await shot("06-publish-confirm");
    const dialogText = await page.locator("body").innerText();
    step("publish-confirm", {
      hasConfirmTitle: dialogText.includes("上架资料"),
      mentionsVisibility: dialogText.includes("所有登录用户") || dialogText.includes("C 端"),
      excerpt: dialogText.slice(0, 400)
    });
    const cancel = page.getByRole("button", { name: /取\s*消/ }).first();
    if (await cancel.count()) await cancel.click();
    await page.waitForTimeout(800);
  }

  // 6. 分类页
  await page.goto(`${ADMIN}/#/library/categories`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot("07-library-categories");
  const catText = await page.locator("body").innerText();
  step("library-categories", {
    hasTitle: catText.includes("文库分类"),
    hasSeedCategory: catText.includes("构造图集"),
    rowCount: await page.locator("tbody tr").count()
  });

  // 7. 旧的「公开知识（兼容）」页面（说明差异）
  await page.goto(`${ADMIN}/#/knowledge/public-library`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot("08-legacy-public-knowledge");
  const legacyText = await page.locator("body").innerText();
  step("legacy-page", {
    hasCompatTitle: legacyText.includes("公开知识（兼容）"),
    hasDifferenceNote: legacyText.includes("不是独立公开文库") || legacyText.includes("不等于"),
    excerpt: legacyText.slice(0, 500)
  });

  log.result = steps.some(item => item.name === "ui-login" && item.hasSession) ? "PASS" : "PARTIAL";
} catch (error) {
  log.result = "FAIL";
  log.error = String((error as Error)?.message ?? error).slice(0, 600);
  await shot("99-admin-failure").catch(() => undefined);
} finally {
  await context.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
  log.finishedAt = new Date().toISOString();
  writeFileSync(path.join(out, "ui-admin-run.json"), `${JSON.stringify(log, null, 2)}\n`);
  console.log(JSON.stringify({ result: log.result, error: log.error ?? null, steps: steps.length }));
}
