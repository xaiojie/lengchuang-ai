import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { BUNDLE_FORMAT, MAX_SOURCE_BYTES, bundleDataAccess, normalizeBundle } from "../../shared/web-bundle.mjs";
import { accessPolicy, allowsPath, browserRoute, claimVolume, guardTool } from "./access.mjs";
import { configuration, previewHtml, ProjectInbox } from "./project.mjs";
import { completionResult, recoverSourceWorkspace, restoreSourceWorkspace } from "./source.mjs";

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), "lc-harness-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("project scope is required and external origins use HTTPS", () => {
  const base = { LC_PROJECT_ID: randomUUID(), LC_PROJECT_TOKEN: "ab".repeat(32),
    LC_PUBLIC_ORIGIN: "https://p.example.org", DSH_HOME: "/data", LC_WORKSPACE: "/workspace" };
  assert.equal(configuration(base).origin.host, "p.example.org");
  for (const origin of ["http://p.example.org", "https://p.example.org/path", "https://user@p.example.org", "https://p.example.org/?x"]) {
    assert.throws(() => configuration({ ...base, LC_PUBLIC_ORIGIN: origin }));
  }
  assert.throws(() => configuration({ ...base, LC_PROJECT_TOKEN: "" }));
  assert.throws(() => configuration({ ...base, LC_WORKSPACE: "" }));
  const editorPath = `/runtime/${base.LC_PROJECT_ID}/`;
  assert.equal(configuration({ ...base, LC_EDITOR_PATH: editorPath }).editorPath, editorPath);
  for (const path of ["/", "/runtime/other/", editorPath + "../", "https://another.example/"])
    assert.throws(() => configuration({ ...base, LC_EDITOR_PATH: path }));
});

test("project tools and preview reads stay inside ordinary project files", async (t) => {
  const dir = await directory(t);
  const root = join(dir, "working");
  await mkdir(root);
  await writeFile(join(dir, "outside"), "private");
  await symlink(join(dir, "outside"), join(root, "linked"));
  await symlink(join(dir, "missing"), join(root, "dangling"));
  await link(join(dir, "outside"), join(root, "hardlink"));
  await writeFile(join(root, "index.html"), "safe");
  for (const path of ["/etc/hosts", "../outside", "assets/../index.html", "linked", "dangling/file", "hardlink", ".git/config", "~/.dsh/a"]) {
    assert.equal(allowsPath(root, path), false, path);
  }
  for (const path of ["index.html", join(root, "index.html"), "assets/style.css", "."]) assert.equal(allowsPath(root, path), true);
  const exec = { agent: { id: "site" }, name: "write", arguments: { file_path: "index.html" } };
  assert.equal(guardTool(root, "site", exec), undefined);
  assert.ok(guardTool(root, "other", exec));
  assert.ok(guardTool(root, "site", { ...exec, name: "bash" }));
  assert.ok(guardTool(root, "site", { ...exec, arguments: { file_path: "linked" } }));
  const policy = accessPolicy("p", root, "site", () => "ws");
  assert.deepEqual(policy.bindings({ projectId: "other" }), []);
  const grants = policy.bindings({ projectId: "p" });
  const files = grants.find((row) => row.role.actions.includes("workspaceFiles/read"));
  assert.equal(files.condition({ action: "workspaceFiles/readBytes", args: { path: "../outside", options: {} } }).kind, "deny");
  assert.equal(files.condition({ action: "workspaceFiles/readBytes", args: { path: "x", options: { baseFile: "linked" } } }).kind, "deny");
  assert.equal(browserRoute("POST", "/api/terminal/create"), false);
  assert.equal(browserRoute("GET", "/connect"), false);
  assert.equal(browserRoute("GET", "/api/file"), false);
});

test("preview reads the real bounded file and refuses links, invalid bytes, and missing artifacts", async (t) => {
  const dir = await directory(t);
  const entry = join(dir, "index.html");
  assert.equal(await previewHtml(dir), null);
  await writeFile(entry, "<h1>真实项目</h1>");
  assert.equal(await previewHtml(dir), "<h1>真实项目</h1>");
  await writeFile(entry, Buffer.alloc(512 * 1024 + 1, "a"));
  assert.equal(await previewHtml(dir), null);
  await writeFile(entry, Buffer.of(0xff));
  assert.equal(await previewHtml(dir), null);
  await rm(entry);
  await writeFile(join(dir, "other"), "private");
  await symlink(join(dir, "other"), entry);
  assert.equal(await previewHtml(dir), null);
  await rm(entry);
  await link(join(dir, "other"), entry);
  assert.equal(await previewHtml(dir), null);
});

