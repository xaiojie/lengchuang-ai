import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { publishedDocument } from "../../../components/studio/preview.ts";
import { runBrowserCheck } from "../../../services/browser-runtime/driver.mjs";
import { crmBrowserTurn, crmPrompt } from "./fixture.mjs";
import handle from "./server.mjs";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("the fixture only responds to the current CRM request from the matching test account", () => {
  const request = { role: "user", content: crmPrompt };
  const id = randomUUID();
  assert.equal(crmBrowserTurn({ messages: [request] }, "b", id), null);
  assert.equal(crmBrowserTurn({ messages: [request, { role: "user", content: "再给我做一本留言簿" }] }, "a", id), null);
});

test("an unavailable mobile run ends the fixture without synthesizing a repair", () => {
  const messages = [{ role: "user", content: crmPrompt }], id = randomUUID();
  for (const output of ["完成", "完成", "完成", "完成", "源码结构与语法检查通过", "隔离接口验收通过", "手机浏览器 · 本次检查服务未能运行。"]) {
    const call = crmBrowserTurn({ messages }, "a", id);
    assert.equal(call.type, "tool_use");
    messages.push({ role: "assistant", content: [call] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: call.id, content: [{ type: "text", text: output }] }] });
  }
  const next = crmBrowserTurn({ messages }, "a", id);
  assert.equal(next.type, "text");
  assert.match(next.text, /停在第 7 次工具调用/);
});

// The DSH process, provider preload, project files, browser and CRM handler are real.
// The local gateway supplies disposable memory in place of the private site's SQL/VM services.
test("the staging model repairs only the observed CRM mobile failure and delivers both real Chromium receipts through official DSH", { timeout: 180_000 }, async t => {
  const id = randomUUID(), turn = randomUUID(), token = randomBytes(32).toString("hex"), keyId = randomUUID();
  const derived = createHmac("sha256", token).update("lingchuang-inference/v1").digest("hex");
  const scratch = await mkdtemp(join(tmpdir(), "lc-crm-browser-"));
  await mkdir(join(scratch, "home"));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    await rm(scratch, { recursive: true, force: true });
  });
  const rawFetch = globalThis.fetch.bind(globalThis);
  const env = { DATABASE_URL: "mysql://fixture@127.0.0.1:1/crm_test", LC_SITE_ORIGIN: "http://127.0.0.1:18754", LC_STAGE_BROWSER_CRM: "1" };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  globalThis.fetch = (input, options) => {
    if (new URL(input instanceof Request ? input.url : input).hostname !== "127.0.0.1") throw Error("Nonlocal test request refused");
    return rawFetch(input, options);
  };
  t.after(() => {
    globalThis.fetch = rawFetch;
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  await import("../provider.mjs");
  const stageFetch = globalThis.fetch;
  const frameModule = await readFile(new URL("../../../public/lc-app-frame-v1.js", import.meta.url), "utf8");
  const trustedSource = await readFile(new URL("./server.mjs", import.meta.url), "utf8");
  const receipts = [], errors = [];
  let calls = 0;
  const gateway = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      if (req.url === "/api/inference/" + id + "/v1/messages") {
        assert.equal(req.headers["x-api-key"], derived);
        assert.equal(body.lingchuang_turn, turn);
        const answer = await stageFetch("https://api.deepseek.com/anthropic/v1/messages", { method: "POST",
          headers: { authorization: "Bearer fixture-a-" + keyId }, body: JSON.stringify(body) });
        assert.equal(answer.status, 200);
        calls++;
        res.writeHead(200, { "Content-Type": "text/event-stream" }).end(await answer.text());
        return;
      }
      assert.equal(req.url, "/api/inference/" + id + "/check");
      assert.equal(req.headers.authorization, "Bearer " + derived);
      assert.equal(req.headers["x-lingchuang-turn"], turn);
      assert.equal(body.bundle.files["server.mjs"], trustedSource);
      let state = {};
      async function backend(request) {
        const reply = handle(request, structuredClone(state));
        if (reply.state) state = reply.state;
        return { status: reply.status, body: reply.body };
      }
      let result;
      if (body.mode === "browser") {
        result = await runBrowserCheck({ document: publishedDocument("browser-check", body.bundle.files["index.html"], "candidate"),
          backend: true, viewport: body.viewport, steps: body.steps }, backend, { frameModule, channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
        receipts.push(result);
      } else {
        assert.equal(body.cases.length, 2);
        for (const step of body.cases) {
          const reply = await backend(step);
          assert.equal(reply.status, step.expectStatus);
          if (step.expect) assert.equal(step.expect.at.reduce((value, key) => value[key], reply.body), step.expect.equals);
        }
        result = { ok: true, code: "ok", passed: 2, total: 2 };
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      errors.push(error.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const gatewayPort = await listen(gateway);
  t.after(() => new Promise(done => { gateway.close(done); gateway.closeAllConnections(); }));
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise(done => reservation.close(done));
  const origin = "http://127.0.0.1:" + port;
  const endpoint = "http://127.0.0.1:" + gatewayPort;
  child = spawn(process.execPath, [fileURLToPath(new URL("../../../services/harness/start.mjs", import.meta.url))], {
    env: { LANG: "en_US.UTF-8", PATH: process.env.PATH, HOME: join(scratch, "home"), NARB_DISABLE_NATIVE_CACHE: "1",
      LC_AGENT_ENGINE: "dsh", DSH_TELEMETRY_MODE: "DISABLED", DSH_HOME: join(scratch, "state"), LC_WORKSPACE: join(scratch, "workspace"),
      LC_PROJECT_ID: id, LC_PROJECT_TOKEN: token, LC_PORT: String(port), LC_PUBLIC_ORIGIN: origin,
      LC_PLATFORM_ORIGIN: endpoint, DEEPSEEK_BASE_URL: endpoint },
    stdio: "ignore",
  });
  async function control(action, data = {}) {
    const response = await rawFetch(origin + "/__lingchuang/" + action, { method: "POST",
      headers: { authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: id, ...data }) });
    assert.equal(response.status, 200);
    return response.json();
  }
  let started = false;
  for (let i = 0; i < 150 && !started; i++) {
    assert.equal(child.exitCode, null, "official Harness exited during startup");
    try { await control("preview"); started = true; } catch { await sleep(100); }
  }
  assert.ok(started, "official Harness startup");
  await control("managed-handoff", { messageId: turn, provider: "deepseek", model: "deepseek-flash", prompt: crmPrompt,
    base: null, goal: { revision: 0, objective: crmPrompt, criteria: [] } });
  const deadline = Date.now() + 140_000;
  let outcome;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, []);
    outcome = await control("receipt", { messageId: turn });
    if (["ready", "failed", "cancelled"].includes(outcome.state)) break;
    await sleep(200);
  }
  assert.equal(outcome?.state, "ready");
  assert.deepEqual(receipts.map(({ viewport, code, reason, passed }) => [viewport, code, reason, passed]), [
    ["mobile", "browser", "overflow", 17], ["mobile", "ok", undefined, 18], ["desktop", "ok", undefined, 18],
  ], outcome.text);
  assert.deepEqual(outcome.activity.checks.map(check => check.current), [false, false, false, true, true, true, true]);
  assert.equal(calls, 15);
});
