import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import mysql from "mysql2/promise";
import { build } from "esbuild";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl || !/^\/[A-Za-z0-9_]+_test$/.test(new URL(testUrl).pathname))
  throw Error("请配置独立的 TEST_DATABASE_URL，数据库名须以 _test 结尾。");
const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({ absWorkingDir: root, entryPoints: ["tests/platform/api-worker.ts"], write: false,
  platform: "node", target: "node24", format: "cjs", bundle: true, external: ["mysql2/promise"] });
const bundle = { exports: {} };
new Function("require","module","exports",built.outputFiles[0].text)(createRequire(import.meta.url),bundle,bundle.exports);
const { PlatformDatabase, default: site } = bundle.exports;
const pool = mysql.createPool({ uri: testUrl, flags:["-FOUND_ROWS"], decimalNumbers:true });
const db = new PlatformDatabase(pool);
globalThis.lengchuangPlatformDb = db;
const [[connected]] = await pool.query("SELECT DATABASE() AS db");
assert.equal(connected.db, new URL(testUrl).pathname.slice(1));
const tables = ["model_usage","publications","versions","jobs","messages","projects","sessions","model_keys","owners","auth_limits","accounts"];
const clear = () => db.batch(tables.map(table => db.prepare("DELETE FROM " + table)));
after(async () => { try { await clear(); } finally { await pool.end(); } });

