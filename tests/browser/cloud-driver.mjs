import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { publishedDocument } from "../../components/studio/preview.ts";
import { runBrowserCheck } from "../../services/browser-runtime/driver.mjs";

const fixture = await readFile(new URL("../fixtures/native-form-crm.html", import.meta.url), "utf8");
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined;
const installedMacChrome = process.platform === "darwin" && existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const options = {
  channel: process.env.PLAYWRIGHT_CHANNEL || (!executablePath && installedMacChrome ? "chrome" : undefined),
  executablePath,
  frameModule: await readFile(new URL("../../public/lc-app-frame-v1.js", import.meta.url), "utf8"),
};
const text = target => ({ action: "expectText", target });
const click = target => ({ action: "click", target });
const fill = (target, value) => ({ action: "fill", target, value });
const value = (target, value) => ({ action: "expectValue", target, value });
const layout = { action: "layout" };

function work(html, steps, { backend = false, viewport = "desktop" } = {}) {
  return { document: publishedDocument("browser-check", html, backend ? "candidate" : undefined), backend, viewport, steps };
}

function result(job, passed, reason, code = "browser") {
  return { ok: !reason, code: reason ? code : "ok", passed, total: job.steps.length, viewport: job.viewport,
    ...(reason && { reason }) };
}

test("a content site can follow native fragment links and JS hash navigation", async () => {
  const html = '<style>section{display:none}section:target{display:block}</style>' +
    '<a href="#hall">展厅</a><section id="hall"><h2>纸本展览</h2>' +
    '<button onclick="location.hash=\'hours\'">参观时间</button></section><section id="hours">周六开放</section>';
  const steps = [click("展厅"), text("纸本展览"), layout, click("参观时间"), text("周六开放"), layout];
  const job = work(html, steps);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, steps.length));
});

function crm(backend) {
  return fixture.replace("__USE_BACKEND__", String(backend)).replace("__RECEIVER__", "http://127.0.0.1:1");
}

const crmSteps = [
  text("客户 0 位，预计成交额 0 元"), click("新增客户"), fill("客户名称", "验收客户"),
  fill("预计成交额", "2700"), value("预计成交额", "2700"), click("保存客户"), text("验收客户"),
  { action: "reload" }, text("验收客户"), text("客户 1 位，预计成交额 2700 元"), layout,
];

for (const backend of [false, true]) test((backend ? "backend" : "static") + " CRM submits and reads back after a real reload", async () => {
  const job = work(crm(backend), crmSteps, { backend });
  const calls = [], rows = [];
  async function callBackend(request) {
    calls.push(request);
    if (request.method === "POST") { rows.push(request.body); return { status: 201, body: { saved: true } }; }
    return { status: 200, body: rows };
  }
  assert.deepEqual(await runBrowserCheck(job, callBackend, options), result(job, 11));
  const get = { method: "GET", path: "/api/customers", body: null };
  assert.deepEqual(calls, backend ? [get, { method: "POST", path: "/api/customers", body: { name: "验收客户", amount: 2700 } }, get, get] : []);
});

test("removing allow-forms prevents the native CRM save from passing", async () => {
  const job = work(crm(false), crmSteps);
  job.document = job.document.replace(" allow-forms", "");
  const receipt = await runBrowserCheck(job, null, options);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.code, "browser");
  assert.ok(receipt.passed === 5 || receipt.passed === 6);
  assert.ok(["interaction", "assertion"].includes(receipt.reason));
});

test("a duplicated visible action stops at that step; a hidden copy of a real control is ignored", async () => {
  const job = work('<h1>设置</h1><button aria-label="下一步" hidden></button><button aria-label="下一步"></button>' +
    '<button>保存</button><a href="#save">保存</a>', [text("设置"), click("下一步"), click("保存")]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 2, "ambiguous"));
});

test("labels and step text are literal strings; missing controls are reported without using a CSS selector", async () => {
  const job = work('<h1>设置</h1><input id="private-field">', [text("设置"), fill("#private-field", "样例")]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 1, "missing"));
});

test("select uses the displayed option label and expectValue checks the underlying value", async () => {
  const job = work('<label>阶段<select><option value="new">新建</option><option value="won">已成交</option></select></label>' +
    '<div tabindex="0" onclick="this.textContent=\'已展开\'">详情</div>', [
    value("阶段", "new"), { action: "select", target: "阶段", value: "已成交" }, value("阶段", "won"), click("详情"), text("已展开"),
  ]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 5));
});

test("select refuses duplicate option labels", async () => {
  const job = work('<label>城市<select><option value="1">新城</option><option value="2">新城</option></select></label>', [
    value("城市", "1"), { action: "select", target: "城市", value: "新城" },
  ]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 1, "ambiguous"));
});

test("an assertion requires visible project text, and ignores the wrapper title", async () => {
  const job = work('<h1>就绪</h1><p hidden>已发布的网页</p>', [text("就绪"), text("已发布的网页")]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 1, "assertion"));
});

const responsive = '<style>body{margin:0}article{width:610px}</style><article>内容</article><button>测量</button><output></output>' +
  '<script>document.querySelector("button").onclick = event => {document.querySelector("output").textContent = ' +
  '[innerWidth,innerHeight,navigator.maxTouchPoints>0,matchMedia("(max-width: 500px)").matches,window.origin,event.pointerType,/Mobile/.test(navigator.userAgent)].join("|")}</script>';
