import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";
import {chromium} from "playwright-core";

test("turn and account usage distinguish pending, failed, unpriced and personal costs on narrow screens", async t => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const code = await build({stdin: {resolveDir: root, loader: "jsx", contents: `
    import {createRoot} from "react-dom/client";
    import {TurnUsage} from "./components/studio/TurnUsage";
    import {UsageRecords} from "./components/studio/UsageRecords";
    const summaries = await fetch("/fixture").then(response => response.json());
    createRoot(document.querySelector("main")).render(<>
      {summaries.map((usage, index) => <TurnUsage key={index} usage={usage} />)}
      <div className="account-center"><UsageRecords projectId="demo" threadId="demo" /></div>
    </>);
  `}, outfile: "test.js", bundle: true, write: false, format: "esm", jsx: "automatic",
    define: {"process.env.NODE_ENV": '"production"', "process.env": "{}"}});
  const styles = await Promise.all(["workspace-models.css", "workspace-activity.css", "profile.css"].map(name =>
    readFile(new URL("../../components/studio/" + name, import.meta.url), "utf8")));
  const script = code.outputFiles.find(file => file.path.endsWith("/test.js")).text;
  styles.push(code.outputFiles.find(file => file.path.endsWith("/test.css")).text);
  const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 320, height: 760}});
  const source = {calls: 1, priced: 0, incomplete: 0, unpriced: 0, pending: 0, costCny: null};
  const summary = {calls: 1, failed: 0, partial: 0, inputTokens: null, outputTokens: null,
    cacheReadTokens: null, cacheWriteTokens: null, personal: null, platform: null};
  const large = "900719925474099300", exactCost = "1234567890123.000000000001";
  const summaries = [
    {...summary, inputTokens: large, outputTokens: "5", cacheReadTokens: "7", cacheWriteTokens: "3", personal: {...source, priced: 1, costCny: exactCost}},
    {...summary, failed: 1, partial: 1, platform: {...source, incomplete: 1}},
    {...summary, partial: 1, platform: {...source, pending: 1}},
    {...summary, inputTokens: "100", outputTokens: "2", platform: {...source, unpriced: 1}},
  ];
  const row = {id: "1", projectId: "demo", projectTitle: "虚构项目", threadId: "demo", provider: "openai", model: "gpt-4.1-mini",
    status: "success", createdAt: "2026-01-01T00:00:00Z", inputTokens: null, outputTokens: null, keySource: "personal"};
  const usage = [
    {...row, pricingState: "priced", costCny: exactCost, totalInputTokens: large, outputTokens: "5", cacheReadTokens: "7", cacheWriteTokens: "3"},
    {...row, id: "2", status: "failure", pricingState: "incomplete", failureKind: "network", keySource: "platform"},
    {...row, id: "3", status: "pending", pricingState: "pending"},
    {...row, id: "4", inputTokens: 7, outputTokens: 2, pricingState: null},
  ];
  // Every request is fulfilled locally, including the account usage API.
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/test.js") return route.fulfill({contentType: "application/javascript", body: script});
    if (path === "/style.css") return route.fulfill({contentType: "text/css", body: styles.join("\n")});
    if (path === "/fixture") return route.fulfill({json: summaries});
    if (path === "/api/account/usage") return route.fulfill({json: {usage, nextCursor: null}});
    if (path === "/") return route.fulfill({contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><main></main><script type="module" src="/test.js"></script>'});
    return route.fulfill({status: 404});
  });
  await page.goto("http://127.0.0.1:5088/");
  const turns = page.locator(".ws-turn-usage"), first = turns.first();
  await first.locator("summary").click();
  assert.match(await first.innerText(), /900,719,925,474,099,305 token/);
  assert.ok((await first.innerText()).includes("个人密钥参考成本 · ¥" + exactCost));
  assert.match(await first.innerText(), /缓存命中 7，缓存写入 3/);
  assert.match(await turns.nth(1).innerText(), /供应商未报告 token.*用量不完整/);
  assert.match(await turns.nth(2).innerText(), /等待用量/);
  assert.match(await turns.nth(3).innerText(), /102 token.*未定价/);
  const rows = page.locator(".usage-table tbody tr");
  await rows.first().waitFor();
  assert.ok((await rows.first().innerText()).includes("个人密钥参考成本 ¥" + exactCost));
  assert.match(await rows.first().innerText(), /900,719,925,474,099,300/);
  assert.match(await rows.nth(1).innerText(), /用量不完整/);
  assert.doesNotMatch(await rows.nth(1).innerText(), /¥0/);
  assert.match(await rows.nth(2).innerText(), /等待用量/);
  assert.match(await rows.nth(3).innerText(), /未定价/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "long values fit a 320px screen");
});
