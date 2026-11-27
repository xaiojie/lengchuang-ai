import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";

// Run against the production build; Vinext's development router behaves differently.
test("a visitor can open account pages from the built site and retain the project", async t => {
  const base = process.env.APP_BASE_URL || "http://127.0.0.1:8787";
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const prompt = "  给咖啡馆做一个网页。\n显示当天的菜单。  ";
  await page.goto(base);
  await page.getByLabel("描述你想创建的网页").fill(prompt);
  await page.getByRole("link", { name: "登录", exact: true }).click();
  await page.getByLabel("邮箱", { exact: true }).waitFor();
  await page.getByRole("link", { name: "返回首页" }).click();
  const input = page.getByLabel("描述你想创建的网页");
  await input.waitFor();
  assert.equal(await input.inputValue(), prompt);
  await page.getByRole("button", { name: "开始创作" }).click();
  await page.waitForURL(/\/workspace\/[a-f0-9-]+$/);
  const project = page.url();
  assert.equal(await page.locator(".turn-content").first().textContent(), prompt);
  await page.getByRole("link", { name: "保存到账号" }).click();
  await page.getByLabel("邮箱", { exact: true }).fill("navigation-" + randomUUID() + "@example.invalid");
  await page.getByLabel("密码", { exact: true }).fill(randomBytes(24).toString("hex"));
  await page.getByRole("button", { name: "注册并继续" }).click();
  await page.waitForURL(project);
  assert.equal(await page.locator(".turn-content").first().textContent(), prompt);
  await page.getByRole("link", { name: "我的项目", exact: true }).click();
  await page.getByRole("heading", { name: "我的项目", exact: true }).waitFor();
  assert.equal(await page.locator(".project-card").first().getAttribute("href"), new URL(project).pathname);
  assert.deepEqual(errors, []);
});