test("one project volume cannot be rebound to another project", async (t) => {
  const data = await directory(t);
  const config = { data, projectId: randomUUID() };
  const inbox = new ProjectInbox({}, config);
  await inbox.close();
  assert.throws(() => new ProjectInbox({}, { ...config, projectId: randomUUID() }), /another project/);
});

test("a pre-catalog receipt accepts its original retry and rejects a different model", async (t) => {
  const data = await directory(t);
  const projectId = randomUUID(), id = randomUUID(), prompt = "旧项目已接收的需求";
  const legacy = new DatabaseSync(join(data, "lingchuang.sqlite"));
  legacy.exec("CREATE TABLE handoffs(id TEXT PRIMARY KEY, hash TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0)");
  legacy.exec("CREATE TABLE conclusions(id TEXT PRIMARY KEY,state TEXT NOT NULL,text TEXT NOT NULL,html TEXT)");
  legacy.prepare("INSERT INTO handoffs VALUES(?,?,1)").run(id, createHash("sha256").update(prompt).digest("hex"));
  legacy.prepare("INSERT INTO conclusions VALUES(?,?,?,?)").run(id, "ready", "完成", "<h1>旧项目</h1>");
  legacy.close();
  const inbox = new ProjectInbox({}, { data, projectId });
  t.after(() => inbox.close());
  const receipt = { status: "accepted", sessionId: "session-" + projectId };
  assert.deepEqual(await inbox.receipt(id), { accepted: true, state: "ready", text: "完成", html: "<h1>旧项目</h1>" });
  assert.deepEqual(await inbox.enqueue(id, prompt), receipt);
  assert.deepEqual(await inbox.enqueue(id, prompt, undefined, "deepseek", "deepseek-flash"), receipt);
  await assert.rejects(inbox.enqueue(id, prompt, undefined, "openai", "gpt-4.1-mini"), { status: 409 });
  assert.throws(() => inbox.enqueue(id, prompt, undefined, "zai", "gpt-4.1-mini"), { status: 400 });
});

test("both project volumes must start empty or already belong to the same project", async (t) => {
  const data = await directory(t);
  const id = randomUUID();
  await writeFile(join(data, "unrelated"), "untouched");
  assert.throws(() => claimVolume(data, id), /empty volume/);
  await rm(join(data, "unrelated"));
  claimVolume(data, id);
  claimVolume(data, id);
  assert.throws(() => claimVolume(data, randomUUID()), /own existing volume/);
});

test("cancel before delivery is durable, and the SDK cannot claim the same ID later", async t => {
  const data=await directory(t), projectId=randomUUID(), id=randomUUID();
  const ctx={agents:{get:()=>undefined}};
  const inbox=new ProjectInbox(ctx,{data,projectId});
  assert.deepEqual(await inbox.receipt(id),{accepted:false,state:"missing"});
  assert.equal((await inbox.cancel(id)).state,"cancelled");
  await inbox.close();
  const recovered=new ProjectInbox(ctx,{data,projectId});
  t.after(()=>recovered.close());
  await assert.rejects(recovered.enqueue(id,"late delivery"),{status:409});
  assert.equal((await recovered.receipt(id)).accepted,false);
});

