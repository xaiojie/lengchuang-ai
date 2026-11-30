import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { guardTool } from "./access.mjs";
import { describeCheck, runAppCheck } from "./check-app.mjs";
import { isolatedUnits } from "./isolated-units.mjs";
import { sourceDigest } from "./source.mjs";

test("the private unit forwards checks to the configured site through its own gateway", async t => {
  const channels = await mkdtemp(join(tmpdir(), "lc-gate-"));
  const id = "unit-a";
  await mkdir(join(channels, id, "gate"), { recursive: true });
  const platform = createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host, forwarded: req.headers["x-forwarded-host"],
      protocol: req.headers["x-forwarded-proto"], turn: req.headers["x-lingchuang-turn"], path: req.url }));
  });
  platform.listen(0, "127.0.0.1");
  await once(platform, "listening");
  const oldOrigin = process.env.LC_SITE_ORIGIN;
  process.env.LC_SITE_ORIGIN = "https://studio.example.invalid";
  const parentToken = "fixture-unit-signature";
  const units = isolatedUnits(channels, "http://127.0.0.1:" + platform.address().port, () => parentToken);
  t.after(async () => {
    units.detach(id);
    if (platform.listening) await new Promise(resolve => platform.close(resolve));
    if (oldOrigin === undefined) delete process.env.LC_SITE_ORIGIN;
    else process.env.LC_SITE_ORIGIN = oldOrigin;
    await rm(channels, { recursive: true, force: true });
  });
  await units.attach(id);
  const path = "/api/inference/" + id + "/check";
  const credential = createHmac("sha256", parentToken).update("lingchuang-inference/v1").digest("hex");
  const postAs = (path, bearer) => new Promise((resolve, reject) => {
    const post = request({ socketPath: join(channels, id, "gate", "inference.sock"), path, method: "POST",
      headers: { host: "localhost", authorization: "Bearer " + bearer, "x-lingchuang-turn": "turn-a" } }, res => {
      let raw = "";
      res.setEncoding("utf8").on("data", part => { raw += part; });
      res.once("error", reject).once("end", () => resolve({ status: res.statusCode, raw }));
    });
    post.once("error", reject).end("{}");
  });
  const data = await postAs(path, credential);
  assert.equal(data.status, 200);
  assert.deepEqual(JSON.parse(data.raw), { host: "studio.example.invalid", forwarded: "studio.example.invalid",
    protocol: "https", turn: "turn-a", path });
  assert.deepEqual(await postAs(path, "invalid"), { status: 401, raw: "" });
  const messages = "/api/inference/" + id + "/v1/messages";
  const denied = await postAs(messages, "invalid");
  assert.equal(denied.status, 401);
  assert.equal(JSON.parse(denied.raw).inferenceCode, "platform_auth");
  await new Promise(resolve => platform.close(resolve));
  const disconnected = await postAs(messages, credential);
  assert.equal(disconnected.status, 502);
  assert.equal(JSON.parse(disconnected.raw).inferenceCode, "platform_unavailable");
});

test("the source check locates real syntax and entry errors without running project code", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-check-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const check = () => runAppCheck({ mode: "source" }, { workspace, signal: new AbortController().signal });
  assert.equal((await check()).code, "structure");
  await writeFile(join(workspace, "index.html"), "<!doctype html><h1>页面</h1>\n<script>\nconst list = ;\n</script>");
  const html = await check();
  assert.deepEqual(html, { status: "failed", code: "syntax", detail: "javascript", path: "index.html", line: 3 });
  const privateResult = await runAppCheck({ mode: "source" }, { workspace, signal: AbortSignal.timeout(5000), diagnostics: true });
  const { hint, ...common } = privateResult;
  assert.deepEqual(common, html);
  assert.match(hint, /const list = ;/);
  assert.ok(hint.length <= 240);
  await writeFile(join(workspace, "index.html"), '<script type="application/json">{"template":"const = "}</script><p>页面</p>');
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"node"}');
  const node = join(workspace, "server.mjs");
  await writeFile(node, "import 'node:fs'; import './missing.mjs'; export default function handle() {}");
  assert.equal((await check()).code, "structure");
  await writeFile(node, "export default function handle(){\n const broken = ;\n}");
  assert.deepEqual((({code,path,line}) => [code,path,line])(await check()), ["syntax", "server.mjs", 2]);
  const sentinel = join(workspace, "unexpected.txt");
  await writeFile(node, "import {writeFileSync} from 'node:fs'; writeFileSync(" + JSON.stringify(sentinel) + ",'must never run'); export default function handle() {}");
  assert.equal((await check()).status, "done");
  await assert.rejects(readFile(sentinel), { code: "ENOENT" });
  await rm(node);
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"python"}');
  await writeFile(join(workspace, "server.py"), "def handle(request, state):\n    value = )\n");
  const python = await check();
  assert.equal(python.code, "syntax");
  assert.equal(python.path, "server.py");
  assert.equal(python.line, 2);
  await writeFile(join(workspace, "server.py"), "def handle(request, state):\n    return {'status': 200, 'body': None}\n");
  assert.equal((await check()).status, "done");
});