for (const [viewport, metrics, reason] of [
  ["desktop", "1280|800|false|false|null|mouse|false", undefined], ["mobile", "390|844|true|true|null|touch|true", "overflow"],
]) test(viewport + " uses the requested frame dimensions and detects actual horizontal overflow", async () => {
  const job = work(responsive, [click("测量"), text(metrics), layout], { viewport });
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, reason ? 2 : 3, reason));
});

test("mobile layout accepts content that fits the available width", async () => {
  const job = work('<style>*{box-sizing:border-box}body{margin:0}section{padding:15px;width:100%}</style><section>手机</section>',
    [layout], { viewport: "mobile" });
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 1));
});

test("an uncaught project error prevents a visible assertion from passing", async () => {
  const job = work('<p>就绪</p><script>Promise.reject(new Error("disposable detail"))</script>', [text("就绪")]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 0, "runtime"));
});

test("a delayed backend failure remains infrastructure failure even if the page displays a fallback", async () => {
  const job = work('<p>就绪</p><script>fetch("/api/rows").catch(()=>{})</script>', [text("就绪")], { backend: true });
  let called = false;
  const broken = async () => { called = true; await sleep(200); throw new Error("disposable transport detail"); };
  assert.deepEqual(await runBrowserCheck(job, broken, options), result(job, 0, "runtime", "unavailable"));
  assert.equal(called, true);
});

test("a named button and a separate custom clickable element with the same caption are ambiguous", async () => {
  const job = work('<button>新增</button><div onclick="this.hidden=true">新增</div>', [click("新增"), layout]);
  assert.deepEqual(await runBrowserCheck(job, null, options), result(job, 0, "ambiguous"));
});

test("a slow valid backend reply gives the page time to render; an application status is delivered intact", async () => {
  const job = work('<output></output><script>fetch("/api/rows").then(async r=>{' +
    'document.querySelector("output").textContent = r.status+" "+(await r.json()).message})</script>', [text("409 已存在")], { backend: true });
  const conflict = async () => { await sleep(4200); return { status: 409, body: { message: "已存在" } }; };
  assert.deepEqual(await runBrowserCheck(job, conflict, options), result(job, 1));
});

test("a layout-only assertion measures initial content after the backend renders it", async () => {
  const job = work('<main>列表</main><script>fetch("/api/size").then(r=>r.json()).then(width=>{' +
    'document.querySelector("main").style.width=width+"px"})</script>', [layout], { backend: true, viewport: "mobile" });
  const size = async () => { await sleep(300); return { status: 200, body: 800 }; };
  assert.deepEqual(await runBrowserCheck(job, size, options), result(job, 0, "overflow"));
});

test("a native iframe request cannot call the backend gateway, and blob workers cannot run", async () => {
  let calls = 0;
  const job = work('<output></output><script>let blocked=0;function mark(){if(++blocked===2)document.querySelector("output").textContent="已限制"}' +
    'const xhr=new XMLHttpRequest();xhr.onerror=mark;xhr.open("POST","/api/apps/browser-check/backend?version=candidate");xhr.send("{}");' +
    'try{const blob=new Blob(["postMessage(1)"],{type:"text/javascript"});const worker=new Worker(URL.createObjectURL(blob));' +
    'worker.onerror=e=>{e.preventDefault();mark()}}catch{mark()}</script>', [text("已限制")], { backend: true });
  const gateway = async () => { calls++; return { status: 200, body: null }; };
  assert.deepEqual(await runBrowserCheck(job, gateway, options), result(job, 1));
  assert.equal(calls, 0);
});

test("an extra popup cannot become the target of later steps", async () => {
  const job = work('<button onclick="window.open()">打开页面</button>', [click("打开页面"), layout]);
  const receipt = await runBrowserCheck(job, null, options);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.reason, "navigation");
});

test("attempting to navigate away from the project cannot reach another loopback service", async t => {
  const received = [];
  const server = createServer((request, response) => { received.push(request.url); response.end("outside"); });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const destination = "http://127.0.0.1:" + server.address().port;
  const job = work('<a href="' + destination + '/outside">离开</a>', [click("离开"), layout]);
  const receipt = await runBrowserCheck(job, null, options);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.reason, "navigation");
  assert.deepEqual(received, []);
});

test("startup failure is distinguished from a failed project check", async () => {
  const job = work('<p>就绪</p>', [text("就绪")]);
  assert.deepEqual(await runBrowserCheck(job, null, { executablePath: "/missing-browser-for-lc-fixture" }),
    result(job, 0, "runtime", "unavailable"));
});

test("opt-in diagnostics name the overflowing element, runtime error or missing control on the actual page", async () => {
  const samples = [
    [work('<style>body{margin:0}.wide{width:700px}</style><section id="summary" class="wide">摘要</section>', [layout], { viewport: "mobile" }),
      "overflow", [/390px/, /700px/, /section#summary\.wide/]],
    [work('<p>就绪</p><script>throw Error("未定义的示例函数")</script>', [text("就绪")]),
      "runtime", [/未定义的示例函数/]],
    [work('<button>提交申请</button><label>主题<input></label>', [click("不存在的按钮"), layout]),
      "missing", [/click/, /不存在的按钮/, /提交申请/, /主题/]],
    [work('<label>库存<input value="37"></label>', [value("库存", "42")]),
      "assertion", [/库存/, /37/, /42/]],
  ];
  for (const [job, reason, expected] of samples) {
    const { diagnostic, ...receipt } = await runBrowserCheck(job, null, { ...options, diagnostics: true });
    assert.deepEqual(receipt, result(job, 0, reason));
    assert.ok(diagnostic.length <= 600);
    for (const match of expected) assert.match(diagnostic, match);
  }
});
