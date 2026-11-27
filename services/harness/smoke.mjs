// Exercise the published DSH server and Web API locally. Only the model response is scripted.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = await mkdtemp(join(tmpdir(), "lingchuang-harness-test-"));
const projectId = randomUUID();
const token = randomBytes(32).toString("hex");
const sessionId = "session-" + projectId;
const html = "<!doctype html><html lang=zh><title>验收项目</title><h1>本地验收页面</h1></html>";
const requests = [];
const firstText = "请生成一个本地验收页面";
const secondText = "请保留项目标题";
const editorText = "请从工作区继续编辑本页";
const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (req.method !== "POST" || req.url !== "/v1/messages") { res.writeHead(404).end(); return; }
  const contents = JSON.parse(Buffer.concat(chunks).toString());
  requests.push(contents);
  const write = requests.length === 1;
  const block = write
    ? { type: "tool_use", id: "call_project_write", name: "write", input: { file_path: "index.html", content: html } }
    : { type: "text", text: "本地模型验收已完成。" };
  const frames = [
    { type: "message_start", message: { role: "assistant", usage: { input_tokens: 10 } } },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: write ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } },
    { type: "message_stop" },
  ];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(frames.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
});
const listen = async (server) => {
  server.listen(0, "127.0.0.1"); await once(server, "listening"); return server.address().port;
};
const modelPort = await listen(model);
const reservation = createServer();
const port = await listen(reservation);
await new Promise((done) => reservation.close(done));
const origin = `http://127.0.0.1:${port}`;
const safeHome = join(root, "user");
await mkdir(safeHome);
let child;
let logs = "";
const api = (action, data, bearer = token) => fetch(origin + "/__lingchuang/" + action, {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer },
  body: JSON.stringify(data),
});
async function waitFor(label, probe, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const ready = await probe(); if (ready) return ready; } catch (error) { last = error; }
    await delay(150);
  }
  throw Error(`Timed out: ${label}; ${last?.message ?? ""}\n${logs.slice(-1800)}`);
}
async function boot(withLocalKey) {
  logs = "";
  child = spawn(process.execPath, [fileURLToPath(new URL("./start.mjs", import.meta.url))], {
    env: {
      PATH: process.env.PATH, LANG: "en_US.UTF-8", HOME: safeHome,
      ...(process.env.NODE_PATH && { NODE_PATH: process.env.NODE_PATH }), DSH_HOME: join(root, "state"),
      DSH_TELEMETRY_MODE: "DISABLED", LC_WORKSPACE: join(root, "workspace"), LC_PROJECT_ID: projectId,
      LC_PROJECT_TOKEN: token, LC_PUBLIC_ORIGIN: origin, LC_PORT: String(port),
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${modelPort}`,
      ...(withLocalKey && { DEEPSEEK_API_KEY: "lingchuang-local-test-only" }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const output of [child.stdout, child.stderr]) output.on("data", (chunk) => { logs = (logs + chunk).slice(-12000); });
  await waitFor("project routes", async () => (await (await api("preview", { projectId })).json()).html !== undefined);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, "exit");
  child.kill("SIGTERM");
  await stopped;
}
const first = { projectId, messageId: randomUUID(), prompt: firstText };
const second = { projectId, messageId: randomUUID(), prompt: secondText };
const receipt = { status: "accepted", sessionId };
const rpc = async (cookie, method, args) => {
  const response = await fetch(origin + "/api/" + method, {
    method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "client-request", rpcId: randomUUID(), method, payload: { args } }),
  });
  return { status: response.status, data: await response.json() };
};
async function openEditor() {
  const grant = await (await api("launch", { projectId })).json();
  const ticket = new URL(grant.url).hash.slice(1);
  const redeem = await api("redeem", { ticket }, "");
  assert.equal(redeem.status, 200);
  assert.equal((await redeem.json()).sessionId, sessionId);
  assert.equal((await api("redeem", { ticket }, "")).status, 401);
  return redeem.headers.get("set-cookie").split(";")[0];
}
try {
  await boot(false);
  assert.equal((await fetch(origin)).status, 401);
  assert.equal((await api("handoff", first, "wrong")).status, 401);
  assert.equal((await api("handoff", { ...first, projectId: randomUUID() })).status, 409);
  assert.equal((await api("handoff", first)).status, 503);
  assert.deepEqual(await (await api("preview", { projectId })).json(), { html: null });
  assert.equal((await api("launch", { projectId })).status, 503);
  assert.equal(requests.length, 0);
  console.log("Official Web profile booted without credentials. Anonymous UI denied, unconfigured project remained queued.");
  await stop();
  await boot(true);
  const responses = await Promise.all([api("handoff", first), api("handoff", first)]);
  for (const response of responses) assert.deepEqual(await response.json(), receipt, logs.slice(-1000));
  assert.equal((await api("handoff", { ...first, prompt: "changed" })).status, 409);
  await waitFor("official write tool produced index.html", async () => (await readFile(join(root, "workspace", "index.html"), "utf8")) === html);
  assert.deepEqual(await (await api("preview", { projectId })).json(), { html });
  let cookie = await openEditor();
  const index = await fetch(origin, { headers: { Cookie: cookie } });
  assert.equal(index.status, 200);
  assert.match(await index.text(), /__DSH_BOOT__/);
  const listed = await rpc(cookie, "session/list", { _request: {} });
  assert.ok(listed.data.result?.ok, JSON.stringify(listed.data));
  assert.equal(listed.data.result.value.items[0].sessionId, sessionId);
  assert.equal((await rpc(cookie, "terminal/create", {})).status, 403);
  const file = await rpc(cookie, "workspaceFiles/read", { workspaceFileScopeId: sessionId, path: "index.html", range: {} });
  assert.equal(file.data.result.value.text, html);
  const outside = await rpc(cookie, "workspaceFiles/read", { workspaceFileScopeId: sessionId, path: join(root, "state", "lingchuang.sqlite"), range: {} });
  assert.equal(outside.data.result.error.code, "remote-access/denied");
  assert.deepEqual(await (await api("handoff", second)).json(), receipt);
  await waitFor("provider received a second distinct site message", () => requests.some((call) => JSON.stringify(call.messages).includes(secondText)));
  if (process.env.LC_SMOKE_BROWSER) {
    const { chromium } = createRequire(import.meta.url)(process.env.LC_SMOKE_BROWSER);
    const browser = await chromium.launch({ headless: true, ...(process.env.LC_SMOKE_CHROME && { executablePath: process.env.LC_SMOKE_CHROME }) });
    try {
      const page = await browser.newPage();
      const grant = await (await api("launch", { projectId })).json();
      await page.goto(grant.url);
      await page.getByText(firstText, { exact: true }).first().waitFor({ timeout: 30000 });
      await page.getByText(secondText, { exact: true }).first().waitFor();
      const composer = page.locator('textarea:visible, [contenteditable="true"]:visible').last();
      await composer.fill(editorText);
      await composer.press("Enter");
      await waitFor("a message sent directly in the official Web editor", () => requests.some((call) => JSON.stringify(call.messages).includes(editorText)));
      console.log("Browser opened both saved messages and sent another from the official Web conversation.");
    } finally { await browser.close(); }
  }
  await stop();
  await boot(true);
  assert.deepEqual(await (await api("handoff", first)).json(), receipt);
  cookie = await openEditor();
  const page = await rpc(cookie, "session/events", { request: { address: { kind: "session", sessionId }, maxMessages: 64 } });
  assert.ok(page.data.result.ok, JSON.stringify(page.data));
  const events = page.data.result.value.records.map((record) => record.event);
  const messageIds = events.filter((event) => event.type === "user/message").map((event) => event.data.source.rpcId);
  assert.equal(messageIds.filter((id) => id === first.messageId).length, 1);
  assert.equal(messageIds.filter((id) => id === second.messageId).length, 1);
  console.log("Official Harness created a project session, executed its write tool, returned the real preview, and retained each message once after restart.");
} finally {
  await stop();
  await new Promise((done) => model.close(done));
  await rm(root, { recursive: true, force: true });
}
