import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";
import {chromium} from "playwright-core";
import {publishedDocument, publishedPolicy} from "../../components/studio/preview.ts";
import {openTool} from "../workspace-controls.mjs";

// Standalone: PLAYWRIGHT_CHANNEL=chrome node --test tests/browser/crm-native-forms.mjs
async function listen(t, respond) {
  const server = createServer((req, res) => {
    Promise.resolve(respond(req, res)).catch(error => {
      res.writeHead(500).end(error.message);
    });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return "http://127.0.0.1:" + server.address().port;
}

async function fixtureSite(t, receiver) {
  const [crm, bridge, bundle] = await Promise.all([
    readFile(new URL("../fixtures/native-form-crm.html", import.meta.url), "utf8"),
    readFile(new URL("../../public/lc-app-frame-v1.js", import.meta.url)),
    build({
      entryPoints: [fileURLToPath(new URL("../fixtures/native-form-studio.jsx", import.meta.url))],
      outfile: "studio.js", write: false, bundle: true, format: "esm", jsx: "automatic",
      define: {"process.env.NODE_ENV": '"production"', "process.env": "{}"},
    }),
  ]);
  const published = new Map(), customers = new Map(), saves = [];
  const version = "fixture-version";
  function data(id) {
    const backend = id === "crm-backend";
    const source = crm.replace("__RECEIVER__", receiver).replace("__USE_BACKEND__", String(backend));
    const manifest = {format: "lengchuang.web.v1", runtime: "node"};
    return {thread: {id, headVersionId: version}, versions: [], source, publication: published.get(id) ?? null,
      bundle: backend ? {...manifest, files: {"index.html": source, "lengchuang.json": JSON.stringify(manifest)}} : null};
  }
  const origin = await listen(t, async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const [, root, family, id, action] = url.pathname.split("/");
    const send = (type, body, headers = {}) => res.writeHead(200, {"Content-Type": type, "Cache-Control": "no-store", ...headers}).end(body);
    const json = value => send("application/json", JSON.stringify(value));
    if (root === "studio.js" || root === "studio.css") {
      const asset = bundle.outputFiles.find(file => file.path.endsWith("/" + root));
      return send(root === "studio.css" ? "text/css" : "text/javascript", asset.contents);
    }
    if (root === "lc-app-frame-v1.js") return send("text/javascript", bridge);
    if (root === "fixture") return json(data(family));
    if (["workspace", "compare", "trial"].includes(root)) {
      // This header simulates a browser embedding the studio without permission for forms.
      const headers = url.searchParams.has("blockForms") ? {"Content-Security-Policy": "sandbox allow-scripts allow-same-origin"} : {};
      return send("text/html; charset=utf-8", '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/studio.css"><div id="root"></div><script type="module" src="/studio.js"></script>', headers);
    }
    if (root === "p" && published.has(family)) {
      const {source, bundle} = data(family);
      return send("text/html; charset=utf-8", publishedDocument(family, source, bundle ? version : undefined),
        {"Content-Security-Policy": publishedPolicy(Boolean(bundle))});
    }
    if (root === "api" && req.method === "POST") {
      let text = "";
      for await (const chunk of req) text += chunk;
      const call = JSON.parse(text);
      if (family === "projects" && action === "versions" && call.action === "publish" && call.version === version) {
        published.set(id, {versionId: version, publishedAt: "2026-01-01T00:00:00Z"});
        return json({url: "/p/" + id});
      }
      if (["projects", "apps"].includes(family) && id === "crm-backend" && action === "backend" &&
          url.searchParams.get("version") === version && call.path === "/api/customers") {
        const rows = customers.get(family) ?? [];
        if (call.method === "GET") return json({status: 200, body: rows});
        if (call.method === "POST") {
          customers.set(family, [...rows, call.body]);
          saves.push({family, customer: call.body});
          return json({status: 201, body: {saved: true}});
        }
      }
    }
    res.writeHead(404).end();
  });
  return {origin, saves, published};
}

const button = (view, name) => view.getByRole("button", {name, exact: true});
const summary = (view, count, total) => view.getByText("客户 " + count + " 位，预计成交额 " + total + " 元", {exact: true}).waitFor();

async function save(view, name, amount) {
  await button(view, "新增客户").click();
  await view.getByLabel("客户名称").fill(name);
  await view.getByLabel("预计成交额").fill(String(amount));
  await button(view, "保存客户").click();
  await view.getByRole("listitem").filter({hasText: name}).waitFor();
}

async function checkIsolation(page, receiver, received, downloads) {
  const frame = page.frameLocator("iframe");
  const tokens = (await page.locator("iframe").getAttribute("sandbox")).split(/\s+/).sort();
  assert.deepEqual(tokens, (downloads ? ["allow-downloads", "allow-forms", "allow-scripts"] : ["allow-forms", "allow-scripts"]).sort());
  const environment = await frame.locator("body").evaluate(() => {
    let cookiesBlocked = false;
    try { void document.cookie; } catch { cookiesBlocked = true; }
    return {origin: window.origin, cookiesBlocked};
  });
  assert.deepEqual(environment, {origin: "null", cookiesBlocked: true});
  // Chromium can report the public wrapper's frame-src before the inner form-action.
  await page.evaluate(() => {
    window.fixtureViolations = [];
    window.addEventListener("message", event => { if (event.data?.fixtureViolation) window.fixtureViolations.push(event.data.fixtureViolation); });
  });
  await Promise.all(page.frames().map(context => context.evaluate(() => {
    window.addEventListener("securitypolicyviolation", event => {
      top.postMessage({fixtureViolation: {rule: event.effectiveDirective, target: event.blockedURI}}, "*");
    });
  })));
  const blocked = rules => page.waitForFunction(({rules, receiver}) =>
    window.fixtureViolations.some(event => rules.includes(event.rule) && new URL(event.target).origin === receiver), {rules, receiver});
  // The browser's native network APIs must remain blocked even for apps using the project fetch bridge.
  await frame.locator("body").evaluate((_, url) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url + "/network");
    xhr.send();
  }, receiver);
  await blocked(["connect-src"]);
  const outerURL = page.url();
  await button(frame, "测试外部提交").click();
  await blocked(["form-action", "frame-src"]);
  assert.equal(page.url(), outerURL);
  assert.ok(page.frames().every(child => !child.url().startsWith(receiver)));
  assert.deepEqual(received, [], "the reachable second origin must receive zero form or network requests");
}

