import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { accessPolicy, allowsPath, browserRoute, claimVolume, guardTool } from "./access.mjs";
import { configuration, previewHtml, ProjectInbox } from "./project.mjs";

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
  legacy.prepare("INSERT INTO handoffs VALUES(?,?,1)").run(id, createHash("sha256").update(prompt).digest("hex"));
  legacy.close();
  const inbox = new ProjectInbox({}, { data, projectId });
  t.after(() => inbox.close());
  const receipt = { status: "accepted", sessionId: "session-" + projectId };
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