test("a cold handoff carries an interrupted draft only onto the same version", async t => {
  for (const mode of ["continue", "changed-version", "cancelled"]) {
    await t.test(mode, async t => {
      const data = await directory(t), workspace = await directory(t);
      const projectId = randomUUID(), sessionId = "session-" + projectId, old = randomUUID();
      const base = {id: randomUUID(), html: "saved version"};
      const hash = createHash("sha256").update(JSON.stringify([base.id, base.html])).digest("hex");
      const events = [
        {type: "turn/start", data: {turn: 1}},
        {type: "user/message", data: {source: {rpcId: old}}},
        {type: "turn/end", data: {turn: 1, reason: {kind: "aborted", reason: {kind: "disposed"}}}},
      ];
      const model = {provider: "deepseek-official", model: "deepseek-flash"};
      const agent = {model: {current: () => model}, runMaintenance: run => run(new AbortController().signal)};
      const ctx = {
        sessionQuery: {listSessions: () => [{header: {id: sessionId, cwd: workspace}}], readSession: () => ({events})},
        sessionController: {
          modelCatalog: () => ({default: model, groups: [{id: model.provider, models: [{id: model.model}]}]}),
          resolveAgent: () => ({agent}), prompt: () => ({accepted: true}),
        },
        sessions: {flush: () => true},
      };
      const inbox = new ProjectInbox(ctx, {data, workspace, projectId});
      t.after(() => inbox.close());
      inbox.workspace = {sessionIds: [sessionId]};
      inbox.db.prepare("INSERT INTO handoffs(id,hash,base_hash,accepted) VALUES(?,?,?,1)").run(old, "original", hash);
      inbox.record(old, mode === "cancelled" ? "cancelled" : "failed", "finished");
      await writeFile(join(workspace,"index.html"), "disk-only draft");
      await inbox.reconcileColdInbox();
      const next = mode === "changed-version" ? {...base, id: randomUUID()} : base;
      await inbox.enqueue(randomUUID(), "edit", next);
      assert.equal(await readFile(join(workspace,"index.html"),"utf8"), mode === "continue" ? "disk-only draft" : base.html);
      await inbox.enqueue(randomUUID(), "different handoff", next);
      assert.equal(await readFile(join(workspace,"index.html"),"utf8"), base.html);
    });
  }
});

test("bounded immutable completion is readable after reopening even if the workspace later changes", async t => {
  const data=await directory(t),workspace=await directory(t),projectId=randomUUID();
  const inbox=new ProjectInbox({},{data,workspace,projectId});
  const session={id:inbox.sessionId};
  async function complete(source, html, turn) {
    inbox.db.prepare("INSERT INTO handoffs(id,hash,accepted) VALUES(?,?,1)").run(source,"hash");
    await writeFile(join(workspace,"index.html"),html);
    inbox.observe(session,{type:"turn/start",data:{turn}});
    inbox.observe(session,{type:"user/message",data:{source:{rpcId:source}}});
    inbox.observe(session,{type:"assistant/message",data:{message:{content:[{type:"text",text:"saved"}]}}});
    inbox.observe(session,{type:"turn/end",data:{turn,reason:{kind:"completed"}}});
  }
  const first=randomUUID(),large=randomUUID();
  await complete(first,"<h1>one</h1>",1);
  await complete(large,"x".repeat(512*1024+1),2);
  await inbox.close();
  const restored=new ProjectInbox({},{data,workspace,projectId}); t.after(()=>restored.close());
  assert.deepEqual(await restored.receipt(first),{accepted:true,state:"ready",text:"saved",html:"<h1>one</h1>"});
  const oversized=await restored.receipt(large);
  assert.equal(oversized.accepted,true);
  assert.equal(oversized.state,"failed");
  assert.match(oversized.text,/512 KiB/);
  assert.equal(oversized.html,null);
});

