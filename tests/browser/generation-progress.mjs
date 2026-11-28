import assert from "node:assert/strict";
import {mkdir, readFile} from "node:fs/promises";
import {dirname} from "node:path";
import {test} from "node:test";
import {chromium} from "playwright-core";

const base = process.env.APP_BASE_URL || "http://127.0.0.1:8787";
const groups = JSON.parse(await readFile(new URL("../../services/harness/models.json", import.meta.url)));
const selection = {provider: groups[0].provider, model: groups[0].models[0].id};
const createdAt = "2026-11-28T04:20:00Z";
const request = (id, content) => ({id, role: "user", content, createdAt});
const answer = (id, content) => ({id, role: "assistant", content, createdAt});
const v1 = "version-initial", v2 = "version-followup";
const heading = (where, name) => where.getByRole("heading", {name, exact: true});
const button = (where, name) => where.getByRole("button", {name, exact: true});
const versionButton = (page, n) => button(page, `预览本轮应用 V${n}`);

function state() {
  const project = {id: "progress-fixture", title: "客户管理工作台", updatedAt: createdAt};
  const thread = {...selection, id: project.id, projectId: project.id, title: "默认对话", updatedAt: createdAt,
    headVersionId: v1, baseVersionId: null, publishedBaseVersionId: null};
  const first = request("request-initial", "做一个客户管理系统，可以登记客户并查看客户列表。");
  const second = request("request-followup", "给客户列表增加状态筛选，并显示每位客户最近一次联系的时间。");
  const initialSummary = "已做好客户登记表和客户列表。可以打开预览，添加第一位客户。";
  const history = {jobId: v1, messageId: first.id, status: "ready", activity: {revision: 2,
    plan: [{text: "制作客户登记表和列表", status: "done"}], events: [{id: 1, kind: "write", path: "index.html", status: "done"}]}};
  const active = {jobId: v2, messageId: second.id, status: "running", activity: {revision: 5,
    plan: [{text: "查看现有客户列表", status: "done"}, {text: "添加客户状态筛选", status: "active"},
      {text: "显示最近联系时间", status: "pending"}],
    events: [{id: 1, kind: "read", path: "index.html", status: "done"},
      {id: 2, kind: "edit", path: "backend/clients.js", status: "running"}]}};
  const job = {...selection, id: v2, messageId: second.id, prompt: second.content, status: "running"};
  // The two requests arrive before the first result. Only durable IDs establish the pairing.
  const messages = [first, second, answer(v1, initialSummary)];
  const goal = {revision: 0, objective: first.content, criteria: []};
  const detail = {project, thread, messages, task: job, tasks: [job], activities: [history, active], goal};
  detail.usage = {[v2]:{calls:2, failed:0, partial:0, inputTokens:"1100", outputTokens:"100", cacheReadTokens:"200",
    cacheWriteTokens:"0", platform:null, personal:{calls:2, priced:0, incomplete:0, unpriced:2, pending:0, costCny:null}}};
  active.activity.checks = [{id:3,kind:"api",status:"failed",code:"cases",passed:1,total:2}];
  const source = new Map([
    [v1, '<h1>客户登记</h1><button onclick="fetch(\'/api/version\').then(r=>r.json()).then(x=>this.textContent=x.label)">核对后端</button>'],
    [v2, "<h1>按状态筛选客户</h1>"]
  ]);
  const versions = [{id: v1, label: "客户登记", threadId: thread.id, createdAt}];
  const bundle = {format: "lengchuang.web.v1", runtime: "node", files: {
    "index.html": source.get(v1), "backend/main.mjs": "export function handle(){}",
    "lengchuang.json": JSON.stringify({format: "lengchuang.web.v1", runtime: "node"}),
  }};
  function finish() {
    job.status = "ready"; active.status = "ready"; active.activity.revision++;
    for (const step of active.activity.plan) step.status = "done";
    for (const event of active.activity.events) event.status = "done";
    detail.tasks = []; thread.headVersionId = v2; thread.updatedAt = "2026-11-28T04:22:00Z";
    versions.unshift({id: v2, label: "客户筛选", threadId: thread.id, createdAt: thread.updatedAt});
    messages.push(answer(v2, '## 本轮修改\n\n- **筛选**按客户状态生效\n- 显示 `lastContact`\n\n| 字段 | 说明 |\n| --- | --- |\n| 状态 | 客户阶段 |\n\n<button id="from-model">按钮示例</button>'));
  }
  return {project, thread, detail, active, job, source, versions, bundle, finish};
}

