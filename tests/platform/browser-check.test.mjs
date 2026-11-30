import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { publishedDocument } from "../../components/studio/preview.ts";
import { browserCheckRoute } from "../fixtures/browser-check-route.mjs";

const happy = { ok: true, code: "ok", passed: 1, total: 1, viewport: "desktop" };
const scenario = { mode: "browser", html: "<main>测试</main>", viewport: "desktop", steps: [{ action: "layout" }] };

async function fixture(t) {
  const dir = await mkdtemp("/tmp/lc-browser-");
  const socket = join(dir, "private.sock");
  const gateway = await browserCheckRoute(socket, scenario);
  const calls = [];
  let serve = (req, res) => res.end(JSON.stringify(happy));
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const call = { method: req.method, url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) };
    calls.push(call);
    await serve(call, res);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(socket, resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
    gateway.close();
  });
  return { ...gateway, calls, dir, serve: fn => { serve = fn; } };
}

function bundle(runtime) {
  return { format: "lengchuang.web.v1", runtime, files: {
    "index.html": "<form>客户</form>", "lengchuang.json": JSON.stringify({ format: "lengchuang.web.v1", runtime }),
    ...(runtime === "node" ? { "server.mjs": "export default () => ({status:200,body:true})" } :
      { "server.py": "def handle(request, state):\n    return {'status':200,'body':True}" }),
  } };
}

test("only an active turn can send the actual static or full-stack published document over its private socket", async t => {
  const f = await fixture(t), actor = f.job(), sibling = f.job({ project: actor.project, thread: randomUUID() }), other = f.job();
  for (const [identity, options, status] of [
    [actor, { token: sibling.token }, 403], [sibling, { token: actor.token }, 403],
    [other, { token: actor.token }, 403], [actor, { turn: other.turn }, 409],
    [actor, { turn: sibling.turn }, 409], [f.job({ status: "queued" }), {}, 409],
    [f.job({ created: "2026-10-01" }), {}, 409],
  ]) {
    const req = f.request(identity, "{", options);
    assert.equal((await f.route(identity, req)).status, status);
    assert.equal(req.bodyUsed, false, "failed authentication must leave input unread");
  }
  assert.equal(f.calls.length, 0);
  for (const source of [null, bundle("node"), bundle("python")]) {
    const { html, ...common } = scenario;
    const result = await f.send(actor, { ...common, ...(source ? { bundle: source } : { html }) });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), happy);
    const call = f.calls.at(-1);
    assert.deepEqual([call.method, call.url], ["POST", "/check"]);
    assert.deepEqual(call.body, { document: publishedDocument("browser-check", source?.files["index.html"] ?? html, source ? "candidate" : undefined),
      bundle: source, viewport: common.viewport, steps: common.steps });
    for (const header of ["authorization","cookie","x-lingchuang-turn","x-private-test"]) assert.equal(call.headers[header], undefined);
    for (const privateValue of [actor.turn, actor.thread, actor.token, "draft-private", "public-business"])
      assert.ok(!JSON.stringify(call.body).includes(privateValue));
  }
  assert.equal(f.calls.length, 3);
  assert.ok(f.accessed.every(sql => /^\s*SELECT\b/i.test(sql) && !/app_states|app_requests|versions|publications/i.test(sql)));
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM app_states").get().n, 2);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM app_requests").get().n, 1);
});

test("browser input accepts only bounded action-specific fields, a current source and at least one assertion", async t => {
  const f = await fixture(t), actor = f.job();
  const steps = [
    { action: "click", target: "添加" }, { action: "fill", target: "名称", value: "" },
    { action: "select", target: "月份", value: "2026-11" }, { action: "expectText", target: "保存成功" },
    { action: "expectValue", target: "x".repeat(120), value: "y".repeat(240) },
    { action: "reload" }, { action: "layout" },
  ];
  const valid = { ...scenario, viewport: "mobile", steps };
  const passing = { ...happy, viewport: "mobile", passed: steps.length, total: steps.length };
  f.serve((_call, res) => res.end(JSON.stringify(passing)));
  assert.deepEqual(await (await f.send(actor, valid)).json(), passing);
  assert.deepEqual(f.calls[0].body.steps, steps);
  for (const bad of [
    { viewport: "both" }, { steps: [] }, { steps: Array(21).fill(steps.at(-1)) },
    { steps: [null] }, { steps: [{ action: "click", target: "保存" }] },
    ...[
      { action: "go", target: "入口" }, { action: "click", target: " " }, { action: "click", target: "x".repeat(121) },
      { action: "click", target: "保存", value: "" }, { action: "fill", target: "名称" },
      { action: "select", target: 3, value: "abc" }, { action: "select", target: "月份", value: "1".repeat(241) },
      { action: "expectText", target: "\u0001保存" }, { action: "fill", target: "名称", value: "私\u0080名" },
      { action: "fill", target: "名称", value: "\ud800" }, { action: "expectValue", value: "" },
      { action: "reload", url: "https://example.invalid" }, { action: "layout", target: "main" },
      { action: "click", target: "保存", evaluate: "unused" },
    ].map(step => ({ steps: [step, { action: "layout" }] })),
    { url: "https://example.invalid" }, { credentials: "example" }, { state: {} }, { document: "<main/>" },
    { html: null }, { html: "   " }, { html: "\ud800" }, { html: undefined }, { bundle: bundle("node") },
    { html: undefined, bundle: {} }, { html: undefined, bundle: { ...bundle("python"), runtime: "wrong" } },
  ]) assert.equal((await f.send(actor, { ...scenario, ...bad })).status, 400, JSON.stringify(bad).slice(0, 100));
  assert.equal((await f.send(actor, { ...scenario, html: "测".repeat(175_000) })).status, 413);
  assert.equal(f.calls.length, 1);
});