test("public progress tracks a turn's committed plan and file results, and freezes on cancellation", async t => {
  const data = await directory(t), workspace = await directory(t);
  const projectId = randomUUID(), id = randomUUID(), later = randomUUID();
  const journal = [];
  const ctx = { agents: { get: () => undefined }, sessionQuery: { readSession: async () => ({ events: journal }) } };
  const inbox = new ProjectInbox(ctx, { data, projectId, workspace });
  for (const message of [id, later]) inbox.db.prepare("INSERT INTO handoffs(id,hash,accepted) VALUES(?,?,1)").run(message, "fixture");
  const session = { id: inbox.sessionId };
  let seq = 0;
  function emit(type, payload, extra = {}) {
    const event = { type, seq: ++seq, data: payload, ...extra };
    journal.push(event);
    inbox.observe(session, event);
    return seq;
  }
  const file = (name, path, turn = 1) => emit("tool/call", { name, turn, step: 2, callId: "reused-id", arguments: JSON.stringify({ file_path: path, content: "DO-NOT-PUBLISH" }) });
  emit("turn/start", { turn: 1 });
  emit("user/message", { source: { kind: "user", rpcId: id } });
  emit("assistant/message", { turn: 1, message: { content: [{ type: "thinking", thinking: "private internal note" }] } });
  assert.equal((await inbox.receipt(id)).activity, undefined);
  emit("todo/write", { todos: [{ content: "添加搜索框", status: "in_progress" }, { content: "核对空结果提示", status: "pending" }] });
  const readId = file("read", join(workspace, "index.html"));
  const editing = file("edit", "list.js");
  const first = (await inbox.receipt(id)).activity;
  assert.deepEqual(first.plan, [{ text: "添加搜索框", status: "active" }, { text: "核对空结果提示", status: "pending" }]);
  assert.deepEqual(first.events, [{ id: readId, kind: "read", path: "index.html", status: "running" }, { id: editing, kind: "edit", path: "list.js", status: "running" }]);
  emit("tool/result", { turn: 1, step: 2, message: { content: [{ type: "text", text: "private file contents" }] } }, { surfaceOp: "append", sourceEventSeqs: [readId] });
  const editError = { turn: 1, step: 2, message: { isError: true, content: [{ type: "text", text: "private error" }] } };
  emit("tool/result", editError, { surfaceOp: "append", sourceEventSeqs: [editing] });
  const writing = file("write", "result.js");
  for (const path of ["../outside.txt", ".env", "api-key.json"]) file("write", path);
  file("bash", "shell.txt");
  file("write", "different-turn.html", 42);
  inbox.observe({ id: "another-session" }, { type: "todo/write", seq: ++seq, data: { todos: [{ content: "other", status: "pending" }] } });
  const running = (await inbox.receipt(id)).activity;
  assert.ok(running.revision > first.revision);
  assert.deepEqual(running.events.map(({ status }) => status), ["done", "failed", "running"]);
  const cancelled = await inbox.cancel(id);
  assert.equal(cancelled.state, "cancelled");
  assert.ok(cancelled.activity.revision > running.revision);
  assert.deepEqual(cancelled.activity.events.at(-1), { id: writing, kind: "write", path: "result.js", status: "failed" });
  emit("tool/result", { turn: 1, message: {} }, { surfaceOp: "append", sourceEventSeqs: [writing] });
  emit("turn/end", { turn: 1, reason: { kind: "aborted" } });
  // The native editor's first claim owns the turn, including when a later input
  // has a managed request ID. A native principal cannot borrow a handoff UUID.
  emit("turn/start", { turn: 2 });
  emit("user/message", { source: { kind: "user", principal: { kind: "lingchuang-editor" }, rpcId: later } });
  emit("user/message", { source: { kind: "user", rpcId: later } });
  file("write", "native.html", 2);
  emit("turn/end", { turn: 2, reason: { kind: "completed" } });
  assert.deepEqual(await inbox.receipt(later), { accepted: true, state: "pending" });
  assert.deepEqual(await inbox.receipt(id), cancelled);
  await inbox.close();
  const restored = new ProjectInbox(ctx, { data, projectId, workspace });
  t.after(() => restored.close());
  assert.deepEqual(await restored.receipt(id), cancelled);
  assert.doesNotMatch(JSON.stringify(cancelled.activity), /private|DO-NOT-PUBLISH|native|outside|api-key|\.env|bash/);
});

test("a cold journal restores only the last 32 file calls in the requested turn and stops at its end", async t => {
  const data = await directory(t), workspace = await directory(t);
  const projectId = randomUUID(), id = randomUUID();
  const events = [];
  const append = (type, data, meta = {}) => {
    const seq = events.length + 1;
    events.push({ type, seq, data, ...meta });
    return seq;
  };
  append("turn/start", { turn: 1 });
  append("user/message", { source: { kind: "user", rpcId: id } });
  const check = append("plugin:lingchuang/check", { turn: 1, messageId: id, check: { kind: "source", status: "done", code: "ok", debug: "ignored" } }, { ignorable: true });
  append("plugin:lingchuang/check", { turn: 1, messageId: randomUUID(), check: { kind: "api", status: "done", code: "ok" } }, { ignorable: true });
  append("todo/write", { todos: [{ content: "整理活动页面", status: "in_progress" }] });
  for (let n = 0; n < 35; n++) {
    const seq = append("tool/call", { turn: 1, name: "write", arguments: JSON.stringify({ file_path: "page-" + n + ".html" }) });
    if (n < 34) append("tool/result", { turn: 1, message: {} }, { surfaceOp: "append", sourceEventSeqs: [seq] });
  }
  append("turn/end", { turn: 1, reason: { kind: "aborted" } });
  append("turn/start", { turn: 2 });
  append("user/message", { source: { kind: "user", rpcId: randomUUID(), principal: { kind: "lingchuang-editor" } } });
  append("todo/write", { todos: [{ content: "另一轮原生计划", status: "completed" }] });
  append("turn/end", { turn: 2, reason: { kind: "completed" } });
  const ctx = { sessionQuery: { readSession: async () => ({ events }) } };
  const inbox = new ProjectInbox(ctx, { data, workspace, projectId });
  t.after(() => inbox.close());
  inbox.db.prepare("INSERT INTO handoffs(id,hash,accepted) VALUES(?,?,1)").run(id, "fixture");
  const receipt = await inbox.receipt(id);
  assert.equal(receipt.state, "failed");
  assert.deepEqual(receipt.activity.plan, [{ text: "整理活动页面", status: "active" }]);
  assert.deepEqual(receipt.activity.checks, [{ id: check, kind: "source", status: "done", code: "ok" }]);
  assert.deepEqual(receipt.activity.events.map(item => item.path), Array.from({ length: 32 }, (_, n) => "page-" + (n + 3) + ".html"));
  assert.equal(receipt.activity.events.at(-1).status, "failed");
  events.length = 0;
  assert.deepEqual(await inbox.receipt(id), receipt);
});