async function fixture(t, options = {}) {
  await clear();
  for (const key of ["DSH_PROJECT_SECRET","DSH_LOCAL_BROKER","DSH_ORIGIN_TEMPLATE","DSH_MODEL_GATEWAY","LC_SITE_ORIGIN",
      "DEEPSEEK_API_KEY","OPENAI_API_KEY","MOONSHOT_API_KEY","ZHIPU_API_KEY"]) delete process.env[key];
  Object.assign(process.env,options.bindings);
  t.mock.method(globalThis,"fetch",async (url,init) => {
    if (!options.outboundService) throw Error("Unexpected external test request");
    return options.outboundService(new Request(url,init));
  });

  const origin = "https://lingchuang.example";
  async function call(path, { cookie, body, headers = {}, status = 200 } = {}) {
    const post = body !== undefined;
    const response = await site.fetch(new Request(origin + path, {
      method: post ? "POST" : "GET",
      headers: {
        ...(post ? { Origin: origin, "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      ...(post ? { body: JSON.stringify(body) } : {}),
    }));
    const data = await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    if (status >= 400) assert.match(data.error, /[\u3400-\u9fff]/);
    const setCookie = response.headers.get("Set-Cookie");
    return { data, cookie: setCookie?.split(";")[0], setCookie };
  }
  return { call, db };
}

test("private projects, session transitions and concurrent retries on MySQL", async (t) => {
  const { call, db } = await fixture(t);
  const turn = { prompt: "  做一个中文网站\n保留换行和空格。 ", requestId: "first-turn" };
  const first = await call("/api/projects", { body: turn, status: 201 });
  const guest = first.cookie;
  assert.match(first.setCookie, /HttpOnly/);
  assert.match(first.setCookie, /Secure/);
  assert.match(first.setCookie, /SameSite=Lax/);
  const id = first.data.project.id;
  const path = `/api/projects/${id}`;
  assert.deepEqual(Object.keys(first.data.project).sort(), ["id", "model", "provider", "title", "updatedAt"]);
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
  const body = { model: "deepseek-flash", messages: [{ role: "user", content: "你好" }] };
  await call(path, { cookie: account, body, status: 403 });
  await call("/api/inference/" + crypto.randomUUID() + "/v1/messages", { headers, body, status: 403 });
  await call(path, { headers, body });
  await call("/api/account/model", { cookie: account, body: { key: personal } });
  await call(path, { headers, body });
  await call("/api/account/model", { cookie: account, body: { remove: true } });
  await call(path, { headers, body });
  assert.deepEqual(seen, [platform, personal, platform].map(value => "Bearer " + value));
});

test("project model is selected on the first turn and each queued message retains its own selection", async t => {
  const {call,db} = await fixture(t);
  const key = crypto.randomUUID();
  const first = {prompt:"写一条便签",requestId:key,provider:"openai",model:"gpt-4.1-mini"};
  const original = await call("/api/projects",{body:first,status:201});
  const cookie = original.cookie;
  const id = original.data.project.id;
  const path = "/api/projects/"+id;
  assert.equal(original.data.project.model,first.model);
  const follow = {prompt:"加入搜索",requestId:crypto.randomUUID(),provider:"moonshotai",model:"kimi-k2.5"};
  await call(path+"/messages",{cookie,body:follow});
  await call(path+"/messages",{cookie,body:{prompt:"换一种颜色",requestId:crypto.randomUUID()}});
  const rows = (await db.prepare("SELECT provider,model FROM jobs WHERE project_id=? ORDER BY seq").bind(id).all()).results;
  assert.deepEqual(rows.map(row=>[row.provider,row.model]),[
    ["openai","gpt-4.1-mini"],["moonshotai","kimi-k2.5"],["moonshotai","kimi-k2.5"],
  ]);
  await call("/api/projects",{cookie,body:first,status:201});
  await call("/api/projects",{cookie,body:{...first,provider:"zai",model:"glm-4.7"},status:409});
  await call(path+"/messages",{cookie,body:{...follow,provider:"zai",model:"glm-4.7"},status:409});
  await call(path+"/messages",{cookie,body:{...follow,model:"unlisted"},status:400});
  assert.equal((await call(path,{cookie})).data.project.provider,"moonshotai");
  const collision = crypto.randomUUID();
  const imported = await call("/api/projects/import",{cookie,body:{requestId:collision,html:"<h1>导入</h1>",title:"导入"},status:201});
  assert.ok(imported.data.id);
  await call("/api/projects",{cookie,body:{...first,requestId:collision},status:409});
});

test("multiple provider keys are independent; usage and project filters are restricted to their account", async t => {
  const visited=[];
  const {call,db}=await fixture(t,{bindings:{DSH_PROJECT_SECRET:"fixture-secret-long-enough-for-multimodel-keys",OPENAI_API_KEY:"fixture-platform"},
    outboundService:async request=>{visited.push(new URL(request.url).host);return Response.json({data:[]});}});
  const secret="unit-multimodel-credential";
  const account=(await call("/api/auth/register",{body:{email:"owner@example.test",password:"first-account-password"},status:201})).cookie;
  for(const provider of ["openai","moonshotai","zai"]) await call("/api/account/model",{cookie:account,body:{provider,key:secret+provider}});
  assert.deepEqual(visited,["api.openai.com","api.moonshot.cn","open.bigmodel.cn"]);
  const groups=(await call("/api/models",{cookie:account})).data.groups;
  assert.equal(groups.find(g=>g.provider==="zai").keySource,"personal");
  await call("/api/account/model",{cookie:account,body:{remove:"openai"}});
  assert.equal((await call("/api/models",{cookie:account})).data.groups.find(g=>g.provider==="openai").keySource,"platform");
  assert.deepEqual(new Set((await call("/api/account/model",{cookie:account})).data.account.keyProviders),new Set(["moonshotai","zai"]));
  const id=(await call("/api/projects",{cookie:account,body:{prompt:"用量验收",requestId:"usage-project"},status:201})).data.project.id;
  await db.prepare("INSERT INTO model_usage(id,project_id,provider,model,key_source,status,input_tokens,output_tokens,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),id,"zai","glm-4.7","personal","success",null,0,new Date().toISOString()).run();
  const report=(await call("/api/account/usage?projectId="+id,{cookie:account})).data.usage;
  assert.equal(report.length,1);assert.equal(report[0].outputTokens,0);assert.equal(report[0].inputTokens,null);
  const outsider=(await call("/api/auth/register",{body:{email:"viewer@example.test",password:"another-password"},status:201})).cookie;
  assert.equal((await call("/api/account/usage",{cookie:outsider})).data.usage.length,0);
  await call("/api/account/usage?projectId="+id,{cookie:outsider,status:404});
  await call("/api/account/usage",{status:401});
});