test("a missing socket, malformed receipt, timeout or lost reply cannot report success or replay a check", async t => {
  const f = await fixture(t);
  const socket = process.env.LC_BROWSER_EXECUTOR_SOCKET;
  for (const address of [null, "https://example.invalid/check", join(f.dir, "missing.sock")]) {
    if (address === null) delete process.env.LC_BROWSER_EXECUTOR_SOCKET; else process.env.LC_BROWSER_EXECUTOR_SOCKET = address;
    assert.equal((await f.send(f.job())).status, 503);
  }
  assert.equal(f.calls.length, 0);
  process.env.LC_BROWSER_EXECUTOR_SOCKET = socket;
  async function checked(handler, expectedStatus, expectedBody) {
    const count = f.calls.length;
    f.serve(handler);
    const response = await f.send(f.job());
    assert.equal(response.status, expectedStatus);
    const body = await response.json();
    assert.ok(!JSON.stringify(body).includes("private-fixture"));
    if (expectedBody) assert.deepEqual(body, expectedBody);
    else assert.ok(body.error && body.ok !== true);
    assert.equal(f.calls.length, count + 1, "the web gateway must submit each request only once");
  }
  const json = value => (_call, res) => res.end(JSON.stringify(value));
  const failed = { ...happy, ok: false, code: "browser", passed: 0, reason: "overflow" };
  await checked(json({ ...happy, logs: "private-fixture" }), 200, happy);
  await checked(json(failed), 200, failed);
  const unknown = { ...failed, code: "unavailable", reason: "runtime" };
  await checked(json(unknown), 503, unknown);
  const timeout = { ...unknown, reason: "timeout" };
  await checked(json(timeout), 504, timeout);
  for (const malformed of [
    null, { ...happy, viewport: "mobile" }, { ...happy, total: 2 }, { ...happy, passed: 0 },
    { ...happy, reason: "missing" }, { ...happy, ok: 1 }, { ...happy, code: "browser" },
    { ...failed, passed: 1 }, { ...failed, passed: -1 }, { ...failed, passed: 0.5 },
    { ...failed, reason: "private-fixture" }, { ...failed, code: "other" },
  ]) await checked(json(malformed), 503);
  await checked((_call, res) => res.end("{"), 503);
  await checked((_call, res) => res.end(" ".repeat(3000)), 503);
  await checked((_call, res) => { res.write(" ".repeat(3000)); res.end(); }, 503);
  await checked((_call, res) => { res.writeHead(200, { "Content-Length": 400 }); res.write('{"ok":'); res.destroy(); }, 503);
  for (const [upstream, expected] of [[302,503], [400,503], [429,429], [503,503], [504,504], [408,504]]) {
    await checked((_call, res) => {
      res.writeHead(upstream, { Location: "https://example.invalid" }); res.end("private-fixture");
    }, expected);
  }
});