async function setup(t, data, mobile = false) {
  const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport: mobile ? {width: 320, height: 740} : {width: 1366, height: 1030},
    isMobile: mobile, hasTouch: mobile, timezoneId: "Asia/Shanghai", colorScheme: "light"});
  context.setDefaultTimeout(12000);
  const errors = [], backendReads = [], versionReads = [], newTurns = [];
  const control = {failVersion: null, holdVersion: null, release: null, conflictGoal: null};
  await context.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname, version = url.searchParams.get("version");
    const ok = json => route.fulfill({json});
    if (path === "/api/session") return ok({user: {email: "demo@example.invalid"}});
    if (path === "/api/projects") return ok({projects: [data.project]});
    if (path === "/api/account/model") return ok({account: {displayName: "演示账号"}});
    if (path === "/api/models") return ok({groups: groups.map(group => ({...group, keySource: "personal"})), default: selection});
    const root = "/api/projects/" + data.project.id;
    if (path === root + "/threads") return ok({threads: [data.thread]});
    assert.equal(url.searchParams.get("thread"), data.thread.id, path);
    if (path === root) return ok(data.detail);
    if (path === root + "/goal") {
      if (route.request().method() === "POST") {
        const update = route.request().postDataJSON();
        if (control.conflictGoal) { data.detail.goal = control.conflictGoal; control.conflictGoal = null; }
        if (update.revision !== data.detail.goal.revision) return route.fulfill({status: 409, json: {error: "另一处已更新对话目标，请核对最新内容再保存。"}});
        data.detail.goal = {...update, revision: update.revision + 1};
      }
      return ok({goal: data.detail.goal});
    }
    if (path === root + "/messages" && route.request().method() === "POST") {
      const turn = route.request().postDataJSON();
      newTurns.push({prompt: turn.prompt, goal: data.detail.goal});
      data.detail.messages.push(request("added-" + newTurns.length, turn.prompt));
      return ok(data.detail);
    }
    if (path === "/api/runner/" + data.project.id + "/dispatch") return ok({state: "active", canLaunch: false});
    if (path === root + "/versions") {
      if (version) versionReads.push(version);
      if (version && control.holdVersion === version) {
        control.holdVersion = null;
        await new Promise(resolve => { control.release = resolve; });
      }
      if (version && control.failVersion === version) {
        control.failVersion = null;
        return route.fulfill({status: 503, json: {error: "这份历史版本暂时无法读取。"}});
      }
      const selected = version ?? data.thread.headVersionId;
      return ok({thread: data.thread, versions: data.versions, source: data.source.get(selected) ?? null,
        bundle: selected === v1 ? data.bundle : null, publication: null});
    }
    if (path === root + "/backend") {
      backendReads.push([version, route.request().postDataJSON().path]);
      return ok({status: 200, body: {label: "已读取初版后端"}});
    }
    throw Error("未定义的工作台请求 " + path);
  });
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + "/workspace/" + data.project.id);
  await heading(page, data.project.title).waitFor();
  return {page, control, backendReads, versionReads, newTurns};
}