test("managed native viewers can subscribe and read files while all generation mutations belong to the platform", t => {
  const previous=process.env.LC_EDITOR_READONLY;
  t.after(()=>{if(previous===undefined) delete process.env.LC_EDITOR_READONLY; else process.env.LC_EDITOR_READONLY=previous;});
  process.env.LC_EDITOR_READONLY="1";
  const actions=accessPolicy("r","/workspace","s",()=>"w").bindings({projectId:"r"}).flatMap(record=>record.role.actions);
  for(const action of ["session/prompt","session/cancel","session/selectModel"]) {
    assert(!actions.includes(action)); assert.equal(browserRoute("POST","/api/"+action),false);
  }
  assert(actions.includes("session/control") && actions.includes("workspaceFiles/read"));
});

function sourceFixture(runtime = "node") {
  const manifest = { format: BUNDLE_FORMAT, runtime };
  const entry = runtime === "node" ? "server.mjs" : "server.py";
  return { ...manifest, files: {
    [entry]: runtime === "node" ? "export default async function handle(){return {status:200,body:null}}" :
      "def handle(request, state):\n    return {'status':200,'body':None}\n",
    "index.html": "<h1>源码版本</h1>",
    "lengchuang.json": JSON.stringify(manifest),
  } };
}

test("normalized source preserves exact text, portable paths, deterministic order and data scope", () => {
  const node = sourceFixture();
  node.files["lib/format.mjs"] = "\uFEFFexport const format = String;\r\n";
  const accepted = normalizeBundle(node);
  assert.deepEqual(Object.keys(accepted.files), Object.keys(node.files).sort());
  assert.deepEqual(accepted.files, node.files);
  assert.equal(bundleDataAccess(accepted), "visitor");
  const py = sourceFixture("python");
  py.files["helpers/__init__.py"] = "";
  py.files["lengchuang.json"] = '\uFEFF{"format":"lengchuang.web.v1","runtime":"python","dataAccess":"shared"}';
  assert.equal(bundleDataAccess(normalizeBundle(py)), "shared");
  assert.throws(() => normalizeBundle({ ...node, runtime: "python" }));
  for (const key of ["index.html", "lengchuang.json", "server.mjs"]) {
    const files = { ...node.files };
    delete files[key];
    assert.throws(() => normalizeBundle({ ...node, files }));
  }
  for (const scope of ["", "public", null, {}]) {
    const files = { ...node.files, "lengchuang.json": JSON.stringify({ format: BUNDLE_FORMAT, runtime: "node", dataAccess: scope }) };
    assert.throws(() => normalizeBundle({ ...node, files }));
  }
});

