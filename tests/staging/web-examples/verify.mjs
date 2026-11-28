import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, request } from "playwright-core";
import { examples } from "./fixture.mjs";

const origin = process.env.APP_BASE_URL || "http://127.0.0.1:18754";
if (origin !== "http://127.0.0.1:18754") throw Error("请使用独立测试站的回环入口 18754。");
const selected = process.argv[2] ? examples.filter(app => app.id === process.argv[2]) : examples;
if (!selected.length) throw Error("可单独验收 guide、quiz 或 recipe。");
const screenshotDir = process.env.LC_STAGE_SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const launchOptions = process.env.PLAYWRIGHT_EXECUTABLE_PATH
  ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : { channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" };
const owner = await request.newContext({ baseURL: origin });
let browser;
async function openWorkbench() {
  browser = await chromium.launch(launchOptions);
  return browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 1060 }, storageState: await owner.storageState() });
}
async function api(path, data, status = 200) {
  const response = data === undefined ? await owner.get(path) :
    await owner.post(path, { data, headers: { Origin: origin } });
  assert.equal(response.status(), status, path + " 返回 " + response.status());
  return response.json();
}
async function completed(path) {
  const until = Date.now() + 10 * 60_000;
  let seen = "";
  while (Date.now() < until) {
    const result = await api(path), job = result.task;
    const activity = result.activities?.find(entry => entry.jobId === job?.id)?.activity;
    const progress = [job?.status, ...(activity?.checks || []).map(c => (c.viewport || c.kind) + "/" + c.code)].join(" ");
    if (seen !== progress) { console.log(progress); seen = progress; }
    if (["failed", "cancelled", "waiting_key"].includes(job?.status)) throw Error("生成任务" + job.status);
    if (job?.status === "ready" && result.thread.headVersionId === job.id && !result.usage[job.id]?.personal?.pending)
      return { result, activity };
    await delay(1200);
  }
  throw Error("等待测试作品完成超时。");
}

try {
  const run = randomUUID();
  await api("/api/auth/register", { email: "web-examples-" + run + "@example.invalid", password: randomUUID() }, 201);
  await api("/api/account/model", { provider: "deepseek", key: "fixture-b-" + run });
  for (const app of selected) {
    const first = await openWorkbench();
    await first.goto("/");
    await first.getByLabel("描述你想创建的网页").fill(app.prompt);
    await first.getByRole("button", { name: "开始创作" }).click();
    await first.waitForURL(url => url.origin === origin && /^\/workspace\/[a-f0-9-]{36}$/.test(url.pathname));
    const id = new URL(first.url()).pathname.split("/").at(-1), path = "/api/projects/" + id;
    await browser.close();
    browser = undefined;
    console.log(app.title, id);
    const { result, activity } = await completed(path);
    assert.equal(result.goal.objective, app.prompt);
    const checks = activity.checks;
    assert.ok(checks.every(c => c.status === "done" && c.current));
    const apiChecks = checks.filter(c => c.kind === "api");
    assert.deepEqual(apiChecks.map(c => c.passed), app.cases ? [app.cases.length] : []);
    assert.deepEqual(checks.filter(c => c.kind === "browser").map(c => [c.viewport, c.passed, c.total]),
      ["mobile", "desktop"].map(viewport => [viewport, app.steps.length, app.steps.length]));
    const version = result.thread.headVersionId, snapshot = await api(path + "/versions?version=" + version);
    const usage = result.usage[version];
    const expectedCalls = Object.keys(app.files).length + checks.length + 3; // two plan updates and the final reply
    assert.equal(usage.messageId, result.task.messageId);
    assert.equal(usage.calls, expectedCalls);
    assert.deepEqual([usage.inputTokens, usage.outputTokens], [String(12 * expectedCalls), String(4 * expectedCalls)]);
    assert.equal(usage.personal.calls, expectedCalls);
    assert.equal(usage.failed + usage.partial + usage.personal.pending, 0);
    assert.equal(usage.platform, null);
    assert.equal(snapshot.source, app.files["index.html"]);
    if (!app.files["server.py"]) assert.equal(snapshot.bundle ?? null, null);
    else { assert.equal(snapshot.bundle.runtime, "python"); assert.equal(snapshot.bundle.files["server.py"], app.files["server.py"]); }
    const page = await openWorkbench();
    if (app.id === "guide" || screenshotDir) {
      await page.goto("/workspace/" + id);
      const turn = page.locator(".ws-conversation-turn").filter({ hasText: app.prompt });
      await turn.getByRole("button", { name: /预览本轮应用 V/ }).click();
      const preview = page.frameLocator('iframe[title="网页运行预览"]');
      await preview.getByRole("heading", { name: app.title, exact: true }).waitFor();
      if (app.id === "guide") {
        await preview.getByRole("link", { name: "展厅导览" }).click();
        await preview.getByRole("heading", { name: "一层纸本，二层陶器" }).waitFor();
        await preview.getByRole("link", { name: "开放时间" }).click();
        await preview.getByRole("heading", { name: "周六与周日 10:00 至 18:00" }).waitFor();
      }
      if (screenshotDir) {
        const processToggle = turn.getByRole("button", { name: /生成过程/ });
        if (await processToggle.getAttribute("aria-expanded") !== "true") await processToggle.click();
        await turn.locator(".ws-turn-usage summary").click();
        await turn.getByRole("list", { name: "实际检查" }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(screenshotDir, "web-workbench-" + app.id + ".png"), animations: "disabled" });
      }
    }
    await api(path + "/versions", { action: "publish", version, basePublishedVersionId: null });
    const visitor = await browser.newContext({ baseURL: origin, viewport: { width: 1120, height: 800 } });
    try {
      const published = await visitor.newPage();
      await published.goto("/p/" + id);
      const frame = published.frameLocator("iframe");
      await frame.getByRole("heading", { name: app.title }).waitFor();
      // Check the published version with different answers/quantities than the model's private check.
      if (app.id === "guide") {
        await frame.getByRole("link", { name: "开放时间" }).click();
        await frame.getByText("最后入馆时间为 17:30。").waitFor();
        await frame.getByRole("link", { name: "展厅导览" }).click();
        await frame.getByText("入口处可取纸本导览，楼梯旁设有座椅。").waitFor();
        assert.equal(new URL(published.url()).pathname, "/p/" + id);
      } else if (app.id === "quiz") {
        await frame.getByRole("button", { name: "木星" }).click();
        await frame.getByRole("button", { name: "地球" }).click();
        await frame.getByRole("heading", { name: "答对 2 / 2 题" }).waitFor();
      } else {
        await frame.getByLabel("原料克数").fill("80");
        await frame.getByLabel("原份数").fill("5");
        await frame.getByLabel("目标份数").fill("8");
        await frame.getByRole("button", { name: "换算" }).click();
        await frame.getByText("需要 128 克", { exact: true }).waitFor({ timeout: 35_000 });
      }
      if (screenshotDir) await published.screenshot({ path: join(screenshotDir, "web-example-" + app.id + ".png") });
    } finally { await visitor.close(); }
    await browser.close();
    browser = undefined;
    console.log(JSON.stringify({ example: app.id, runtime: snapshot.bundle?.runtime || "static", version,
      mobileSteps: app.steps.length, desktopSteps: app.steps.length, backendChecks: app.cases?.length || 0, published: true,
      calls: usage.calls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, referenceCny: usage.personal.costCny }));
  }
} finally {
  await browser?.close();
  await owner.dispose();
}