test("revocation or client disconnect aborts in-flight Unix requests and discards a late success", { timeout: 6000 }, async t => {
  const f = await fixture(t);
  const actor = f.job();
  for (const outcome of ["disconnect", "cancelled", "late"]) {
    const admitted = Promise.withResolvers(), closed = Promise.withResolvers();
    f.serve((_call, res) => {
      res.once("close", closed.resolve);
      admitted.resolve(res);
    });
    const signal = new AbortController();
    const pending = f.send(actor, scenario, { signal: signal.signal });
    const res = await admitted.promise;
    if (outcome === "disconnect") signal.abort();
    else f.db.prepare("UPDATE jobs SET status='cancelling' WHERE id=?").run(actor.id);
    if (outcome === "late") res.end(JSON.stringify(happy));
    const [response] = await Promise.all([pending, closed.promise]);
    assert.equal(response.status, 409);
    assert.notEqual((await response.json()).ok, true);
    f.db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(actor.id);
  }
  assert.equal(f.calls.length, 3);
  const cancelled = AbortSignal.abort();
  const req = f.request(actor, "{", { signal: cancelled });
  assert.equal((await f.route(actor, req)).status, 409);
  assert.equal(req.bodyUsed, false);
  assert.equal(f.calls.length, 3);
});

test("a job lost during upload is never submitted, and a database outage while verifying a receipt leaves its result unknown", { timeout: 4000 }, async t => {
  const f = await fixture(t), actor = f.job(), reading = Promise.withResolvers();
  let upload;
  const stream = new ReadableStream({
    start(controller) { upload = controller; },
    pull() { reading.resolve(); },
  }, { highWaterMark: 0 });
  const base = f.request(actor);
  const req = new Request(base.url, { method: "POST", headers: base.headers, body: stream, duplex: "half" });
  const stale = f.route(actor, req);
  await reading.promise;
  f.db.prepare("UPDATE jobs SET status='cancelled' WHERE id=?").run(actor.id);
  upload.enqueue(Buffer.from(JSON.stringify(scenario)));
  upload.close();
  assert.equal((await stale).status, 409);
  assert.equal(f.calls.length, 0);

  const next = f.job();
  f.serve((_call, res) => {
    f.db.exec("ALTER TABLE jobs RENAME TO disabled_jobs");
    res.end(JSON.stringify(happy));
  });
  const interrupted = await f.send(next);
  assert.equal(interrupted.status, 503);
  assert.notEqual((await interrupted.json()).ok, true);
  assert.equal(f.calls.length, 1);
});

test("the 130-second deadline closes even a connected browser that never returns a receipt", { timeout: 4000 }, async t => {
  const f = await fixture(t), admitted = Promise.withResolvers(), closed = Promise.withResolvers();
  f.serve((_call, res) => { res.once("close", closed.resolve); admitted.resolve(); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = f.send(f.job());
  await admitted.promise;
  t.mock.timers.tick(130_000);
  assert.equal((await pending).status, 504);
  await closed.promise;
  assert.equal(f.calls.length, 1);
});

test("separate accounts can check concurrently, sibling projects share admission and the API still executes during browser checks", { timeout: 4000 }, async t => {
  const f = await fixture(t), account = randomUUID(), first = f.job({ account }), sibling = f.job({ account });
  const second = f.job(), third = f.job();
  const admitted = [Promise.withResolvers(), Promise.withResolvers()];
  f.serve((_call, res) => admitted[f.calls.length - 1].resolve(res));
  const a = f.send(first);
  const heldA = await admitted[0].promise;
  assert.equal((await f.send(sibling)).status, 429);
  const b = f.send(second);
  const heldB = await admitted[1].promise;
  assert.equal((await f.send(third)).status, 429);
  assert.equal(f.calls.length, 2);

  const previous = process.env.LC_APP_EXECUTOR_SOCKET;
  const appSocket = join(f.dir, "app.sock");
  const apiCalls = [];
  const backend = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    apiCalls.push([req.url, body.state, body.request.method]);
    res.end(JSON.stringify(body.request.method === "POST" ? { status: 201, body: true, state: { count: 1 } } :
      { status: 200, body: { count: body.state.count } }));
  });
  await new Promise((resolve, reject) => backend.once("error", reject).listen(appSocket, resolve));
  process.env.LC_APP_EXECUTOR_SOCKET = appSocket;
  t.after(async () => {
    if (previous === undefined) delete process.env.LC_APP_EXECUTOR_SOCKET; else process.env.LC_APP_EXECUTOR_SOCKET = previous;
    await new Promise(resolve => backend.close(resolve));
  });
  const legacy = await f.send(first, { bundle: bundle("node"), cases: [
    { method: "POST", path: "/api/items", expectStatus: 201 },
    { method: "GET", path: "/api/items", expectStatus: 200, expect: { at: ["count"], equals: 1 } },
  ] });
  assert.deepEqual(await legacy.json(), { ok: true, code: "ok", passed: 2, total: 2 });
  assert.deepEqual(apiCalls, [["/execute", {}, "POST"], ["/execute", { count: 1 }, "GET"]]);
  for (const response of [heldA, heldB]) response.end(JSON.stringify(happy));
  assert.deepEqual(await Promise.all([a, b].map(async p => (await p).status)), [200, 200]);
  f.serve((_call, res) => res.end(JSON.stringify(happy)));
  assert.equal((await f.send(third)).status, 200);
});