test("native CRM form submission in the studio and published renderer", async t => {
  const received = [];
  const receiver = await listen(t, (req, res) => { received.push(req.url); res.writeHead(200).end(); });
  assert.equal((await fetch(receiver + "/control")).status, 200);
  assert.deepEqual(received.splice(0), ["/control"]);
  const {origin, saves, published} = await fixtureSite(t, receiver);
  const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || undefined});
  t.after(() => browser.close());
  async function newPage(t) {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    t.after(() => page.close());
    return page;
  }

  for (const mode of ["static", "backend"]) await t.test(mode + " CRM persists separate draft and published records", async t => {
    const page = await newPage(t);
    const id = "crm-" + mode;
    const frame = page.frameLocator("iframe");
    await page.goto(origin + "/workspace/" + id);
    await summary(frame, 0, 0);
    await save(frame, "演示草稿客户", 3200);
    await summary(frame, 1, 3200);
    await page.reload();
    await summary(frame, 1, 3200);
    await frame.getByText("演示草稿客户", {exact: true}).waitFor();
    await checkIsolation(page, receiver, received, true);

    await openTool(page, "发布");
    await button(page, "只试跑").click();
    await page.getByRole("heading", {name: "当前版本已试跑"}).waitFor();
    if (mode === "static") {
      // The interactive static trial result uses the draft storage bridge.
      await summary(frame, 1, 3200);
      await save(frame, "试跑结果演示客户", 700);
      await summary(frame, 2, 3900);
    } else {
      assert.deepEqual(saves.map(item => item.family), ["projects"], "the startup check must not submit CRM records");
    }
    await button(page, "试跑并发布").click();
    const link = await page.getByRole("link", {name: "打开作品"}).getAttribute("href");
    await page.goto(new URL(link, origin).href);
    await summary(frame, 0, 0);
    await save(frame, "演示公开客户", 5600);
    await page.reload();
    await frame.getByText("演示公开客户", {exact: true}).waitFor();
    await summary(frame, 1, 5600);
    await checkIsolation(page, receiver, received, true);
    if (mode === "backend") assert.deepEqual(saves, [
      {family: "projects", customer: {name: "演示草稿客户", amount: 3200}},
      {family: "apps", customer: {name: "演示公开客户", amount: 5600}},
    ]);
  });

  for (const surface of ["compare", "trial"]) await t.test(surface + " frame dispatches submit without download or navigation permissions", async t => {
    const page = await newPage(t);
    await page.goto(origin + "/" + surface + "/crm-static");
    if (surface === "trial") await page.locator("#trial-result").getByText("passed", {exact: true}).waitFor();
    const frame = page.frameLocator("iframe");
    await summary(frame, 0, 0);
    assert.equal(await frame.locator("html").getAttribute("data-saw-application-submit"), null);
    await save(frame, "临时演示客户", 1700);
    await summary(frame, 1, 1700);
    await checkIsolation(page, receiver, received, false);
  });

  await t.test("an otherwise visible app cannot pass trial or publish when native submit is blocked", async t => {
    const page = await newPage(t);
    await page.goto(origin + "/workspace/crm-blocked?blockForms");
    await summary(page.frameLocator("iframe"), 0, 0);
    await openTool(page, "发布");
    await button(page, "试跑并发布").click();
    await page.getByRole("status").getByText(/浏览器阻止了表单提交/).waitFor();
    assert.equal(published.has("crm-blocked"), false);
  });

  await t.test("a failed repeat trial invalidates the previous pass for the same version", async t => {
    const page = await newPage(t);
    await page.goto(origin + "/workspace/crm-backend");
    await openTool(page, "发布");
    await button(page, "只试跑").click();
    await page.getByRole("heading", {name: "当前版本已试跑"}).waitFor();
    const backend = "**/api/projects/crm-backend/backend?**";
    await page.route(backend, route => route.fulfill({status: 503, json: {error: "测试后端暂时不可用"}}));
    await button(page, "只试跑").click();
    const failed = page.getByRole("status").filter({hasText: "试跑未通过"});
    await failed.waitFor();
    assert.equal(await page.getByRole("heading", {name: "当前版本已试跑"}).count(), 0);
    const attempts = [];
    page.on("request", request => {
      if (request.url().includes("/versions") && request.method() === "POST") attempts.push(request.postDataJSON().action);
    });
    await Promise.all([
      page.waitForResponse(backend),
      page.getByRole("button", {name: /试跑并(重新)?发布/}).click(),
    ]);
    await failed.waitFor();
    assert.deepEqual(attempts, []);
  });
  assert.deepEqual(received, []);
});