test("an unavailable checker and invalid API assertions cannot be reported as a passing test", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-api-check-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await writeFile(join(workspace, "index.html"), "<p>计数</p>");
  await writeFile(join(workspace, "lengchuang.json"), '{"format":"lengchuang.web.v1","runtime":"node"}');
  await writeFile(join(workspace, "server.mjs"), "export default () => ({status:200,body:{count:1}})");
  let status = 503, calls = 0;
  const server = createServer((_request, response) => {
    calls++;
    response.writeHead(status, { "Content-Type": "application/json" }).end('{"ok":true,"passed":1,"total":2,"code":"ok","private":"ignored"}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(done => server.close(done)));
  const context = { workspace, signal: new AbortController().signal, endpoint: "http://127.0.0.1:" + server.address().port,
    token: "local-fixture", messageId: "local-fixture" };
  assert.equal((await runAppCheck({ mode: "api", cases: [] }, context)).code, "cases");
  assert.equal(calls, 0);
  const cases = [{ method: "GET", path: "/api/count", expectStatus: 200 }];
  for (status of [503, 429, 200]) {
    const result = await runAppCheck({ mode: "api", cases }, context);
    assert.deepEqual(result, { status: "failed", code: "unavailable", detail: "unavailable" });
  }
});

test("browser checks send the captured static or full-stack source to the bound gateway and return only its receipt", async t => {
  const workspace = await mkdtemp(join(tmpdir(), "lc-browser-check-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const html = "<label>客户<input></label><button>保存</button>";
  await writeFile(join(workspace, "index.html"), html);
  const steps = [
    { action: "fill", target: "客户", value: "虚构客户" }, { action: "click", target: "保存" },
    { action: "reload" }, { action: "expectText", target: "虚构客户" }, { action: "layout" },
  ];
  const valid = { ok: true, code: "ok", passed: 5, total: 5, viewport: "desktop" };
  let reply = valid, httpStatus = 200;
  const requests = [], digests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, token: req.headers.authorization, turn: req.headers["x-lingchuang-turn"],
      payload: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(httpStatus, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(done => server.close(done)));
  const context = { workspace, signal: AbortSignal.timeout(20_000), endpoint: "http://127.0.0.1:" + server.address().port + "/api/inference/unit-a/check",
    token: "fixture-token", messageId: "turn-b", onSnapshot: digest => digests.push(digest) };
  const input = { mode: "browser", viewport: "desktop", steps };
  const guard = args => guardTool(workspace, "session-a", { name: "check_app", agent: { id: "session-a" }, arguments: args });
  assert.equal(guard(input), undefined);
  for (const extra of [{ url: "https://elsewhere.invalid" }, { cases: [] }, { headers: {} }])
    assert.equal(typeof guard({ ...input, ...extra }), "string");
  for (const bad of [
    { ...input, viewport: "other" }, { ...input, steps: [] }, { ...input, steps: Array(21).fill({action:"layout"}) },
    { ...input, steps: [{action:"click",target:"保存"}] }, { ...input, steps: [{action:"reload",target:"/"}, {action:"layout"}] },
    { ...input, steps: [{action:"fill",target:"客户"}, {action:"layout"}] }, { ...input, steps: [{action:"script",value:"1"}, {action:"layout"}] },
  ]) assert.equal((await runAppCheck(bad, context)).status, "failed");
  assert.equal(requests.length, 0);
  assert.deepEqual(await runAppCheck(input, context), { status: "done", code: "ok", viewport: "desktop", passed: 5, total: 5 });
  assert.deepEqual(requests[0], { path: "/api/inference/unit-a/check", token: "Bearer fixture-token", turn: "turn-b", payload: { ...input, html } });
  assert.equal(digests.at(-1), sourceDigest(html, null));

  const manifest = '{"format":"lengchuang.web.v1","runtime":"python"}';
  const backend = "def handle(request, state):\n    return {'status': 200, 'body': []}\n";
  await writeFile(join(workspace, "lengchuang.json"), manifest);
  await writeFile(join(workspace, "server.py"), backend);
  const mobile = { ...input, viewport: "mobile" };
  reply = { ok: false, code: "browser", viewport: "mobile", passed: 4, total: 5, reason: "overflow" };
  assert.deepEqual(await runAppCheck(mobile, context), { status: "failed", code: "browser", detail: "browser",
    viewport: "mobile", passed: 4, total: 5, reason: "overflow" });
  const bundle = { format: "lengchuang.web.v1", runtime: "python", files: { "index.html": html, "lengchuang.json": manifest, "server.py": backend } };
  assert.deepEqual(requests[1].payload, { ...mobile, bundle });
  assert.equal(digests.at(-1), sourceDigest(html, bundle));
  const diagnostic = "表单验证".repeat(399) + "底部错误";
  reply = { ...reply, diagnostic };
  const privateResult = await runAppCheck(mobile, { ...context, diagnostics: true });
  assert.equal(privateResult.diagnostic, diagnostic);
  assert.ok(describeCheck("browser", privateResult).endsWith(diagnostic));
  for (const malformed of [
    null, { ...valid, viewport: "mobile" }, { ...valid, total: 4, passed: 4 }, { ...valid, passed: 4 },
    { ...valid, ok: false }, { ...valid, code: "browser" }, { ...valid, reason: "assertion" },
    { ...valid, ok: false, code: "browser", passed: 2, reason: "private response" }, { ...valid, passed: "5" },
    { ...valid, diagnostics: "x".repeat(8_000) },
  ]) {
    reply = malformed;
    assert.deepEqual(await runAppCheck(input, context), { status: "failed", code: "unavailable", detail: "unavailable", viewport: "desktop" });
  }
  reply = { ok: false, code: "unavailable", passed: 1, total: 5, viewport: "desktop", reason: "timeout" };
  for (httpStatus of [200, 503, 504]) {
    assert.deepEqual(await runAppCheck(input, context), { status: "failed", code: "unavailable", detail: "unavailable",
      passed: 1, total: 5, viewport: "desktop", reason: "timeout" });
  }
  reply = valid;
  for (httpStatus of [400, 401, 429, 503])
    assert.equal((await runAppCheck(input, context)).code, "unavailable");
});