test("browser admission bounds attempts per account and globally for each minute", async t => {
  const f = await fixture(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (let n = 0; n < 4; n++) {
    const actor = f.job();
    for (let i = 0; i < 12; i++) assert.equal((await f.send(actor)).status, 200);
    assert.equal((await f.send(actor)).status, 429);
  }
  const fresh = f.job();
  assert.equal((await f.send(fresh)).status, 429);
  assert.equal(f.calls.length, 48);
  t.mock.timers.tick(60_000);
  assert.equal((await f.send(fresh)).status, 200);
  assert.equal(f.calls.length, 49);
});

test("private diagnostics need an active turn and explicit header; the old wire envelope stays valid", async t => {
  const f = await fixture(t), actor = f.job();
  const failure = { ...happy, ok: false, code: "browser", passed: 0, reason: "overflow" };
  const diagnostic = "画布边界".repeat(150);
  f.serve((_call, res) => res.end(JSON.stringify({ ...failure, diagnostic })));
  assert.deepEqual(await (await f.send(actor)).json(), failure);
  const req = f.request(actor);
  req.headers.set("x-lingchuang-diagnostics", "1");
  assert.deepEqual(await (await f.route(actor, req)).json(), { ...failure, diagnostic });
  assert.deepEqual(f.calls[0].body, f.calls[1].body);
  assert.equal(f.calls[0].headers["x-lc-diagnostics"], undefined);
  assert.equal(f.calls[1].headers["x-lc-diagnostics"], "1");
  const long = "表单验证".repeat(400);
  const requestPrivate = () => {
    const request = f.request(actor);
    request.headers.set("x-lingchuang-diagnostics", "1");
    return f.route(actor, request);
  };
  for (const text of [long, long + "多"]) {
    f.serve((_call, res) => {
      // Split the payload as well as testing optional JSON unicode escaping.
      const raw = JSON.stringify({ ...failure, diagnostic: text }).replace(/[\u3000-\uffff]/g, ch =>
        "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
      res.write(raw.slice(0, 3000)); res.end(raw.slice(3000));
    });
    const response = await requestPrivate();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), text === long ? { ...failure, diagnostic: long } : failure);
  }
  f.serve((_call, res) => { res.write(" ".repeat(13 * 1024)); res.end(JSON.stringify(failure)); });
  assert.equal((await requestPrivate()).status, 503);
  const unauthorized = f.request(actor, scenario, { token: "invalid" });
  unauthorized.headers.set("x-lingchuang-diagnostics", "1");
  assert.equal((await f.route(actor, unauthorized)).status, 403);
  assert.equal(f.calls.length, 5);
});

test("private API diagnostics report the actual response and failed JSON field; legacy receipts stay exact", async t => {
  const f = await fixture(t), actor = f.job(), socket = join(f.dir, "app.sock");
  const previous = process.env.LC_APP_EXECUTOR_SOCKET;
  const server = createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify({ status: 200, body: { items: [{ count: 7 }], note: "example".repeat(100) } }));
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(socket, resolve));
  process.env.LC_APP_EXECUTOR_SOCKET = socket;
  t.after(async () => {
    if (previous === undefined) delete process.env.LC_APP_EXECUTOR_SOCKET; else process.env.LC_APP_EXECUTOR_SOCKET = previous;
    await new Promise(resolve => server.close(resolve));
  });
  for (const [expectStatus, at, code, expected] of [
    [201, [], "status", /预期状态 201，实际返回 200/],
    [200, ["items", 0, "count"], "assertion", /预期 8，实际 7/],
    [200, ["missing"], "assertion", /实际 <字段缺失>/],
  ]) {
    const input = { mode: "api", bundle: bundle("node"), cases: [
      { method: "GET", path: "/api/count", expectStatus, expect: { at, equals: 8 } },
    ] };
    const legacy = { ok: false, code, passed: 0, total: 1, ...(code === "status" && { actualStatus: 200 }) };
    assert.deepEqual(await (await f.send(actor, input)).json(), legacy);
    const req = f.request(actor, input);
    req.headers.set("x-lingchuang-diagnostics", "1");
    const { diagnostic, ...receipt } = await (await f.route(actor, req)).json();
    assert.deepEqual(receipt, legacy);
    assert.match(diagnostic, expected);
    assert.match(diagnostic, /响应体.*"count":7/);
    assert.ok(diagnostic.length <= 600);
  }
});
