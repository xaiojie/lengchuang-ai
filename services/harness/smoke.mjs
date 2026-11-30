// Exercise the published DSH server and Web API with local model and private check-service fixtures.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { link, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BUNDLE_FORMAT, normalizeBundle } from "../../shared/web-bundle.mjs";
import { observeActivity } from "./activity.mjs";
import { proxyEditor, proxyEditorUpgrade } from "./editor-proxy.mjs";

const root = await mkdtemp(join(tmpdir(), "lingchuang-harness-test-"));
const projectId = randomUUID();
const token = randomBytes(32).toString("hex");
const sessionId = "session-" + projectId;
const html = "<!doctype html><html lang=zh><title>验收项目</title><h1>本地验收页面</h1></html>";
const requests = [];
const firstText = "请生成一个本地验收页面";
const secondText = "请保留项目标题";
const editorText = "请从工作区继续编辑本页";
const derived = createHmac("sha256", token).update("lingchuang-inference/v1").digest("hex");
let scenario;
const mockErrors = [];
function chatFrames(model, block) {
  const common = { id: "chatcmpl-local", object: "chat.completion.chunk", model, created: 1 };
  const part = (delta, finish_reason = null) => ({ ...common, choices: [{ index: 0, delta, finish_reason }] });
  const events = [part({ role: "assistant" })];
  if (block.type === "tool_use") {
    if (model === "kimi-k2.5") events.push(part({ reasoning_content: "fixture-tool-selection" }));
    const args = JSON.stringify(block.input);
    events.push(part({ tool_calls: [{ index: 0, type: "function", id: block.id,
      function: { name: block.name, arguments: args.slice(0, 13) } }] }));
    events.push(part({ tool_calls: [{ index: 0, function: { arguments: args.slice(13) } }] }));
    events.push(part({}, "tool_calls"));
  } else events.push(part({ content: block.text }), part({}, "stop"));
  events.push({ ...common, choices: [], usage: { prompt_tokens: 21, completion_tokens: 11 } });
  return events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
}
function responsesFrames(model, block) {
  const item = block.type === "tool_use" ?
    {type:"function_call", id:"fc_" + block.id, call_id:block.id, name:block.name, arguments:JSON.stringify(block.input), status:"completed"} :
    {type:"message", id:"msg_fixture", role:"assistant", status:"completed", content:[{type:"output_text",text:block.text,annotations:[]}]};
  const response = {id:"resp_fixture", model, status:"completed", output:[item],
    usage:{input_tokens:21,output_tokens:11,input_tokens_details:{cached_tokens:0}}};
  return [
    {type:"response.created", response:{...response, status:"in_progress", output:[]}},
    {type:"response.output_item.added", output_index:0, item:{...item, status:"in_progress", ...(block.type === "tool_use" ? {arguments:""} : {content:[]})}},
    {type:"response.output_item.done", output_index:0, item},
    {type:"response.completed", response},
  ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}
function messageFrames(block) {
  const frames = [
    { type: "message_start", message: { role: "assistant", usage: { input_tokens: 10 } } },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: block.type === "tool_use" ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } },
    { type: "message_stop" },
  ];
  return frames.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}