test("the live request shows its plan and file activity, then links both immutable results", async t => {
  const data = state(), {page, control, backendReads, versionReads} = await setup(t, data);
  const first = page.locator(".ws-conversation-turn").filter({hasText: data.detail.messages[0].content});
  const current = page.locator(".ws-conversation-turn").filter({hasText: data.detail.messages[1].content});
  assert.equal(await first.locator(".ws-activity-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await current.locator(".ws-activity-toggle").getAttribute("aria-expanded"), "true");
  await first.getByText("已做好客户登记表和客户列表。", {exact: false}).waitFor();
  const pin = page.locator(".ws-reply .ws-current-progress");
  await pin.getByText("添加客户状态筛选").waitFor();
  assert.match(await pin.innerText(), /已完成 1\/3 步/);
  assert.equal(await page.locator("#ws-tool-panel").isVisible(), false);
  const files = current.getByRole("list", {name: "文件活动"});
  await files.getByRole("listitem").filter({hasText: "backend/clients.js"}).getByText("进行中").waitFor();
  await current.getByRole("list", {name:"实际检查"}).getByText("未通过").waitFor();
  const usage = current.locator(".ws-turn-usage");
  assert.match(await usage.locator("summary").innerText(),/1,200 token.*2 次未定价/);
  await usage.locator("summary").click();
  await usage.getByText(/模型调用 2 次/).waitFor();
  assert.equal(await first.locator(".ws-turn-usage").count(),0);
  await usage.locator("summary").click();
  await current.locator(".ws-activity-toggle").click();
  assert.equal(await files.count(), 0);
  await pin.click(); await files.waitFor();
  await current.locator(".ws-activity-toggle:focus").waitFor();
  if (process.env.ACTIVITY_SCREENSHOT) {
    await mkdir(dirname(process.env.ACTIVITY_SCREENSHOT), {recursive: true});
    await page.getByLabel("补充需求").focus();
    await page.locator(".ws-log").evaluate(log => { log.scrollTop = Math.max(0, log.scrollHeight - log.clientHeight - 42); });
    await page.screenshot({path: process.env.ACTIVITY_SCREENSHOT, animations: "disabled", style: "nextjs-portal {visibility:hidden}"});
  }
  data.active.activity.events[1].status = "failed"; data.active.activity.revision++;
  await files.getByRole("listitem").filter({hasText: "backend/clients.js"}).getByText("失败").waitFor();
  data.finish();
  await versionButton(current, 2).waitFor();
  assert.equal(await pin.count(), 0);
  await heading(current, "本轮修改").waitFor(); await current.locator("strong").getByText("筛选", {exact: true}).waitFor();
  await current.locator("code").getByText("lastContact", {exact: true}).waitFor();
  await current.getByRole("columnheader", {name: "字段"}).waitFor();
  assert.match(await current.locator(".ws-message-text").innerText(), /<button id="from-model">/);
  assert.equal(await page.locator("#from-model").count(), 0);
  assert.equal(await page.locator("#ws-tool-panel").isVisible(), false);

  // A failed or delayed old snapshot must never display the current result in its place.
  control.holdVersion = v1; control.failVersion = v1;
  await versionButton(first, 1).click();
  await page.getByText("正在读取此版本…").waitFor();
  assert.equal(await page.locator(".ws-tool-body iframe").count(), 0);
  control.release();
  await page.getByRole("alert").getByText("这份历史版本暂时无法读取。").waitFor();
  assert.equal(await page.locator(".ws-tool-body iframe").count(), 0);
  await button(page, "重新加载此版").click();
  const app = page.frameLocator('iframe[title="网页运行预览"]');
  await heading(app, "客户登记").waitFor(); await button(app, "核对后端").click();
  await button(app, "已读取初版后端").waitFor();
  assert.deepEqual(backendReads, [[v1, "/api/version"]]);
  await versionButton(current, 2).click(); await heading(app, "按状态筛选客户").waitFor();
  assert.deepEqual(versionReads, [v1, v1, v2]);
});

test("mobile preserves an unfinished plan after failure and opens the requested older version", async t => {
  const data = state();
  data.detail.tasks = []; data.job.status = "failed"; data.active.status = "failed";
  data.job.detail = "修改未完成，已有版本可以继续使用。";
  data.active.activity.events[1].status = "failed";
  data.detail.messages.push(answer(v2, data.job.detail));
  const {page} = await setup(t, data, true);
  const current = page.locator(".ws-task").filter({hasText: data.job.prompt});
  await current.getByText(data.job.detail, {exact: true}).waitFor();
  await current.locator(".ws-activity-toggle").tap();
  await current.getByRole("list", {name: "文件活动"}).getByText("失败").waitFor();
  assert.equal(await current.getByRole("list", {name: "生成计划"}).locator('[data-state="done"]').count(), 1);
  assert.equal(await current.locator(".ws-turn-preview").count(), 0);
  assert.equal(await page.locator(".ws-current-progress").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await versionButton(page, 1).tap();
  await heading(page.frameLocator('iframe[title="网页运行预览"]'), "客户登记").waitFor();
  await button(page, "返回项目对话").tap(); await current.getByText(data.job.detail).waitFor();
});

test("projects without an activity history keep their messages and only offer known versions", async t => {
  const data = state();
  delete data.detail.activities;
  data.detail.task = null; data.detail.tasks = [];
  data.detail.messages.push(answer("old-answer-without-version", "这轮只讨论颜色。"));
  const {page} = await setup(t, data);
  await page.getByText("这轮只讨论颜色。", {exact: true}).waitFor();
  assert.equal(await page.locator(".ws-generation-activity, .ws-current-progress").count(), 0);
  assert.equal(await page.getByRole("button", {name: /预览本轮应用/}).count(), 1);
  await versionButton(page, 1).click();
  await heading(page.frameLocator('iframe[title="网页运行预览"]'), "客户登记").waitFor();
});

test("the collapsed conversation goal can be edited, survives reload and preserves both drafts during a conflict", async t => {
  const data = state(), {page, control, newTurns} = await setup(t, data);
  const panel = page.locator(".ws-thread-goal"), summary = panel.locator("summary");
  assert.equal(await panel.getAttribute("open"), null);
  assert.match(await summary.innerText(), /客户管理系统/);
  await summary.click(); await button(panel, "编辑对话目标").click();
  await panel.getByLabel("目标", {exact: true}).fill("管理客户跟进记录");
  await panel.getByLabel("验收条件（每行一条）").fill("可筛选客户\n保存后刷新可见");
  const other = {revision: 1, objective: "另一处保存的登记目标", criteria: ["显示完整姓名"]};
  control.conflictGoal = other;
  await button(panel, "保存目标").click();
  await panel.getByText(other.objective, {exact: true}).and(panel.locator("p")).waitFor();
  assert.equal(await panel.getByLabel("目标", {exact: true}).inputValue(), "管理客户跟进记录");
  await button(panel, "仍保存我的编辑").click(); await panel.getByRole("status").waitFor();
  await page.reload(); await summary.click();
  await panel.getByText("保存后刷新可见", {exact: true}).waitFor();
  await summary.click();
  await page.getByLabel("补充需求").fill("仅调整列表排序"); await button(page, "发送").click();
  await page.getByText("仅调整列表排序", {exact: true}).waitFor();
  assert.deepEqual(newTurns, [{prompt: "仅调整列表排序", goal: {revision: 2, objective: "管理客户跟进记录", criteria: ["可筛选客户", "保存后刷新可见"]}}]);
});

test("a new execution check supersedes completed file activity, and a backend pass preserves client-side failures", async t => {
  const data = state();
  data.active.activity = {revision: 3, plan: [], events: [{id: 1, kind: "write", path: "index.html", status: "done"}],
    checks: [{id: 2, kind: "source", status: "failed", code: "syntax", current: true},
      {id: 3, kind: "api", status: "done", code: "ok", passed: 2, total: 2, current: true}]};
  const {page} = await setup(t, data);
  await page.locator(".ws-current-progress").getByText("后端业务检查 · 通过").waitFor();
  assert.equal(await page.locator(".ws-current-progress .ws-progress-total").count(), 0);
  data.finish();
  await page.getByText("本版源码检查发现问题，后端检查已通过").waitFor();
});

test("each width keeps its most recent check on the delivered source beside the backend result", async t => {
  const data = state();
  data.active.activity = { revision: 8, plan: [], events: [], checks: [
    { id: 1, kind: "browser", viewport: "desktop", status: "failed", code: "browser", reason: "missing", passed: 1, total: 5, current: false },
    { id: 2, kind: "browser", viewport: "desktop", status: "done", code: "ok", passed: 8, total: 8, current: true },
    { id: 3, kind: "browser", viewport: "mobile", status: "done", code: "ok", passed: 3, total: 3, current: true },
    { id: 4, kind: "api", status: "done", code: "ok", passed: 2, total: 2, current: true },
    { id: 5, kind: "browser", viewport: "mobile", status: "failed", code: "browser", reason: "overflow", passed: 4, total: 5, current: true },
  ] };
  const {page} = await setup(t, data, true);
  const current = page.locator(".ws-conversation-turn").filter({hasText: data.job.prompt});
  const list = current.getByRole("list", {name: "实际检查"});
  assert.match(await list.getByRole("listitem").nth(0).innerText(), /桌面浏览器[\s\S]*修改前/);
  assert.match(await list.getByRole("listitem").nth(4).innerText(), /手机浏览器[\s\S]*4\/5[\s\S]*横向溢出/);
  assert.match(await page.locator(".ws-current-progress").innerText(), /手机浏览器[\s\S]*横向溢出/);
  data.finish();
  await versionButton(current, 2).waitFor();
  const summary = current.locator(".ws-version-checks");
  assert.match(await summary.innerText(), /桌面浏览器通过/);
  assert.match(await summary.innerText(), /手机浏览器未通过/);
  assert.match(await summary.innerText(), /后端.*通过/);
  assert.doesNotMatch(await summary.innerText(), /手机浏览器通过|找不到控件/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("older browser checks and earlier successes cannot stand in for a missing or unavailable current run", async t => {
  const data = state();
  data.active.activity = { revision: 7, plan: [], events: [], checks: [
    { id: 1, kind: "browser", viewport: "mobile", status: "done", code: "ok", passed: 8, total: 8, current: false },
    { id: 2, kind: "browser", viewport: "desktop", status: "done", code: "ok", passed: 6, total: 6, current: true },
    { id: 3, kind: "browser", viewport: "desktop", status: "failed", code: "unavailable", reason: "runtime", passed: 2, total: 6, current: true },
  ] };
  data.finish();
  const {page} = await setup(t, data);
  const turn = page.locator(".ws-conversation-turn").filter({hasText: data.job.prompt});
  const toggle = turn.getByRole("button", {name: /生成过程/});
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  const unavailable = turn.getByRole("list", {name: "实际检查"}).getByRole("listitem").last();
  assert.match(await unavailable.innerText(), /2\/6[\s\S]*检查服务暂不可用/);
  const summary = turn.locator(".ws-version-checks");
  assert.match(await summary.innerText(), /桌面浏览器未能运行/);
  assert.match(await summary.innerText(), /手机浏览器待检查/);
  assert.doesNotMatch(await summary.innerText(), /通过/);
});