test("bundle validation rejects unsafe aliases, secret files, dependencies, binary data and oversized source", () => {
  const node = sourceFixture();
  for (const path of [
    "", "a//x.py", "/index.html", "../x.py", "./x.py", "a\\b.js", "a:b.py", ".env", ".git/config",
    "node_modules/x.js", "BUILD/x.py", "__pycache__/a.py", "private-key.json", "client_secret.json", "secret/data.json",
    "example.tar.gz", "archive.zip", "name./x.py", "LPT1.py", "nul.json", "constructor/x.py",
    "__proto__/a.py", "prototype.js", "foo/".repeat(8) + "x.py", "x".repeat(101) + ".py",
  ]) {
    assert.throws(() => normalizeBundle({ ...node, files: { ...node.files, [path]: "x" } }), path);
  }
  for (const extra of [
    { "Lib/one.py": "x", "lib/two.py": "x" }, { "INDEX.HTML": "x" }, { "lib.py": "x", "lib.py/x.py": "x" },
    { "x.txt": "x\u0000" }, { "x.txt": "\uD800" }, { "x.txt": 3 },
  ]) assert.throws(() => normalizeBundle({ ...node, files: { ...node.files, ...extra } }));
  assert.throws(() => normalizeBundle({ ...node, files: { ...node.files, ...Object.fromEntries(
    Array.from({ length: 62 }, (_, i) => ["module" + i + ".py", ""])
  ) } }), /64/);
  const remaining = MAX_SOURCE_BYTES - Object.values(node.files).reduce((n, file) => n + Buffer.byteLength(file), 0);
  const files = { ...node.files, "limit.txt": "1".repeat(remaining) };
  assert.equal(normalizeBundle({ ...node, files }).files["limit.txt"].length, remaining);
  assert.throws(() => normalizeBundle({ ...node, files: { ...files, "limit.txt": "字".repeat(Math.ceil(remaining / 3) + 1) } }), /512 KiB/);
});

test("full-stack capture contains ordinary visible source and fails closed on incomplete, linked or oversized projects", async t => {
  const dir = await directory(t), workspace = join(dir, "workspace");
  await mkdir(workspace);
  claimVolume(workspace, randomUUID());
  const node = normalizeBundle(sourceFixture());
  restoreSourceWorkspace(workspace, node.files);
  assert.deepEqual(completionResult(workspace, "saved"), { state: "ready", text: "saved", html: node.files["index.html"], bundle: node });
  const outside = join(dir, "fixture.txt");
  await writeFile(outside, "private fixture");
  await symlink(outside, join(workspace, "linked.txt"));
  const linked = completionResult(workspace, "done");
  assert.equal(linked.state, "failed");
  assert.equal(linked.html, null);
  assert.equal(linked.bundle, undefined);
  await rm(join(workspace, "linked.txt"));
  await link(outside, join(workspace, "hardlink.txt"));
  assert.equal(completionResult(workspace, "").state, "failed");
  await rm(join(workspace, "hardlink.txt"));
  await writeFile(join(workspace, "large.txt"), Buffer.alloc(MAX_SOURCE_BYTES, "1"));
  assert.match(completionResult(workspace, "").text, /512 KiB/);
  await rm(join(workspace, "large.txt"));
  await writeFile(join(workspace, "bytes.py"), Buffer.from([0xff]));
  assert.match(completionResult(workspace, "").text, /UTF-8/);
  await rm(join(workspace, "bytes.py"));
  await rm(join(workspace, "lengchuang.json"));
  assert.equal(completionResult(workspace, "").state, "failed");
  await restoreSourceWorkspace(workspace, { "index.html": "older" });
  assert.deepEqual(completionResult(workspace, "static"), { state: "ready", text: "static", html: "older" });
  assert.deepEqual((await readdir(workspace)).sort(), [".lingchuang-project", "index.html"]);
  await restoreSourceWorkspace(workspace, {});
  assert.deepEqual(await readdir(workspace), [".lingchuang-project"]);
});

test("source installation resumes after interruption in preparation, removal and installation", async t => {
  for (const phase of ["unprepared", "prepared", "installing"]) {
    const root = await directory(t);
    const tx = join(root, ".lengchuang-restore");
    await mkdir(join(tx, "next"), { recursive: true });
    await mkdir(join(tx, "previous"));
    await writeFile(join(root, ".lingchuang-project"), "fixture-owner");
    await writeFile(join(tx, "next", "server.py"), "new server");
    if (phase === "installing") {
      await writeFile(join(root, "index.html"), "new index");
    } else {
      await writeFile(join(root, "stale.txt"), "old file");
      await writeFile(join(tx, "next", "index.html"), "new index");
    }
    if (phase !== "unprepared") {
      await writeFile(join(tx, "previous", "old.txt"), "old data");
      await writeFile(join(tx, phase), "");
    }
    recoverSourceWorkspace(root);
    recoverSourceWorkspace(root);
    assert.deepEqual((await readdir(root)).sort(), phase === "unprepared" ?
      [".lingchuang-project", "stale.txt"] : [".lingchuang-project", "index.html", "server.py"]);
    if (phase !== "unprepared") assert.equal(await readFile(join(root, "index.html"), "utf8"), "new index");
    assert.equal(await readFile(join(root, ".lingchuang-project"), "utf8"), "fixture-owner");
  }
});
