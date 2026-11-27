import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

// Run with node --test tests/platform/api.test.mjs. Each D1 database is ephemeral.
async function fixture(t, options = {}) {
  const root = new URL("../../", import.meta.url);
  const built = await build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: ["tests/platform/api-worker.ts"],
    write: false,
    format: "esm",
    bundle: true,
    external: ["cloudflare:workers"],
  });
  const site = new Miniflare({
    modules: true,
    script: built.outputFiles[0].text,
    compatibilityDate: "2026-05-15",
    d1Databases: ["DB"],
    cf: false,
    ...options,
  });
  t.after(() => site.dispose());
  const db = await site.getD1Database("DB");
  const migrations = (await readdir(new URL("drizzle/", root))).filter((name) => name.endsWith(".sql")).sort();
  for (const name of migrations) {
    const sql = await readFile(new URL(`drizzle/${name}`, root), "utf8");
    const statements = sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean);
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }

  const origin = "https://lingchuang.example";
  async function call(path, { cookie, body, headers = {}, status = 200 } = {}) {
    const post = body !== undefined;
    const response = await site.dispatchFetch(origin + path, {
      method: post ? "POST" : "GET",
      headers: {
        ...(post ? { Origin: origin, "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      ...(post ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    if (status >= 400) assert.match(data.error, /[\u3400-\u9fff]/);
    const setCookie = response.headers.get("Set-Cookie");
    return { data, cookie: setCookie?.split(";")[0], setCookie };
  }
  return { call, db };
}

test("private projects, session transitions and concurrent retries on D1", async (t) => {
  const { call, db } = await fixture(t);
  const turn = { prompt: "  做一个中文网站\n保留换行和空格。 ", requestId: "first-turn" };
  const first = await call("/api/projects", { body: turn, status: 201 });
  const guest = first.cookie;
  assert.match(first.setCookie, /HttpOnly/);
  assert.match(first.setCookie, /Secure/);
  assert.match(first.setCookie, /SameSite=Lax/);
  const id = first.data.project.id;
  const path = `/api/projects/${id}`;
  assert.deepEqual(Object.keys(first.data.project).sort(), ["id", "title", "updatedAt"]);
  assert.equal(new Date(first.data.project.updatedAt).toISOString(), first.data.project.updatedAt);
  assert.deepEqual((await call("/api/session", { cookie: guest })).data, { user: null });
  assert.equal((await call(path, { cookie: guest })).data.messages[0].content, turn.prompt);
  assert.equal((await call("/api/projects", { cookie: guest, body: turn, status: 201 })).data.project.id, id);
  await call("/api/projects", { cookie: guest, body: { ...turn, prompt: "内容不同" }, status: 409 });
  await call(path, { status: 404 });

  const secondGuest = (await call("/api/session")).cookie;
  await call(path, { cookie: secondGuest, status: 404 });
  await call(path + "/messages", { cookie: secondGuest, body: turn, status: 404 });
  assert.deepEqual((await call("/api/projects", { cookie: secondGuest })).data.projects, []);
  const second = await call("/api/projects", { cookie: secondGuest, body: turn, status: 201 });
  assert.notEqual(id, second.data.project.id);

  const another = { prompt: "访客的另一个项目", requestId: "new-project" };
  const concurrent = await Promise.all([1, 2, 3].map(() => call("/api/projects", {
    cookie: guest, body: another, status: 201,
  })));
  assert.equal(new Set(concurrent.map((item) => item.data.project.id)).size, 1);
  const followup = { prompt: "请加入日历", requestId: "add-calendar" };
  const replies = await Promise.all([1, 2, 3].map(() => call(path + "/messages", {
    cookie: guest, body: followup,
  })));
  for (const { data } of replies) {
    assert.deepEqual(data.messages.map((message) => message.content), [turn.prompt, followup.prompt]);
    assert.deepEqual(data.task, { status: "queued" });
  }
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE project_id = ?").bind(id).first("n"), 2);
  await call(path + "/messages", { cookie: guest, body: { ...followup, prompt: "另一条消息" }, status: 409 });
  await call(path + "/messages", {
    cookie: guest, body: { prompt: "未获同源许可", requestId: "should-not-appear" },
    headers: { Origin: "https://other.example" }, status: 403,
  });
  assert.equal((await call(path, { cookie: guest })).data.messages.length, 2);

  const credentials = { email: "Jane@Example.org", password: "测试-password-123" };
  const signed = await call("/api/auth/register", { cookie: guest, body: credentials, status: 201 });
  const account = signed.cookie;
  assert.notEqual(account, guest);
  assert.deepEqual(signed.data, { user: { email: "jane@example.org" } });
  assert.deepEqual((await call("/api/session", { cookie: account })).data, signed.data);
  assert.equal((await call("/api/projects", { cookie: account })).data.projects.length, 2);
  await call(path, { cookie: guest, status: 404 });
  assert.equal((await call("/api/projects", { cookie: account, body: turn, status: 201 })).data.project.id, id);
  const otherPath = `/api/projects/${second.data.project.id}`;
  await call(otherPath, { cookie: account, status: 404 });
  await call("/api/auth/register", { cookie: secondGuest, body: credentials, status: 409 });
  await call(otherPath, { cookie: secondGuest });
  await call("/api/auth/login", { cookie: secondGuest, body: { ...credentials, password: "wrong-password" }, status: 401 });
  await call(otherPath, { cookie: account, status: 404 });

  const linked = await call("/api/auth/login", { cookie: secondGuest, body: credentials });
  assert.notEqual(linked.cookie, secondGuest);
  assert.equal((await call("/api/projects", { cookie: linked.cookie })).data.projects.length, 3);
  await call(otherPath, { cookie: secondGuest, status: 404 });
  await call(otherPath, { cookie: account });
  const independent = await call("/api/auth/register", {
    cookie: linked.cookie, body: { ...credentials, email: "other@example.org" }, status: 201,
  });
  assert.deepEqual((await call("/api/projects", { cookie: independent.cookie })).data.projects, []);
  await call(path, { cookie: linked.cookie, status: 404 });
  await call(path, { cookie: independent.cookie, status: 404 });
  await call(path, { cookie: account });

  const hashes = (await db.prepare("SELECT password_hash AS hash FROM accounts").all()).results;
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0].hash, hashes[1].hash);
  assert.match(hashes[0].hash, /^pbkdf2-sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  const raw = account.split("=")[1];
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?").bind(raw).first("n"), 0);

  const cleared = await call("/api/auth/logout", { cookie: account, body: {} });
  assert.match(cleared.setCookie, /Max-Age=0/);
  assert.deepEqual(cleared.data, { ok: true });
  await call(path, { cookie: account, status: 404 });
  const freshLogin = await call("/api/auth/login", { body: credentials });
  assert.equal((await call("/api/projects", { cookie: freshLogin.cookie })).data.projects.length, 3);
  const denied = { email: "limits@example.org", password: "incorrect-attempt" };
  for (let i = 0; i < 12; i++) await call("/api/auth/login", { body: denied, status: 401 });
  await call("/api/auth/login", { body: denied, status: 429 });
});

test("a saved turn reaches the configured runner without a browser visiting the workspace", async (t) => {
  const prompts = ["请做一个日历", "再加入周视图"];
  const receipts = new Map(prompts.map((prompt) => [prompt, Promise.withResolvers()]));
  const outbound = [];
  const { call, db } = await fixture(t, {
    bindings: {
      DSH_ORIGIN_TEMPLATE: "https://{projectId}.runner.example",
      DSH_PROJECT_SECRET: "local-worker-test-only".repeat(3),
    },
    outboundService: async (request) => {
      outbound.push(request.url);
      const message = await request.json();
      receipts.get(message.prompt)?.resolve({ message, url: request.url });
      return Response.json({ status: "accepted", sessionId: "test-workspace" });
    },
  });
  const initial = await call("/api/projects", {
    body: { prompt: prompts[0], requestId: "background-first" }, status: 201,
  });
  const id = initial.data.project.id;
  async function checkDelivery(prompt) {
    const receipt = await Promise.race([
      receipts.get(prompt).promise,
      delay(5_000, null, { ref: false }),
    ]);
    if (!receipt) {
      const jobs = (await db.prepare("SELECT status, detail FROM jobs").all()).results;
      assert.fail(`saved message was not dispatched: ${JSON.stringify({ jobs, outbound })}`);
    }
    assert.equal(receipt.url, `https://${id}.runner.example/__lingchuang/handoff`);
    assert.equal(receipt.message.projectId, id);
    const row = await db.prepare("SELECT content FROM messages WHERE id = ? AND project_id = ?")
      .bind(receipt.message.messageId, id).first();
    assert.equal(row.content, prompt);
  }
  await checkDelivery(prompts[0]);
  await call(`/api/runner/${id}/dispatch`, { body: {}, status: 404 });
  await call(`/api/projects/${id}/messages`, {
    cookie: initial.cookie, body: { prompt: prompts[1], requestId: "background-next" },
  });
  await checkDelivery(prompts[1]);
});

test("import and edit private drafts, publish a snapshot, restore without changing the public version", async t => {
  const {call}=await fixture(t);
  const guest=(await call("/api/session")).cookie;
  const importBody={html:"<!doctype html><h1>第一版</h1>",title:"网页",requestId:crypto.randomUUID()};
  const {data:{id}}=await call("/api/projects/import",{cookie:guest,body:importBody,status:201});
  assert.equal((await call("/api/projects/import",{cookie:guest,body:importBody,status:201})).data.id,id);
  const path="/api/projects/"+id+"/versions";
  const initial=(await call(path,{cookie:guest})).data;
  const first=initial.versions[0].id;
  const intruder=(await call("/api/session")).cookie;
  await call(path,{cookie:intruder,status:404});
  await call(path,{cookie:intruder,body:{action:"publish",version:first},status:404});
  assert.equal(initial.publication,null);
  const published=(await call(path,{cookie:guest,body:{action:"publish",version:first}})).data.url;
  const edits=await call(path,{cookie:guest,body:{action:"save",base:first,html:"<!doctype html><h1>第二版</h1>"}});
  const second=edits.data.version;
  await call(path,{cookie:guest,body:{action:"save",base:first,html:"过期编辑"},status:409});
  assert.equal((await call(path,{cookie:guest})).data.publication.versionId,first);
  assert.equal((await call(path,{cookie:guest,body:{action:"publish",version:second}})).data.url,published);
  await call(path,{cookie:guest,body:{action:"restore",base:second,version:first}});
  const final=(await call(path,{cookie:guest})).data;
  assert.equal(final.publication.versionId,second);
  assert.equal(final.source,importBody.html);
  assert.equal(final.versions.length,3);
});

test("personal provider key is validated, encrypted, and only visible as a configured flag",async t=>{
  const {call,db}=await fixture(t,{bindings:{DSH_PROJECT_SECRET:"fake-storage-secret-for-platform-tests".repeat(2)},outboundService:async req=>{
    assert.equal(req.url,"https://api.deepseek.com/models");
    return Response.json({data:[{id:"deepseek-flash"}]});
  }});
  const viewer=(await call("/api/session")).cookie;
  const key="sk-"+"unitTestCredential".repeat(2);
  await call("/api/account/model",{cookie:viewer,body:{key},status:401});
  const account=(await call("/api/auth/register",{cookie:viewer,body:{email:"model@example.org",password:"only-for-test-1234"},status:201})).cookie;
  await call("/api/account/model",{cookie:account,body:{key}});
  const profile=(await call("/api/account/model",{cookie:account})).data;
  assert.equal(profile.account.hasKey,true);
  assert.ok(!JSON.stringify(profile).includes(key));
  const cipher=await db.prepare("SELECT encrypted FROM model_keys").first("encrypted");
  assert.ok(typeof cipher==="string"&&!cipher.includes(key));
  await call("/api/account/model",{cookie:account,body:{remove:true}});
  assert.equal((await call("/api/account/model",{cookie:account})).data.account.hasKey,false);
});

test("each inference request uses the current owner's key, then returns to the platform after removal", async t => {
  const secret = "test-service-secret".repeat(3);
  const platform = "sk-" + "platformFixture".repeat(2);
  const personal = "sk-" + "personalFixture".repeat(2);
  const seen = [];
  const { call } = await fixture(t, {
    bindings: { DSH_PROJECT_SECRET: secret, DEEPSEEK_API_KEY: platform },
    outboundService: async request => {
      if (request.url === "https://api.deepseek.com/models") return Response.json({ data: [] });
      assert.equal(request.url, "https://api.deepseek.com/anthropic/v1/messages");
      seen.push(request.headers.get("Authorization"));
      return Response.json({ type: "message" });
    },
  });
  const account = (await call("/api/auth/register", {
    body: { email: "routing@example.org", password: "testing-provider-123" }, status: 201,
  })).cookie;
  const { data: { id } } = await call("/api/projects/import", {
    cookie: account, body: { title: "测试", html: "<h1>测试</h1>", requestId: crypto.randomUUID() }, status: 201,
  });
  const token = createHmac("sha256", secret).update("lingchuang-harness:" + id).digest("hex");
  const inferenceToken = createHmac("sha256", token).update("lingchuang-inference/v1").digest("hex");
  const headers = { Authorization: "Bearer " + inferenceToken };
  const path = "/api/inference/" + id + "/v1/messages";
  const body = { messages: [{ role: "user", content: "你好" }] };
  await call(path, { cookie: account, body, status: 403 });
  await call("/api/inference/" + crypto.randomUUID() + "/v1/messages", { headers, body, status: 403 });
  await call(path, { headers, body });
  await call("/api/account/model", { cookie: account, body: { key: personal } });
  await call(path, { headers, body });
  await call("/api/account/model", { cookie: account, body: { remove: true } });
  await call(path, { headers, body });
  assert.deepEqual(seen, [platform, personal, platform].map(value => "Bearer " + value));
});
