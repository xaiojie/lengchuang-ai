import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium, request } from "playwright-core";
import { crmPrompt, customerName, followupNote, initialHtml, originalWidth, repairedWidth } from "./fixture.mjs";

const origin = process.env.APP_BASE_URL || "http://127.0.0.1:18754";
if (origin !== "http://127.0.0.1:18754") throw Error("CRM 验收仅接受私有站回环入口 18754。");
const screenshotDir = process.env.LC_STAGE_SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const contextOptions = { baseURL: origin, viewport: { width: 1440, height: 1120 }, deviceScaleFactor: 1 };
const launchOptions = process.env.PLAYWRIGHT_EXECUTABLE_PATH
  ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : { channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" };
const owner = await request.newContext({ baseURL: origin });
const runId = randomUUID(), tag = runId.slice(0, 8);
let browser;

async function api(path, data, expectedStatus = 200) {
  const options = { maxRedirects: 0, headers: { Origin: origin } };
  const response = data === undefined ? await owner.get(path, options) : await owner.post(path, { ...options, data });
  assert.equal(response.status(), expectedStatus, path + " HTTP " + response.status());
  return response.json();
}

async function completion(project) {
  const deadline = Date.now() + 600_000;
  let last = "";
  while (Date.now() < deadline) {
    const detail = await api(project);
    const task = detail.task;
    const checks = detail.activities.find(entry => entry.jobId === task?.id)?.activity.checks ?? [];
    const phase = JSON.stringify([task?.status, checks.map(check => [check.kind, check.viewport, check.code, check.reason])]);
    if (phase !== last) { console.log(phase); last = phase; }
    if (["cancelled", "failed", "waiting_key"].includes(task?.status)) throw Error("私有生成任务" + task.status + "。" + (task.detail ?? ""));
    if (task?.status === "ready" && detail.thread.headVersionId === task.id && !detail.usage[task.id]?.personal?.pending) return detail;
    await sleep(1_000);
  }
  throw Error("超过十分钟仍未取得本次生成的最终版本。");
}

async function empty(frame) {
  await frame.getByText("暂无客户", { exact: true }).waitFor({ timeout: 60_000 });
  await frame.getByText("新增 0 位，成交 0 元", { exact: true }).waitFor();
  for (const value of [customerName(tag), followupNote(tag), "虚构接口客户" + tag])
    assert.equal(await frame.getByText(value, { exact: true }).count(), 0);
}

try {
  await api("/api/auth/register", { email: "crm-browser-" + runId + "@example.invalid", password: randomUUID() }, 201);
  await api("/api/account/model", { provider: "deepseek", key: "fixture-a-" + runId });
  browser = await chromium.launch(launchOptions);
  const first = await browser.newPage({ ...contextOptions, storageState: await owner.storageState() });
  await first.goto("/");
  await first.getByLabel("描述你想创建的网页").fill(crmPrompt);
  await first.getByRole("button", { name: "开始创作" }).click();
  await first.waitForURL(url => url.origin === origin && /^\/workspace\/[a-f0-9-]{36}$/.test(url.pathname));
  const id = new URL(first.url()).pathname.split("/").at(-1);
  const signedIn = await first.context().storageState();
  await browser.close();
  browser = undefined;
  const project = "/api/projects/" + id;
  console.log("私有验收项目 " + id);
  const detail = await completion(project);
  const { id: version, messageId } = detail.task;
  assert.equal(detail.messages.find(message => message.id === messageId)?.content, crmPrompt);
  const activity = detail.activities.find(entry => entry.jobId === version && entry.messageId === messageId)?.activity;
  assert.ok(activity, "完成的生成任务应有自己的实际检查记录");
  const checks = activity.checks ?? [];
  assert.deepEqual(checks.map(({ kind, viewport, code, passed, total, reason, current }) => [kind, viewport, code, passed, total, reason, current]), [
    ["source", undefined, "ok", undefined, undefined, undefined, false],
    ["api", undefined, "ok", 2, 2, undefined, false],
    ["browser", "mobile", "browser", 17, 18, "overflow", false],
    ["source", undefined, "ok", undefined, undefined, undefined, true],
    ["api", undefined, "ok", 2, 2, undefined, true],
    ["browser", "mobile", "ok", 18, 18, undefined, true],
    ["browser", "desktop", "ok", 18, 18, undefined, true],
  ]);
  const browserFields = ["id", "kind", "viewport", "status", "code", "passed", "total", "reason", "current"];
  for (const check of checks.filter(check => check.kind === "browser")) {
    assert.ok(Object.keys(check).every(key => browserFields.includes(key)));
    assert.equal(check.status, check.code === "ok" ? "done" : "failed");
  }
  const saved = await api(project + "/versions?version=" + version);
  assert.equal(saved.bundle.runtime, "node");
  assert.equal(saved.source, initialHtml.replace(originalWidth, repairedWidth));
  assert.equal(saved.bundle.files["index.html"], saved.source);
  assert.deepEqual(activity.plan.map(step => step.status), ["done"]);
  const usage = detail.usage[version];
  assert.equal(usage.messageId, messageId);
  assert.equal(usage.calls, 15);
  assert.equal(usage.failed, 0);
  assert.equal(usage.partial, 0);
  assert.equal(usage.inputTokens, "180");
  assert.equal(usage.outputTokens, "60");
  assert.equal(usage.personal.calls, 15);
  assert.equal(usage.personal.pending, 0);
  assert.equal(usage.personal.incomplete, 0);
  assert.equal(usage.personal.priced + usage.personal.unpriced, 15);
  if (usage.personal.priced) assert.match(usage.personal.costCny, /^\d+(\.\d+)?$/);
  else assert.equal(usage.personal.costCny, null);
  assert.equal(usage.platform, null);
  const summary = JSON.stringify({ checks, usage });
  for (const secret of [customerName(tag), followupNote(tag), "虚构接口客户" + tag, "fixture-a-" + runId, "/api/customers"])
    assert.ok(!summary.includes(secret));

  // Reopen the normal authenticated workspace after the server finishes with the original browser closed.
  browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({ ...contextOptions, storageState: signedIn });
  page.setDefaultTimeout(45_000);
  await page.goto("/workspace/" + id);
  const turn = page.locator(".ws-conversation-turn").filter({ hasText: crmPrompt });
  const previewButton = turn.getByRole("button", { name: /预览本轮应用 V/ });
  await previewButton.waitFor();
  const toggle = turn.getByRole("button", { name: /生成过程/ });
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  const results = turn.getByRole("list", { name: "实际检查" });
  const previous = results.getByRole("listitem").filter({ hasText: "页面横向溢出" });
  assert.match(await previous.innerText(), /手机浏览器[\s\S]*17\/18[\s\S]*修改前/);
  const versionText = await turn.locator(".ws-version-checks").innerText();
  assert.match(versionText, /桌面浏览器通过/);
  assert.match(versionText, /手机浏览器通过/);
  assert.match(versionText, /后端检查已通过/);
  await turn.locator(".ws-turn-usage summary").click();
  await turn.getByText(/模型调用 15 次/).waitFor();
  if (screenshotDir) {
    await results.scrollIntoViewIfNeeded();
    await turn.locator(".ws-version-checks").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(screenshotDir, "crm-browser-workbench.png"), animations: "disabled" });
  }
  await previewButton.click();
  const preview = page.frameLocator('iframe[title="网页运行预览"]');
  await empty(preview);
  const previewOnly = "预览专用客户" + tag;
  await preview.getByLabel("客户姓名", { exact: true }).fill(previewOnly);
  await preview.getByRole("button", { name: "登记客户", exact: true }).click();
  await preview.locator("li").getByText(previewOnly, { exact: true }).waitFor();

  await page.getByRole("button", { name: "发布", exact: true }).last().click();
  await page.getByRole("button", { name: /试跑并(重新)?发布/ }).click();
  await page.getByText("已发布，可以打开或复制作品链接。").waitFor({ timeout: 90_000 });
  const visitor = await browser.newContext(contextOptions);
  const publicPage = await visitor.newPage();
  await publicPage.goto("/p/" + id);
  const published = publicPage.frameLocator("iframe");
  await empty(published);
  assert.equal(await published.getByText(previewOnly, { exact: true }).count(), 0);
  if (screenshotDir)
    await publicPage.screenshot({ path: join(screenshotDir, "crm-browser-published-empty.png"), animations: "disabled" });
  console.log(JSON.stringify({ project: id, version, source: "staging-fixture", detected: "mobile overflow at step 18",
    mobile: "18/18", desktop: "18/18", previewInitiallyEmpty: true, publishedInitiallyEmpty: true,
    calls: usage.calls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, pricing: usage.personal }));
} finally {
  await browser?.close();
  await owner.dispose();
}
