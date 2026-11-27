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
