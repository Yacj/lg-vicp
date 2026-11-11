/**
 * 模块03 C 端界面证据：真实 Edge 浏览器跑 H5（手机号密码登录 → 公开文库列表 → 详情 → 在线预览）。
 * 仅访问本轮隔离库与 H5 dev server，不写生产。
 *
 * 注意：H5 只证明浏览器内的浏览/预览链路；小程序与原生 App 的下载+打开方式需真机验证（见 NOT_RUN）。
 */
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const CLIENT = process.env.UI_LIBRARY_CLIENT_URL ?? "http://127.0.0.1:8871";
const out = path.resolve(process.env.UI_LIBRARY_OUT ?? "docs/ai/evidence/public-library-2026-10-27/ui");
mkdirSync(out, { recursive: true });
const environment = JSON.parse(readFileSync(path.join(out, "environment.json"), "utf8"));
const credentials = JSON.parse(readFileSync(path.join(out, "credentials.json"), "utf8"));
const clientLogin = environment.clientLogin as { phone: string, password: string };

const log: Record<string, unknown> = {
  module: "public-library / C 端 H5 界面",
  clientUrl: CLIENT,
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
const context = await browser.newContext({
  viewport: { width: 420, height: 900 },
  locale: "zh-CN",
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
});
const page = await context.newPage();
page.on("console", message => {
  if (message.type() === "error") (log.consoleErrors as string[]).push(message.text().slice(0, 300));
});
page.on("requestfailed", request => {
  const url = request.url();
  if (/127\.0\.0\.1:8871/.test(url)) {
    (log.failedRequests as unknown[]).push({ url: url.slice(0, 200), reason: request.failure()?.errorText });
  }
});
const shot = async (name: string) => { await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false }); };
const step = (name: string, detail: Record<string, unknown> = {}) => {
  steps.push({ name, at: new Date().toISOString(), url: page.url(), ...detail });
};

try {
  // 1. 登录
  await page.goto(`${CLIENT}/#/pages/login`, { waitUntil: "networkidle", timeout: 180_000 });
  await page.waitForTimeout(4000);
  await shot("c01-login");
  step("login-page", { title: await page.title() });

  const phoneInput = page.locator('input[type="number"]').first();
  if (!(await phoneInput.count())) {
    const switchLink = page.getByText("账号密码登录").first();
    if (await switchLink.count()) await switchLink.click();
    await page.waitForTimeout(1500);
  }
  await page.locator('input[type="number"]').first().fill(clientLogin.phone);
  await page.locator('input[type="password"]').first().fill(clientLogin.password);

  // uni 的 wd-button 渲染为 view，登录前必须先勾选协议（否则按钮保持 disabled）
  const agreement = page.locator(".wd-checkbox__shape").first();
  if (await agreement.count()) await agreement.click();
  await page.waitForTimeout(800);
  await shot("c02-login-filled");

  await page.locator(".login-primary-button").first().click();
  await page.waitForTimeout(7000);
  await shot("c03-after-login");
  const afterLogin = await page.locator("body").innerText();
  const token = await page.evaluate(() => {
    const keys = Object.keys(localStorage);
    const hit = keys.find(key => /token/i.test(key));
    return hit ? localStorage.getItem(hit) : null;
  });
  step("client-login", {
    hasToken: Boolean(token),
    landedOutsideLogin: !page.url().includes("pages/login"),
    excerpt: afterLogin.slice(0, 300)
  });

  // 2. 公开文库列表
  await page.goto(`${CLIENT}/#/pages/library/index`, { waitUntil: "networkidle", timeout: 180_000 });
  await page.waitForTimeout(5000);
  await shot("c04-library-list");
  const listText = await page.locator("body").innerText();
  step("library-list", {
    hasTitle: listText.includes("公开文库"),
    hasIsolationHint: listText.includes("不属于小格知识库") || listText.includes("不会被 AI 检索"),
    hasSeedTitle: listText.includes("VICP 外墙保温系统构造图集"),
    hasCategoryFilter: listText.includes("构造图集"),
    excerpt: listText.slice(0, 600)
  });

  // 3. 详情
  const firstItem = page.getByText("VICP 外墙保温系统构造图集", { exact: false }).first();
  if (await firstItem.count()) {
    await firstItem.click();
    await page.waitForTimeout(4000);
    await shot("c05-library-detail");
    const detailText = await page.locator("body").innerText();
    step("library-detail", {
      url: page.url(),
      hasTitle: detailText.includes("VICP 外墙保温系统构造图集"),
      hasPreviewAction: detailText.includes("在线预览"),
      hasViewDocumentAction: detailText.includes("查看文档"),
      noWordHint: !detailText.includes("需下载后使用"),
      hasCoverPlaceholder: detailText.includes(".pdf") || detailText.includes("VICP 外墙保温系统构造图集.pdf"),
      hasIsolationHint: detailText.includes("不属于小格知识库"),
      excerpt: detailText.slice(0, 600)
    });

    // 4. 在线预览：新窗口应打开真实的签名 PDF 地址
    const popupPromise = context.waitForEvent("page", { timeout: 20_000 }).catch(() => null);
    const previewButton = page.getByText("在线预览", { exact: true }).first();
    if (await previewButton.count()) {
      await previewButton.click();
      const popup = await popupPromise;
      await page.waitForTimeout(4000);
      await shot("c06-after-preview-click");
      let previewCheck: Record<string, unknown> = { popupOpened: Boolean(popup) };
      if (popup) {
        await popup.waitForLoadState("domcontentloaded").catch(() => undefined);
        const url = popup.url();
        previewCheck = {
          ...previewCheck,
          url: url.replace(/^(https?:\/\/[^?]+).*/, "$1"),
          hasSignature: /Expires=|Signature=|OSSAccessKeyId=/i.test(url),
          httpOk: await context.request.get(url).then(response => response.ok()).catch(() => false),
        };
        step("client-preview-url", previewCheck);
      } else {
        step("client-preview-url", previewCheck);
      }
      if (popup) await popup.close().catch(() => undefined);
    }
  }

  // 5. 已下架提示：用一个不存在（或已下架）的 ID 深链详情，应给出明确提示而非崩溃
  await page.goto(`${CLIENT}/#/pages/library-detail/index?id=00000000-0000-4000-8000-000000000000`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForTimeout(4000);
  await shot("c07-unavailable");
  const unavailableText = await page.locator("body").innerText();
  step("unavailable-state", {
    hasUnavailableHint: unavailableText.includes("已下架") || unavailableText.includes("不存在"),
    excerpt: unavailableText.slice(0, 400)
  });

  log.result = steps.some(item => item.name === "library-list" && item.hasSeedTitle) ? "PASS" : "PARTIAL";
} catch (error) {
  log.result = "FAIL";
  log.error = String((error as Error)?.message ?? error).slice(0, 600);
  await shot("c99-client-failure").catch(() => undefined);
} finally {
  await context.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
  log.finishedAt = new Date().toISOString();
  writeFileSync(path.join(out, "ui-client-run.json"), `${JSON.stringify(log, null, 2)}\n`);
  console.log(JSON.stringify({ result: log.result, error: log.error ?? null, steps: steps.length }));
}