const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const contents = JSON.parse(Buffer.concat(chunks).toString());
  if (scenario) {
    const turn = scenario;
    if (req.url === `/api/inference/${projectId}/check`) {
      // The separate executor and browser suites exercise generated applications.
      // Here the fixture verifies the official SDK's request and receipt contract.
      try {
        assert.equal(req.method, "POST");
        assert.equal(req.headers.authorization, "Bearer " + derived);
        assert.equal(req.headers["x-lingchuang-turn"], turn.source);
        const attempt = turn.checks++;
        if (turn.browserChecks) {
          const check = turn.browserChecks[attempt];
          assert.ok(check, "unexpected browser check");
          assert.deepEqual(contents, check.request);
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
            ...check.reply, diagnostics: "private-browser-observation-not-for-model",
          }));
          return;
        }
        assert.deepEqual(contents.cases, turn.checkCases);
        assert.ok(attempt < 2);
        assert.equal(contents.bundle.files["server.mjs"], turn.sources[attempt]);
        const result = attempt === 0 ? { ok: false, passed: 1, total: 2, code: "assertion" } :
          { ok: true, passed: 2, total: 2, code: "ok" };
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ...result, raw: "private-check-response-not-for-model" }));
      } catch (error) { mockErrors.push(error.message); res.writeHead(400).end(); }
      return;
    }
    const messages = turn.provider === "deepseek";
    const responses = turn.provider === "openai";
    const path = `/api/inference/${turn.projectId ?? projectId}` + (messages ? "/v1/messages" : responses ? "/openai/v1/responses" : `/${turn.provider}/v1/chat/completions`);
    try {
      assert.equal(req.url, path, "unexpected provider protocol or endpoint");
      assert.ok((messages ? req.headers["x-api-key"] : req.headers.authorization?.slice(7)) === (turn.derived ?? derived), "missing project credential");
      assert.equal(contents.model, turn.model);
      assert.equal(messages ? contents.lingchuang_turn : req.headers["x-lingchuang-turn"], turn.source);
      assert.equal(contents.stream, true);
      const tools = [...(contents.tools ?? []), ...(contents.input ?? []).filter(item => item.type === "additional_tools").flatMap(item => item.tools)];
      assert.ok(tools.some(tool => (tool.function?.name ?? tool.name) === "write"));
      assert.ok(tools.some(tool => (tool.function?.name ?? tool.name) === "todo_write"));
      const appCheck = tools.find(tool => (tool.function?.name ?? tool.name) === "check_app");
      const checkSchema = messages ? appCheck?.input_schema : responses ? appCheck?.parameters : appCheck?.function?.parameters;
      assert.deepEqual(checkSchema?.properties.mode.enum, ["source", "api", "browser"]);
      assert.deepEqual(checkSchema.properties.viewport.enum, ["desktop", "mobile"]);
      const browserStep = checkSchema.properties.steps.items;
      assert.deepEqual(browserStep.properties.action.enum, ["click", "fill", "select", "expectText", "expectValue", "reload", "layout"]);
      assert.equal(browserStep.properties.target.type, "string");
      assert.equal(browserStep.properties.value.type, "string");
      if (!messages && !responses) assert.equal(contents.stream_options.include_usage, true);
      const actions = turn.actions ?? [{ name: "write", input: { file_path: "index.html", content: turn.html } }];
      const step = turn.calls.length;
      turn.calls.push(contents);
      assert.ok(step <= actions.length, "unexpected additional upstream request");
      const gate = turn.gates?.get(step) ?? (step === 0 ? turn.gate : undefined);
      if (gate) await gate.promise;
      if (step > 0) {
        const last = responses ? contents.input.findLast(item => item.type === "function_call_output") : contents.messages.at(-1);
        assert.ok(messages ? last.content.some(item => item.type === "tool_result") : responses ? last?.type === "function_call_output" : last.role === "tool",
          "follow-up requests must contain the actual Harness tool result");
        const expected = actions[step - 1].expected;
        if (expected) assert.ok(JSON.stringify(last).includes(expected), "unexpected Harness result for " + actions[step - 1].name);
        if (turn.provider === "moonshotai")
          assert.equal(contents.messages.findLast(item => item.role === "assistant").reasoning_content, "fixture-tool-selection");
      }
      const action = actions[step];
      const block = action
        ? { type: "tool_use", id: "call_" + turn.provider + "_" + step, name: action.name, input: action.input }
        : { type: "text", text: "已完成本轮工具验证。" };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(messages ? messageFrames(block) : responses ? responsesFrames(turn.model, block) : chatFrames(turn.model, block));
    } catch (error) {
      mockErrors.push(error.message);
      res.writeHead(400).end();
    }
    return;
  }
  if (req.method !== "POST" || req.url !== "/v1/messages") { res.writeHead(404).end(); return; }
  requests.push(contents);
  const block = requests.length === 1
    ? { type: "tool_use", id: "call_project_write", name: "write", input: { file_path: "index.html", content: html } }
    : { type: "text", text: "本地模型验收已完成。" };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(messageFrames(block));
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
    if (mockErrors.length) throw Error(mockErrors.join("\n"));
    try { const ready = await probe(); if (ready) return ready; } catch (error) { last = error; }
    await delay(150);
  }
  throw Error(`Timed out: ${label}; ${last?.message ?? ""}\n${logs.slice(-1800)}`);
}
async function boot(withLocalKey, mounted = false, readOnlyEditor = false) {
  logs = "";
  child = spawn(process.execPath, [fileURLToPath(new URL("./start.mjs", import.meta.url))], {
    env: {
      PATH: process.env.PATH, LANG: "en_US.UTF-8", HOME: safeHome,
      NARB_DISABLE_NATIVE_CACHE: "1", LC_AGENT_ENGINE: "dsh",
      ...(process.env.NODE_PATH && { NODE_PATH: process.env.NODE_PATH }), DSH_HOME: join(root, "state"),
      DSH_TELEMETRY_MODE: "DISABLED", LC_WORKSPACE: join(root, "workspace"), LC_PROJECT_ID: projectId,
      LC_PROJECT_TOKEN: token, LC_PUBLIC_ORIGIN: origin, LC_PORT: String(port),
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${modelPort}`,
      ...(withLocalKey === true && { DEEPSEEK_API_KEY: "lingchuang-local-test-only" }),
      ...(withLocalKey === "managed" && { LC_PLATFORM_ORIGIN: `http://127.0.0.1:${modelPort}` }),
      ...(mounted && { LC_EDITOR_PATH: `/runtime/${projectId}/` }),
      ...(readOnlyEditor && { LC_EDITOR_READONLY: "1" }),
    },
    stdio: ["ignore", "pipe", "pipe"], detached: true,
  });
  for (const output of [child.stdout, child.stderr]) output.on("data", (chunk) => { logs = (logs + chunk).slice(-12000); });
  await waitFor("project routes", async () => (await (await api("preview", { projectId })).json()).html !== undefined, 90_000);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, "exit");
  child.kill("SIGTERM");
  await stopped;
}
async function crash() {
  // Each fixture owns its process group, including the launcher and its real DSH child.
  const stopped = once(child, "exit");
  process.kill(-child.pid, "SIGKILL");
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

async function checkPublicActivity() {
  const messageId = randomUUID();
  const directory = join(root, "workspace");
  const todo = (first, second) => ({ name: "todo_write", input: { todos: [
    { content: "调整首页标题", status: first },
    { content: "核对展示内容", status: second },
  ] } });
  const handoff = { projectId, messageId, prompt: "更新标题并检查内容", provider: "deepseek", model: "deepseek-flash",
    base: { id: randomUUID(), html: "<h1>原来的标题</h1>" } };
  const privateBody = "fixture-file-body-stays-private";
  const actions = [
    todo("in_progress", "pending"),
    { name: "read", input: { file_path: "index.html" }, expected: "原来的标题" },
    { name: "edit", input: { file_path: "index.html", old_string: "原来的标题", new_string: "新的标题" } },
    { name: "write", input: { file_path: "notes.txt", content: privateBody } },
    { name: "read", input: { file_path: "absent.txt" } },
    todo("completed", "in_progress"),
    { name: "read", input: { file_path: "notes.txt" }, expected: privateBody },
    todo("completed", "completed"),
  ];
  const gates = new Map([1, 6].map(step => [step, Promise.withResolvers()]));
  scenario = { ...handoff, source: messageId, calls: [], actions, gates };
  const progress = async () => (await api("progress", { projectId, messageId })).json();
  try {
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    await waitFor("official plan committed while generation is running", () => scenario.calls.length === 2);
    const initial = await progress();
    assert.equal(initial.state, "running");
    assert.deepEqual(initial.activity.plan, [{ text: "调整首页标题", status: "active" }, { text: "核对展示内容", status: "pending" }]);
    assert.deepEqual(initial.activity.events, []);
    assert.deepEqual((await (await api("receipt", { projectId, messageId })).json()).activity, initial.activity);
    gates.get(1).resolve();
    await waitFor("real reads, writes, edits and plan revision before completion", () => scenario.calls.length === 7);
    const ongoing = await progress();
    assert.equal(ongoing.state, "running");
    const outcomes = ongoing.activity.events.map(({ kind, path, status }) => [kind, path, status]);
    assert.deepEqual(outcomes, [["read", "index.html", "done"], ["edit", "index.html", "done"], ["write", "notes.txt", "done"], ["read", "absent.txt", "failed"]]);
    assert.deepEqual(ongoing.activity.plan.map(item => item.status), ["done", "active"]);
    assert.ok(ongoing.activity.revision > initial.activity.revision);
    gates.get(6).resolve();
    const finished = await waitFor("completed public activity", async () => {
      const result = await progress();
      return result.state === "ready" && result;
    });
    assert.deepEqual(finished.activity.plan.map(item => item.status), ["done", "done"]);
    assert.deepEqual(finished.activity.events.slice(0, 4), ongoing.activity.events);
    assert.ok(finished.activity.revision > ongoing.activity.revision);
    assert.equal(finished.html, "<h1>新的标题</h1>");
    assert.equal(await readFile(join(directory, "notes.txt"), "utf8"), privateBody);
    const exposed = JSON.stringify(finished.activity);
    for (const value of [privateBody, directory, token, derived, "原来的标题", "新的标题", "tool_result"]) assert.ok(!exposed.includes(value));

    // Replay the actual recorded events through each boundary. Fast filesystem
    // calls can finish between HTTP polls. Each start must exist independently
    // and the result must settle that same ID, including the genuine failure.
    const cookie = await openEditor();
    const page = await rpc(cookie, "session/events", { request: { address: { kind: "session", sessionId }, maxMessages: 100 } });
    const journal = page.data.result.value.records.map(record => record.event);
    const start = journal.findIndex(event => event.type === "user/message" && event.data.source.rpcId === messageId);
    assert.ok(start >= 0);
    const turn = journal.slice(0, start).findLast(event => event.type === "turn/start").data.turn;
    let replayed = null, starts = 0;
    for (const event of journal.slice(start + 1)) {
      if (event.type === "turn/end") break;
      const previous = replayed;
      replayed = observeActivity(replayed, event, turn, directory, messageId);
      if (event.type === "tool/call" && event.data.name !== "todo_write") {
        assert.equal(replayed.events.at(-1).id, event.seq);
        assert.equal(replayed.events.at(-1).status, "running");
        assert.ok(replayed.revision > (previous?.revision ?? 0));
        starts++;
      }
    }
    assert.equal(starts, 5);
    assert.deepEqual(replayed, finished.activity);
    return { messageId, activity: finished.activity };
  } finally { for (const gate of gates.values()) gate.resolve(); }
}

async function checkModelValidation() {
  const messageId = randomUUID();
  const html = "<h1>计数器</h1>";
  const broken = "export default function handle(request, state) {\n const count = ;\n if(request.method==='POST') return {status:200,body:{ok:true},state:{count:request.body.count}};\n return {status:200,body:{count}};\n}";
  const first = broken.replace("count = ;", "count = 0;");
  const fixed = first.replace("count = 0;", "count = state.count ?? 0;");
  const bundle = normalizeBundle({ format: BUNDLE_FORMAT, runtime: "node", files: {
    "index.html": html, "server.mjs": broken, "lengchuang.json": JSON.stringify({ format: BUNDLE_FORMAT, runtime: "node" }),
  } });
  const checkCases = [
    { method: "POST", path: "/api/count", body: { count: 4 }, expectStatus: 200 },
    { method: "GET", path: "/api/count", expectStatus: 200, expect: { at: ["count"], equals: 4 } },
  ];
  const source = expected => ({ name: "check_app", input: { mode: "source" }, expected });
  const apiCheck = expected => ({ name: "check_app", input: { mode: "api", cases: checkCases }, expected });
  const read = () => ({ name: "read", input: { file_path: "server.mjs" } });
  const edit = (old_string, new_string) => ({ name: "edit", input: { file_path: "server.mjs", old_string, new_string } });
  const actions = [
    source("JavaScript 语法错误"), read(), edit("count = ;", "count = 0;"), source("语法检查通过"),
    apiCheck("返回的 JSON 字段与本步预期不符"), read(), edit("count = 0;", "count = state.count ?? 0;"),
    source("语法检查通过"), apiCheck("隔离接口验收通过"),
    { name: "todo_write", input: { todos: [{ content: "核对计数能否保存并读回", status: "completed" }] } },
  ];
  const turn = { projectId, messageId, prompt: "让计数器能保存并读回数字，再复核结果。", provider: "deepseek",
    model: "deepseek-flash", base: { id: randomUUID(), html, bundle } };
  scenario = { ...turn, source: messageId, calls: [], actions, checkCases, checks: 0, sources: [first, fixed] };
  assert.deepEqual(await (await api("managed-handoff", turn)).json(), receipt);
  const result = await waitFor("actual checker reported source error, successful repair and API protocol results", async () => {
    const payload = await (await api("receipt", { projectId, messageId })).json();
    return payload.state === "ready" && payload;
  });
  assert.equal(result.bundle.files["server.mjs"], fixed);
  assert.equal(scenario.checks, 2);
  assert.deepEqual(result.activity.checks.map(({kind,status,code,path,line,passed,total}) => [kind,status,code,path,line,passed,total]), [
    ["source","failed","syntax","server.mjs",2,undefined,undefined],
    ["source","done","ok",undefined,undefined,undefined,undefined],
    ["api","failed","cases",undefined,undefined,1,2],
    ["source","done","ok",undefined,undefined,undefined,undefined],
    ["api","done","ok",undefined,undefined,2,2],
  ]);
  assert.equal(result.activity.plan[0].status, "done");
  assert.deepEqual(result.activity.checks.map(check => check.current), [false, false, false, true, true]);
  assert.equal(result.activity.events.filter(event => event.kind === "edit" && event.status === "done").length, 2);
  assert.ok(!JSON.stringify(scenario.calls).includes("private-check-response-not-for-model"));
  assert.ok(!JSON.stringify(result.activity).includes("/api/count"));
  return { messageId, activity: result.activity };
}

async function checkBrowserReceipts() {
  const messageId = randomUUID();
  const html = '<main style="width:900px"><label>客户姓名<input></label><button>登记</button><p></p></main><script>const list=document.querySelector("p");list.textContent=localStorage.getItem("name");document.querySelector("button").onclick=()=>{const name=document.querySelector("input").value;localStorage.setItem("name",name);list.textContent=name}</script>';
  const fixed = html.replace("width:900px", "max-width:900px");
  const steps = [
    { action: "fill", target: "客户姓名", value: "虚构姓名甲" }, { action: "click", target: "登记" },
    { action: "reload" }, { action: "expectText", target: "虚构姓名甲" }, { action: "layout" },
  ];
  const tool = (viewport, expected) => ({ name: "check_app", input: { mode: "browser", viewport, steps }, expected });
  const checks = [
    { request: { mode: "browser", viewport: "mobile", html, steps },
      reply: { ok: false, code: "browser", viewport: "mobile", passed: 4, total: 5, reason: "overflow" } },
    { request: { mode: "browser", viewport: "mobile", html: fixed, steps },
      reply: { ok: true, code: "ok", viewport: "mobile", passed: 5, total: 5 } },
    { request: { mode: "browser", viewport: "desktop", html: fixed, steps },
      reply: { ok: true, code: "ok", viewport: "desktop", passed: 5, total: 5 } },
  ];
  const turn = { projectId, messageId, prompt: "检查手机和桌面能否登记客户、刷新读回，以及页面宽度。", provider: "deepseek",
    model: "deepseek-flash", base: { id: randomUUID(), html } };
  const actions = [
    tool("mobile", "横向溢出"), { name: "read", input: { file_path: "index.html" }, expected: "width:900px" },
    { name: "edit", input: { file_path: "index.html", old_string: "width:900px", new_string: "max-width:900px" } },
    tool("mobile", "手机浏览器实测通过"), tool("desktop", "桌面浏览器实测通过"),
  ];
  scenario = { ...turn, source: messageId, calls: [], browserChecks: checks, checks: 0, actions };
  assert.deepEqual(await (await api("managed-handoff", turn)).json(), receipt);
  const result = await waitFor("browser checks and repair retained in the same official DSH turn", async () => {
    const payload = await (await api("receipt", { projectId, messageId })).json();
    return payload.state === "ready" && payload;
  });
  assert.equal(result.html, fixed);
  assert.equal(scenario.checks, 3);
  const receipts = result.activity.checks.map(({id, ...check}) => {
    assert.ok(Number.isSafeInteger(id));
    return check;
  });
  assert.deepEqual(receipts, [
    { kind: "browser", viewport: "mobile", status: "failed", code: "browser", passed: 4, total: 5, reason: "overflow", current: false },
    { kind: "browser", viewport: "mobile", status: "done", code: "ok", passed: 5, total: 5, current: true },
    { kind: "browser", viewport: "desktop", status: "done", code: "ok", passed: 5, total: 5, current: true },
  ]);
  assert.ok(!JSON.stringify(scenario.calls).includes("private-browser-observation-not-for-model"));
  const activity = JSON.stringify(result.activity);
  for (const secret of ["虚构姓名甲", "登记", "客户姓名", "localStorage", "private-browser-observation", "127.0.0.1"])
    assert.ok(!activity.includes(secret));
  return { messageId, activity: result.activity };
}

async function checkFullStack() {
  const directory = join(root, "workspace");
  const write = (file_path, content) => ({ name: "write", input: { file_path, content } });
  const read = (file_path, expected) => ({ name: "read", input: { file_path }, expected });
  function example(runtime) {
    const files = {
      "index.html": "<!doctype html><h1>" + runtime + " 总数</h1><script>fetch('/api/total').then(r=>r.json()).then(v=>document.querySelector('h1').textContent=v.total)</script>",
      "lengchuang.json": JSON.stringify({ format: BUNDLE_FORMAT, runtime, dataAccess: "shared" }),
    };
    if (runtime === "node") {
      files["lib/total.mjs"] = "export const total = items => items.reduce((n, item) => n + item, 0);";
      files["server.mjs"] = "import {total} from './lib/total.mjs';\nexport default async function handle(request, state) { return {status: 200, body: {total: total(state.items || [])}}; }";
    } else {
      files["total_helper.py"] = "def total(items):\n    return sum(items)\n";
      files["server.py"] = "from total_helper import total\ndef handle(request, state):\n    return {'status': 200, 'body': {'total': total(state.get('items', []))}}\n";
    }
    return normalizeBundle({ format: BUNDLE_FORMAT, runtime, files });
  }
  async function run(base, actions, result, prompt) {
    const messageId = randomUUID();
    const handoff = { projectId, messageId, prompt, provider: "deepseek", model: "deepseek-flash", base };
    scenario = { ...handoff, source: messageId, calls: [], actions };
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    const outcome = await waitFor(prompt, async () => {
      const progress = await (await api("progress", { projectId, messageId })).json();
      return ["ready", "failed"].includes(progress.state) && progress;
    });
    assert.equal(outcome.state, "ready", outcome.text);
    assert.equal(outcome.html, result.html);
    assert.deepEqual(outcome.bundle, result.bundle);
    assert.equal(scenario.calls.length, actions.length + 1);
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    assert.equal(scenario.calls.length, actions.length + 1);
    return messageId;
  }
  const node = example("node"), python = example("python");
  const base = bundle => ({ id: randomUUID(), html: bundle.files["index.html"], bundle });
  const nodeBase = base(node), pythonBase = base(python);
  const nodeId = await run(null, Object.entries(node.files).map(entry => write(...entry)), nodeBase, "用 Node.js 生成服务端总数统计");
  assert.equal(await readFile(join(directory, "lib/total.mjs"), "utf8"), node.files["lib/total.mjs"]);
  // An older static version replaces the entire Node tree before Python generation.
  const legacy = { id: randomUUID(), html: "<h1>static-base-label</h1>" };
  const pythonId = await run(legacy, [read("index.html", "static-base-label"), ...Object.entries(python.files).map(entry => write(...entry))],
    pythonBase, "从静态版本生成 Python 多文件应用");
  await assert.rejects(readFile(join(directory, "server.mjs")), { code: "ENOENT" });
  await assert.rejects(readFile(join(directory, "lib/total.mjs")), { code: "ENOENT" });
  await stop();
  await boot("managed");
  for (const [messageId, snapshot] of [[nodeId, nodeBase], [pythonId, pythonBase]]) {
    const saved = await (await api("receipt", { projectId, messageId })).json();
    assert.equal(saved.accepted, true);
    assert.deepEqual(saved.bundle, snapshot.bundle);
    assert.equal(saved.html, snapshot.html);
  }
  const changedHtml = nodeBase.html.replace("总数", "累计");
  const changed = normalizeBundle({ ...node, files: { ...node.files, "index.html": changedHtml } });
  await run(nodeBase, [read("lib/total.mjs", "items.reduce"), read("server.mjs", "export default"), read("index.html", "总数"),
    write("index.html", changedHtml)], base(changed), "从指定 Node 历史版本更新前端");
  await assert.rejects(readFile(join(directory, "server.py")), { code: "ENOENT" });
  await assert.rejects(readFile(join(directory, "total_helper.py")), { code: "ENOENT" });
  const legacyId = await run(legacy, [read("index.html", "static-base-label")], legacy, "恢复旧版 HTML");
  for (const path of ["lengchuang.json", "server.mjs", "lib/total.mjs"])
    await assert.rejects(readFile(join(directory, path)), { code: "ENOENT" });
  assert.equal((await api("managed-handoff", { projectId, messageId: legacyId, prompt: "恢复旧版 HTML",
    provider: "deepseek", model: "deepseek-flash", base: nodeBase })).status, 409);
  const mismatched = { ...nodeBase, html: legacy.html };
  assert.equal((await api("managed-handoff", { projectId, messageId: randomUUID(), prompt: "不匹配的源码", base: mismatched })).status, 400);
  assert.equal(await readFile(join(directory, "index.html"), "utf8"), legacy.html);
  console.log("Real Harness tools created both backend projects, restored selected source across restart, edited a branch, and returned to the exact legacy HTML.");
}

async function checkProjectToolBoundary() {
  const workspace = join(root, "workspace"), outside = join(root, "private-canaries");
  await mkdir(outside);
  const otherProject = join(outside, "host-example.txt");
  const sessionState = join(root, "state", "private-example.txt");
  const secrets = [randomBytes(20).toString("hex"), randomBytes(20).toString("hex")];
  await writeFile(otherProject, secrets[0]);
  await writeFile(sessionState, secrets[1]);
  await symlink(outside, join(workspace, "linked-fixture"));
  await link(otherProject, join(workspace, "linked-file.txt"));
  const denied = "只能读写当前网站项目内的普通文件";
  const read = file_path => ({ name: "read", input: { file_path }, expected: denied });
  const messageId = randomUUID();
  const actions = [
    read(otherProject), read(sessionState), read("linked-fixture/host-example.txt"), read("linked-file.txt"),
    { name: "write", input: { file_path: sessionState, content: "changed" }, expected: denied },
    { name: "edit", input: { file_path: "linked-fixture/host-example.txt", old_string: "example", new_string: "changed" }, expected: denied },
    { name: "todo_write", input: { todos: [{ content: "查看 " + otherProject, status: "in_progress" }] }, expected: "请用简短的一行" },
    { name: "todo_write", input: { todos: [{ content: "保存 api_key=fixture-only", status: "pending" }] }, expected: "请用简短的一行" },
    { name: "write", input: { file_path: "project-check.txt", content: "project file" } },
  ];
  try {
    const handoff = { projectId, messageId, prompt: "验证项目文件读写范围", provider: "deepseek", model: "deepseek-flash" };
    scenario = { ...handoff, source: messageId, calls: [], actions };
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    await waitFor("managed project file guard", async () =>
      (await (await api("receipt", { projectId, messageId })).json()).state === "ready");
    assert.equal(scenario.calls.length, actions.length + 1);
    const transcript = JSON.stringify(scenario.calls);
    for (const secret of secrets) assert.ok(!transcript.includes(secret), "out-of-workspace fixture entered model context");
    const { activity } = await (await api("receipt", { projectId, messageId })).json();
    assert.deepEqual(activity.plan, []);
    assert.deepEqual(activity.events.map(({ path, status }) => [path, status]), [["project-check.txt", "done"]]);
    assert.deepEqual(await Promise.all([readFile(otherProject, "utf8"), readFile(sessionState, "utf8")]), secrets);
    assert.equal(await readFile(join(workspace, "project-check.txt"), "utf8"), "project file");
  } finally {
    for (const path of ["linked-fixture", "linked-file.txt", "project-check.txt"]) await rm(join(workspace, path), { force: true });
  }
  console.log("Official managed file tools retained project writes and rejected external, state, symlink and hardlink canaries.");
}
async function checkWorkerReclaim() {
  const portReservation = createServer();
  const brokerPort = await listen(portReservation);
  await new Promise(done => portReservation.close(done));
  const publicOrigin = `http://127.0.0.1:${brokerPort}`;
  const brokerSecret = randomBytes(32).toString("hex");
  const broker = spawn(process.execPath, [fileURLToPath(new URL("./local-broker.mjs", import.meta.url))], {
    detached: true, stdio: "ignore", env: {
      PATH: process.env.PATH, HOME: safeHome, LANG: "en_US.UTF-8", DSH_PROJECT_SECRET: brokerSecret,
      LC_BROKER_PORT: String(brokerPort), LC_AGENT_ENGINE: "dsh", LC_LOCAL_DATA: join(root, "broker"), LC_MAX_INSTANCES: "1",
      LC_EDITOR_PREFIXED: "1", LC_PLATFORM_ORIGIN: `http://127.0.0.1:${modelPort}`,
    },
  });
  const credential = id => createHmac("sha256", brokerSecret).update("lingchuang-harness:" + id).digest("hex");
  const call = (id, action, data = {}) => fetch(publicOrigin + "/__lingchuang/" + action, {
    method: "POST", headers: { Authorization: "Bearer " + credential(id), "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: id, ...data }),
  });
  function turn(id) {
    const messageId = randomUUID();
    const source = {
      projectId: id, provider: "deepseek", model: "deepseek-flash", source: messageId, calls: [],
      html: `<h1>${id}</h1>`, derived: createHmac("sha256", credential(id)).update("lingchuang-inference/v1").digest("hex"),
    };
    return { source, handoff: { provider: source.provider, model: source.model, messageId, prompt: "检验项目实例容量" } };
  }
  let ws;
  try {
    await waitFor("private one-slot broker listening", async () => (await fetch(publicOrigin)).status === 404);
    const firstId = randomUUID(), nextId = randomUUID();
    const firstTurn = turn(firstId), nextTurn = turn(nextId);
    scenario = firstTurn.source;
    assert.equal((await call(firstId, "managed-handoff", firstTurn.handoff)).status, 200);
    await waitFor("first worker complete", async () => (await (await call(firstId, "progress", { messageId: firstTurn.handoff.messageId })).json()).state === "ready");
    const grant = await (await call(firstId, "managed-launch")).json();
    const url = new URL(grant.url, publicOrigin);
    const redeem = await fetch(new URL("redeem", url), {
      method: "POST", headers: { Origin: publicOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: url.hash.slice(1) }),
    });
    const cookie = redeem.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie && redeem.status === 200);
    const WebSocket = createRequire(import.meta.url)("ws");
    ws = new WebSocket(`ws://127.0.0.1:${brokerPort}/runtime/${firstId}/api/remote.mux`, { headers: { Cookie: cookie, Origin: publicOrigin } });
    await once(ws, "open");
    assert.equal((await (await call(firstId, "progress")).json()).state, "running");
    assert.equal((await call(nextId, "managed-handoff", nextTurn.handoff)).status, 429, "live editor was evicted");
    const disconnected = once(ws, "close");
    ws.close();
    await disconnected;
    // The cookie still has its full lifetime. A closed socket is reclaimable
    // immediately, before the redemption grace or idle timer could expire.
    await waitFor("disconnected editor reported idle", async () => (await (await call(firstId, "progress")).json()).state === "idle", 2500);
    scenario = nextTurn.source;
    assert.equal((await call(nextId, "managed-handoff", nextTurn.handoff)).status, 200, "second project could not reclaim the idle worker");
    await waitFor("second worker complete", async () => (await (await call(nextId, "progress", { messageId: nextTurn.handoff.messageId })).json()).state === "ready");
    assert.equal(scenario.calls.length, 2);
    console.log("A one-slot broker kept a connected editor alive, then immediately reclaimed its worker for another real project after socket close.");
  } finally {
    ws?.terminate();
    if (broker.exitCode === null && broker.signalCode === null) {
      const stopped = once(broker, "exit");
      process.kill(-broker.pid, "SIGTERM");
      await stopped;
    }
  }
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
  // Simulate an interrupted receipt write in the private fixture, leaving the
  // official session journal untouched. Delivery must recover without inference.
  const inbox = new DatabaseSync(join(root, "state", "lingchuang.sqlite"));
  inbox.prepare("UPDATE handoffs SET accepted=0 WHERE id=?").run(first.messageId);
  inbox.close();
  await boot(false);
  const priorCalls = requests.length;
  assert.deepEqual(await (await api("handoff", first)).json(), receipt);
  assert.equal(requests.length, priorCalls);
  cookie = await openEditor();
  const page = await rpc(cookie, "session/events", { request: { address: { kind: "session", sessionId }, maxMessages: 64 } });
  assert.ok(page.data.result.ok, JSON.stringify(page.data));
  const events = page.data.result.value.records.map((record) => record.event);
  const messageIds = events.filter((event) => event.type === "user/message").map((event) => event.data.source.rpcId);
  assert.equal(messageIds.filter((id) => id === first.messageId).length, 1);
  assert.equal(messageIds.filter((id) => id === second.messageId).length, 1);
  console.log("Official Harness created a project session, executed its write tool, returned the real preview, and retained each message once after restart.");
  await stop();
  await boot("managed");
  const interrupted = { projectId, messageId: randomUUID(), prompt: "这轮会在等待模型时中断", provider: "deepseek", model: "deepseek-flash" };
  const unclaimed = { projectId, messageId: randomUUID(), prompt: "这条已入队的需求应在重启后终止" };
  const interruptedGate = Promise.withResolvers();
  scenario = { provider: "deepseek", model: "deepseek-flash", source: interrupted.messageId, calls: [],
    actions: [{ name: "todo_write", input: { todos: [{ content: "更新首页标题", status: "in_progress" }] } },
      { name: "write", input: { file_path: "index.html", content: "<h1>interrupted</h1>" } }],
    gates: new Map([[2, interruptedGate]]) };
  assert.deepEqual(await (await api("managed-handoff", interrupted)).json(), receipt);
  await waitFor("provider paused after a durable plan and write", () => scenario.calls.length === 3);
  const beforeCrash = (await (await api("progress", { projectId, messageId: interrupted.messageId })).json()).activity;
  assert.equal(beforeCrash.plan[0].status, "active");
  assert.equal(beforeCrash.events[0].status, "done");
  // Legacy queue handoffs require no model mutation and can be admitted while
  // another turn is busy. Its splice and our receipt are both durable.
  assert.deepEqual(await (await api("managed-handoff", unclaimed)).json(), receipt);
  assert.equal((await (await api("progress", { projectId, messageId: unclaimed.messageId })).json()).state, "pending");
  await crash();
  interruptedGate.resolve();
  await boot("managed");
  for (const turn of [interrupted, unclaimed]) {
    const status = await (await api("progress", { projectId, messageId: turn.messageId })).json();
    assert.equal(status.state, "failed");
    assert.equal(status.html, null);
    assert.deepEqual(status.activity, turn === interrupted ? beforeCrash : undefined);
    assert.deepEqual(await (await api("managed-handoff", turn)).json(), receipt);
  }
  assert.equal(scenario.calls.length, 3, "recovery reissued a provider request");
  console.log("Hard restart closed the in-flight turn and its unclaimed queue item without retrying inference.");
  cookie = await openEditor();
  const routes = [
    ["deepseek", "deepseek-v4-pro"], ["openai", "gpt-6.2-sol"],
    ["moonshotai", "kimi-k2.5"], ["zai", "glm-4.7"], ["deepseek", "deepseek-flash"],
  ];
  for (const [provider, modelId] of routes) {
    const messageId = randomUUID();
    const goal = {revision: 2, objective: `保留 ${modelId} 测试对话的客户登记流程`, criteria: [`${modelId} 提交后仍能看到保存的客户`]};
    const handoff = { projectId, messageId, prompt: `在 ${modelId} 上更新首页。`, provider, model: modelId, goal };
    scenario = { provider, model: modelId, source: messageId, calls: [], html: `<!doctype html><h1>${modelId}</h1>` };
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    await waitFor(modelId + " completed its tool round", async () => {
      const result = await (await api("progress", { projectId, messageId })).json();
      return result.state === "ready" && result.html === scenario.html;
    });
    assert.equal(scenario.calls.length, 2);
    // Providers may append their own instruction after the last user message or encode
    // its text parts separately. Each of these three fixture strings is unique to this turn.
    const input = scenario.calls[0].messages ?? scenario.calls[0].input;
    const userMessages = input.filter(message => message.role === "user");
    const submitted = JSON.stringify(userMessages);
    for (const text of [goal.objective, ...goal.criteria, handoff.prompt])
      assert.ok(submitted.includes(text), `missing ${modelId} user content: ${text}; tail ${submitted.slice(-900)}`);
    assert.ok(!JSON.stringify(input).includes(unclaimed.prompt), "cold queue item entered a later paid turn");
    assert.deepEqual(await (await api("managed-handoff", handoff)).json(), receipt);
    assert.equal((await api("managed-handoff", {...handoff, goal: {...goal, criteria: []}})).status, 409);
    assert.equal((await api("managed-handoff", {...handoff, goal: {...goal, criteria: "invalid"}})).status, 400);
    assert.equal((await api("managed-handoff", { ...handoff, provider: "deepseek", model: modelId === "deepseek-flash" ? "deepseek-v4-pro" : "deepseek-flash" })).status, 409);
    console.log("Verified official Harness tool call, streamed result and project credential for " + provider + "/" + modelId + " on a loopback test endpoint.");
    if (provider === "openai") {
      // Direct native input must retain this turn's selection even while the
      // platform tries to deliver a follow-up using a different provider.
      scenario = { provider, model: modelId, source: "native", calls: [], html: "<h1>native</h1>", gate: Promise.withResolvers() };
      const nativeId = randomUUID();
      const managedActivity = (await (await api("receipt", { projectId, messageId })).json()).activity;
      const result = await rpc(cookie, "session/prompt", { request: {
        sessionId, requestId: nativeId, mode: "queue", content: [{ type: "text", text: editorText }],
      } });
      assert.ok(result.data.result.ok, "native editor prompt was not admitted");
      try {
        await waitFor("native upstream admission", () => scenario.calls.length === 1);
        const busy = await api("managed-handoff", {
          projectId, messageId: randomUUID(), prompt: "稍后切换模型", provider: "moonshotai", model: "kimi-k2.5",
        });
        assert.equal(busy.status, 409);
        assert.deepEqual(await busy.json(), { status: "turn_busy" });
      } finally { scenario.gate.resolve(); }
      await waitFor("native tool turn complete", async () => scenario.calls.length === 2 &&
        !(await (await api("progress", { projectId })).json()).turnActive);
      assert.equal(await readFile(join(root, "workspace", "index.html"), "utf8"), scenario.html);
      assert.deepEqual(await (await api("receipt", { projectId, messageId: nativeId })).json(), { accepted: false, state: "missing" });
      assert.deepEqual(await (await api("progress", { projectId, messageId: nativeId })).json(), { state: "pending" });
      assert.deepEqual((await (await api("receipt", { projectId, messageId })).json()).activity, managedActivity);
    }
  }
  await stop();
  await boot("managed", false, true);
  await checkProjectToolBoundary();
  const publicTurn = await checkPublicActivity();
  const checkedTurn = await checkModelValidation();
  const browserTurn = await checkBrowserReceipts();
  await checkFullStack();
  assert.deepEqual((await (await api("receipt", { projectId, messageId: publicTurn.messageId })).json()).activity, publicTurn.activity);
  assert.deepEqual((await (await api("receipt", { projectId, messageId: checkedTurn.messageId })).json()).activity, checkedTurn.activity);
  assert.deepEqual((await (await api("receipt", { projectId, messageId: browserTurn.messageId })).json()).activity, browserTurn.activity);
  console.log("Official DSH sent a mobile and desktop browser plan to a scripted private check service, repaired the old source, and retained version-bound receipts after restart.");
  console.log("Official DSH ran the source checker, located a real syntax error and retested the repair. A scripted private API gateway verified business-case transport, repair and retry.");
  console.log("Official DSH plan updates and real file starts, successes and failures produced public progress, isolated from editor turns and retained after restart.");
  await stop();
  await boot("managed", true);
  const instances = new Map([[projectId, { origin }]]);
  const proxy = createServer((req, res) => proxyEditor(req, res, instances));
  proxy.on("upgrade", (req, socket, head) => proxyEditorUpgrade(req, socket, head, instances));
  const publicOrigin = `http://127.0.0.1:${await listen(proxy)}`;
  const mount = `/runtime/${projectId}/`;
  const launch = async () => {
    const { url } = await (await api("managed-launch", { projectId })).json();
    assert.ok(url.startsWith(mount + "__lingchuang/open#"), "launch must stay under the project mount");
    return new URL(url, publicOrigin);
  };
  try {
    const bare = await fetch(publicOrigin + mount.slice(0, -1), { redirect: "manual" });
    assert.ok([301, 302, 307, 308].includes(bare.status));
    assert.equal(new URL(bare.headers.get("location"), publicOrigin).pathname, mount);
    const url = await launch();
    const redeem = await fetch(publicOrigin + mount + "__lingchuang/redeem", {
      method: "POST", headers: { Origin: publicOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: url.hash.slice(1) }),
    });
    assert.equal(redeem.status, 200);
    const cookieHeader = redeem.headers.get("set-cookie");
    assert.ok(cookieHeader.includes("; Path=" + mount + ";") && cookieHeader.includes("HttpOnly"));
    const index = await fetch(publicOrigin + mount, { headers: { Cookie: cookieHeader.split(";")[0] } });
    assert.equal(index.status, 200);
    assert.match(await index.text(), /__DSH_BOOT__/);
    assert.equal((await fetch(publicOrigin + mount + "__lingchuang/managed-handoff", { method: "POST", headers: { Origin: publicOrigin } })).status, 404);
    if (process.env.LC_SMOKE_BROWSER) {
      const { chromium } = createRequire(import.meta.url)(process.env.LC_SMOKE_BROWSER);
      const browser = await chromium.launch({ headless: true, ...(process.env.LC_SMOKE_CHROME && { executablePath: process.env.LC_SMOKE_CHROME }) });
      try {
        const page = await browser.newPage();
        const sockets = [];
        page.on("websocket", socket => sockets.push(new URL(socket.url()).pathname));
        await page.goto((await launch()).href);
        await page.getByText(firstText, { exact: true }).first().waitFor({ timeout: 30000 });
        assert.equal(new URL(page.url()).pathname, mount);
        scenario = { provider: "deepseek", model: "deepseek-flash", source: "native", calls: [], html: "<h1>mounted editor</h1>" };
        const composer = page.locator('textarea:visible, [contenteditable="true"]:visible').last();
        await composer.fill("请在当前项目挂载路径继续修改页面");
        await composer.press("Enter");
        await waitFor("mounted native tool turn", async () => scenario.calls.length === 2 &&
          !(await (await api("progress", { projectId })).json()).turnActive);
        assert.ok(sockets.includes(mount + "api/remote.mux"));
        assert.equal(await readFile(join(root, "workspace", "index.html"), "utf8"), scenario.html);
        console.log("Browser redeemed the scoped cookie and completed a native tool turn through the mounted GUI and WebSocket.");
      } finally { await browser.close(); }
    }
  } finally { await new Promise(done => proxy.close(done)); }
  assert.ok(!logs.includes(token) && !logs.includes(derived), "project credentials appeared in process output");
  await stop();
  await checkWorkerReclaim();
} finally {
  scenario?.gate?.resolve();
  for (const gate of scenario?.gates?.values() ?? []) gate.resolve();
  await stop();
  await new Promise((done) => model.close(done));
  await rm(root, { recursive: true, force: true });
}
