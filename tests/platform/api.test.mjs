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
  platform: "node", target: "node24", format: "cjs", bundle: true, external: ["mysql2/promise"],
  define: { "import.meta.url": JSON.stringify(new URL("./api-worker.ts", import.meta.url).href) } });
const bundle = { exports: {} };
new Function("require","module","exports",built.outputFiles[0].text)(createRequire(import.meta.url),bundle,bundle.exports);
const { PlatformDatabase, synchronizeJobs, wakeQueue, default: site } = bundle.exports;
const pool = mysql.createPool({ uri: testUrl, flags:["-FOUND_ROWS"], decimalNumbers:true });
const db = new PlatformDatabase(pool);
globalThis.lengchuangPlatformDb = db;
const [[connected]] = await pool.query("SELECT DATABASE() AS db");
assert.equal(connected.db, new URL(testUrl).pathname.slice(1));
const tables = ["model_usage","queue_tenants","publications","versions","jobs","messages","projects","sessions","model_keys","owners","auth_limits","accounts"];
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
  assert.deepEqual(Object.keys(first.data.project).sort(), ["id", "model", "provider", "reasoningEffort", "title", "updatedAt"]);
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
    assert.equal(data.task.status,"queued");
    assert.ok(data.task.id);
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
  assert.deepEqual(signed.data, { user: { email: "jane@example.org", membershipTier: "free" } });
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

test("native editor sessions follow visitor ownership, account switching and logout", async t => {
  const {call} = await fixture(t);
  const { data: { id }, cookie: guest } = await call("/api/projects/import", {
    body: { title:"隔离测试", html:"<main>编辑</main>", requestId:crypto.randomUUID() }, status:201,
  });
  const { data: { thread } } = await call("/api/projects/"+id+"/threads", {
    cookie:guest, body:{title:"第二条对话",requestId:crypto.randomUUID()},status:201,
  });
  const check = async (cookie,status,runtime) => {
    const response=await site.fetch(new Request("https://lingchuang.example/api/runtime-access/"+runtime, {
      headers:cookie ? {Cookie:cookie} : {},
    }));
    assert.equal(response.status,status);
    assert.match(response.headers.get("Cache-Control"),/no-store/);
    assert.equal(await response.text(),"");
  };
  const credentials={email:"editor-owner@example.invalid",password:"editor-test-account"};
  for(const runtime of [id,thread.id]) await check(guest,204,runtime);
  const owner=(await call("/api/auth/register",{cookie:guest,body:credentials,status:201})).cookie;
  await check(guest,403,thread.id);
  await check(owner,204,thread.id);
  await check(null,403,id);
  await check(owner,403,crypto.randomUUID());
  const other=(await call("/api/auth/register",{
    cookie:owner,body:{...credentials,email:"second-editor@example.invalid"},status:201,
  })).cookie;
  await check(owner,403,id);
  await check(other,403,thread.id);
  const relogin=(await call("/api/auth/login",{cookie:other,body:credentials})).cookie;
  await check(relogin,204,thread.id);
  await call("/api/auth/logout",{cookie:relogin,body:{}});
  await check(relogin,403,thread.id);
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

test("public job activity follows its private turn through polling, out-of-order receipts and completion", async t => {
  const plan = [{text:"实现客户登记",status:"active"}];
  const event = {id:7,kind:"write",path:"index.html",status:"running"};
  let polls = 0;
  let receipt = {state:"running",activity:{revision:2,plan,events:[{...event, arguments:"private tool text"}],
    thinking:"private reasoning"}};
  const {call, db} = await fixture(t, {
    bindings:{DSH_ORIGIN_TEMPLATE:"https://{projectId}.runner.example",DSH_PROJECT_SECRET:"fixture-activity".repeat(4)},
    outboundService:async request => {
      if (new URL(request.url).pathname.endsWith("/handoff")) {
        return Response.json({status:"accepted",sessionId:"fixture",progress:true});
      }
      polls++;
      return Response.json(receipt);
    },
  });
  const first = await call("/api/projects",{body:{prompt:"制作客户登记",requestId:crypto.randomUUID()},status:201});
  const path = "/api/projects/"+first.data.project.id;
  const cookie = first.cookie;
  async function until(condition) {
    const limit = Date.now()+20_000;
    do {
      await synchronizeJobs(db,first.data.project.id);
      const detail = (await call(path,{cookie})).data;
      if (condition(detail)) return detail;
      await delay(80);
    } while (Date.now()<limit);
    assert.fail("activity did not reach the expected revision");
  }
  const running = await until(detail => detail.activities[0]?.activity.revision === 2);
  const identity = {jobId:running.task.id,messageId:running.messages[0].id};
  const publicSnapshot = {revision:2,plan,events:[event]};
  assert.deepEqual(running.activities,[{...identity,status:"running",activity:publicSnapshot}]);
  const before = polls;
  receipt = {state:"running",activity:{revision:1,plan:[],events:[]}};
  const afterStale = await until(() => polls >= before+2);
  assert.deepEqual(afterStale.activities,running.activities);

  const final = {revision:3,plan:[{...plan[0],status:"done"}],events:[{...event,status:"done"}]};
  receipt = {state:"ready",text:"生成完成",html:"<main>客户登记</main>",activity:final};
  const ended = await until(detail => detail.task.status === "ready");
  assert.deepEqual(ended.activities,[{...identity,status:"ready",activity:final}]);
  assert.equal(ended.messages.at(-1).id,identity.jobId);
  delete process.env.DSH_ORIGIN_TEMPLATE;
  await call(path+"/messages",{cookie,body:{prompt:"加筛选",requestId:crypto.randomUUID()}});
  assert.deepEqual((await call(path,{cookie})).data.activities,ended.activities);
  const branch = await call(path+"/threads",{cookie,body:{title:"另一个方案",baseVersionId:null,requestId:crypto.randomUUID()},status:201});
  assert.deepEqual((await call(path+"?thread="+branch.data.thread.id,{cookie})).data.activities,[]);
  const other = (await call("/api/session")).cookie;
  await call(path,{cookie:other,status:404});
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
  const stale={action:"save",base:first,html:"<h1>第二个标签页保留的草稿</h1>"};
  const conflict=(await call(path,{cookie:guest,body:stale,status:409})).data;
  assert.ok(conflict.retainedVersionId);
  const repeated=(await call(path,{cookie:guest,body:stale,status:409})).data;
  assert.equal(repeated.retainedVersionId,conflict.retainedVersionId);
  const retained=(await call(path+"?version="+conflict.retainedVersionId,{cookie:guest})).data;
  assert.equal(retained.source,stale.html);
  assert.equal(retained.versions.find(v=>v.id===conflict.retainedVersionId).parentVersionId,first);
  assert.equal((await call(path,{cookie:guest})).data.publication.versionId,first);
  assert.equal((await call(path,{cookie:guest,body:{action:"publish",version:second,basePublishedVersionId:first}})).data.url,published);
  await call(path,{cookie:guest,body:{action:"restore",base:second,version:first}});
  const final=(await call(path,{cookie:guest})).data;
  assert.equal(final.publication.versionId,second);
  assert.equal(final.source,importBody.html);
  assert.equal(final.versions.length,4);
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
  assert.equal(profile.account.membershipTier,"free");
  await call("/api/account/model",{cookie:account,body:{membershipTier:"pro"},status:400});
  for (const tier of ["vip","pro"]) {
    await db.prepare("UPDATE accounts SET membership_tier=? WHERE id=?").bind(tier,profile.account.id).run();
    assert.equal((await call("/api/account/model",{cookie:account})).data.account.membershipTier,tier);
    assert.equal((await call("/api/session",{cookie:account})).data.user.membershipTier,tier);
  }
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

test("model and reasoning effort are captured per turn, inherited per thread and checked on replay", async t => {
  const {call,db} = await fixture(t);
  const first = {prompt:"写一条便签",requestId:crypto.randomUUID(),provider:"openai",model:"gpt-6.2-sol",reasoningEffort:"high"};
  const original = await call("/api/projects",{body:first,status:201});
  const cookie = original.cookie;
  const id = original.data.project.id;
  const path = "/api/projects/"+id;
  assert.equal(original.data.project.model,first.model);
  assert.equal(original.data.project.reasoningEffort,"high");
  const follow = {prompt:"加入搜索",requestId:crypto.randomUUID(),provider:"deepseek",model:"deepseek-v4-pro",reasoningEffort:"max"};
  await call(path+"/messages",{cookie,body:follow});
  await call(path+"/messages",{cookie,body:{prompt:"换一种颜色",requestId:crypto.randomUUID()}});
  const rows = (await db.prepare("SELECT provider,model,reasoning_effort FROM jobs WHERE project_id=? ORDER BY seq").bind(id).all()).results;
  assert.deepEqual(rows.map(row=>[row.provider,row.model,row.reasoning_effort]),[
    ["openai","gpt-6.2-sol","high"],["deepseek","deepseek-v4-pro","max"],["deepseek","deepseek-v4-pro","max"],
  ]);
  await call("/api/projects",{cookie,body:first,status:201});
  await call("/api/projects",{cookie,body:{...first,reasoningEffort:"low"},status:409});
  await call(path+"/messages",{cookie,body:{...follow,reasoningEffort:"low"},status:409});
  await call(path+"/messages",{cookie,body:{...follow,reasoningEffort:"invalid"},status:400});
  await call(path+"/messages",{cookie,body:{...follow,model:"unlisted"},status:400});
  const legacy = {provider:"openai",model:"gpt-4.1-mini"};
  await call(path+"/messages",{cookie,body:{...legacy,prompt:"继续",requestId:crypto.randomUUID()},status:400});
  const branch = (await call(path+"/threads",{cookie,body:{title:"独立方向",baseVersionId:null,requestId:crypto.randomUUID()},status:201})).data.thread;
  assert.equal(branch.reasoningEffort,"max");
  const sibling = {...follow,requestId:crypto.randomUUID(),reasoningEffort:"low"};
  const submitted = (await call(path+"/messages?thread="+branch.id,{cookie,body:sibling})).data;
  assert.equal(submitted.project.reasoningEffort,"low");
  assert.equal(submitted.task.reasoningEffort,"low");
  assert.equal((await call(path,{cookie})).data.project.reasoningEffort,"max");

  // Retries from a pre-upgrade client still resolve to the original job, without creating a retired-model job.
  await db.prepare("UPDATE jobs SET model=?,reasoning_effort=NULL WHERE project_id=? AND provider=?")
    .bind(legacy.model,id,legacy.provider).run();
  const legacyReplay = {prompt:first.prompt,requestId:first.requestId,...legacy};
  await call("/api/projects",{cookie,body:legacyReplay,status:201});
  const replay = (await call(path+"/messages",{cookie,body:legacyReplay})).data;
  assert.equal(replay.submittedTaskId,(await db.prepare("SELECT id FROM jobs WHERE project_id=? ORDER BY seq LIMIT 1").bind(id).first()).id);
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
  for(const provider of ["openai","deepseek"]) await call("/api/account/model",{cookie:account,body:{provider,key:secret+provider}});
  assert.deepEqual(visited,["api.openai.com","api.deepseek.com"]);
  const groups=(await call("/api/models",{cookie:account})).data.groups;
  assert.deepEqual(groups.map(g=>g.provider),["deepseek","openai"]);
  assert.equal(groups.find(g=>g.provider==="deepseek").keySource,"personal");
  await call("/api/account/model",{cookie:account,body:{provider:"zai",key:secret},status:400});
  await call("/api/account/model",{cookie:account,body:{remove:"openai"}});
  assert.equal((await call("/api/models",{cookie:account})).data.groups.find(g=>g.provider==="openai").keySource,"platform");
  assert.deepEqual(new Set((await call("/api/account/model",{cookie:account})).data.account.keyProviders),new Set(["deepseek"]));
  const id=(await call("/api/projects",{cookie:account,body:{prompt:"用量验收",requestId:"usage-project"},status:201})).data.project.id;
  await db.prepare("INSERT INTO model_usage(id,project_id,provider,model,key_source,status,input_tokens,output_tokens,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),id,"zai","glm-4.7","personal","success",null,0,new Date().toISOString()).run();
  const report=(await call("/api/account/usage?projectId="+id,{cookie:account})).data.usage;
  assert.equal(report.length,1);assert.equal(report[0].outputTokens,0);assert.equal(report[0].inputTokens,null);
  assert.equal(report[0].costCny,null);
  const path="/api/projects/"+id, jobId=(await call(path,{cookie:account})).data.task.id;
  const usageId=crypto.randomUUID(), amount="0.000000000001";
  await db.prepare(`INSERT INTO model_usage(id,project_id,thread_id,job_id,provider,model,key_source,status,input_tokens,
    output_tokens,cache_read_tokens,cache_write_tokens,pricing_state,cost_cny,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(usageId,id,id,jobId,"deepseek","deepseek-flash","personal","success",1,0,2,0,"priced",amount,new Date().toISOString()).run();
  const attached=(await call("/api/account/usage?projectId="+id+"&thread="+id,{cookie:account})).data.usage.find(row=>row.id===usageId);
  assert.deepEqual([attached.inputTokens,attached.totalInputTokens,attached.cacheReadTokens,attached.pricingState,attached.costCny],[1,"3",2,"priced",amount]);
  const turn=(await call(path,{cookie:account})).data.usage[jobId];
  assert.equal(turn.calls,1);assert.equal(turn.inputTokens,"3");assert.equal(turn.personal.costCny,amount);assert.equal(turn.platform,null);
  const outsider=(await call("/api/auth/register",{body:{email:"viewer@example.test",password:"another-password"},status:201})).cookie;
  assert.equal((await call("/api/account/usage",{cookie:outsider})).data.usage.length,0);
  await call("/api/account/usage?projectId="+id,{cookie:outsider,status:404});
  await call(path+"?thread="+id,{cookie:outsider,status:404});
  await call("/api/account/usage",{status:401});
});

test("a blocked turn keeps its place, resumes once, and can be cancelled during admission", async t => {
  const blockedReply=Promise.withResolvers();
  const entered=new Set(),cancelled=new Set();
  const {call,db}=await fixture(t,{
    bindings:{DSH_PROJECT_SECRET:"only-this-fixture".repeat(4),DSH_LOCAL_BROKER:"http://127.0.0.1:18664"},
    outboundService:async request=>{
      if(request.url==="https://api.deepseek.com/models") return Response.json({data:[]});
      const op=new URL(request.url).pathname.split("/").at(-1);
      const msg=await request.json();
      if(op==="managed-handoff"){
        assert.ok(!entered.has(msg.messageId)); entered.add(msg.messageId);
        if(msg.prompt==="第一项") await blockedReply.promise;
        return Response.json({status:"accepted",sessionId:msg.projectId,progress:true});
      }
      if(op==="cancel"){
        cancelled.add(msg.messageId);
        return Response.json({state:"cancelled",accepted:true});
      }
      if(op==="progress") return Response.json({state:"running",accepted:true});
      throw Error("Unexpected fixture operation "+op);
    },
  });
  t.after(()=>blockedReply.resolve());
  const account=(await call("/api/auth/register",{body:{email:"queue-key@example.invalid",password:"private-fixture-account"},status:201})).cookie;
  const imported=await call("/api/projects/import",{cookie:account,body:{title:"测试",html:"<main>0</main>",requestId:crypto.randomUUID()},status:201});
  const root="/api/projects/"+imported.data.id;
  const submit=body=>call(root+"/messages",{cookie:account,body});
  const change=(jobId,action,status=200)=>call(root+"/tasks",{cookie:account,body:{jobId,action},status});
  async function waitJob(id,status){
    const end=Date.now()+45_000;
    do {
      wakeQueue(db);await synchronizeJobs(db);
      const job=await db.prepare("SELECT status,detail,message_id AS messageId FROM jobs WHERE id=?").bind(id).first();
      if(job?.status===status) return job;
      await delay(120);
    }while(Date.now()<end);
    assert.fail("Task did not reach "+status);
  }
  const request={prompt:"第一项",requestId:crypto.randomUUID()};
  const first=(await submit(request)).data.submittedTaskId;
  await waitJob(first,"waiting_key");
  const second=(await submit({prompt:"第二项",requestId:crypto.randomUUID()})).data.submittedTaskId;
  assert.ok(first && second && first!==second);
  const replay=(await submit(request)).data;
  assert.equal(replay.submittedTaskId,first);
  assert.equal(replay.task.id,second);
  assert.deepEqual(replay.tasks.map(t=>t.status),["waiting_key","queued"]);
  await change(first,"resume",409);
  await call("/api/account/model",{cookie:account,body:{provider:"deepseek",key:"separate-fixture-credentials"}});
  await Promise.all([change(first,"resume"),change(first,"resume")]);
  const firstJob=await waitJob(first,"running");
  const until=Date.now()+20_000;
  while(!entered.has(firstJob.messageId) && Date.now()<until) await delay(100);
  assert.deepEqual([...entered],[firstJob.messageId]);
  await change(first,"cancel");
  await waitJob(first,"cancelled");
  blockedReply.resolve();
  const secondJob=await waitJob(second,"running");
  assert.ok(cancelled.has(firstJob.messageId));
  // Force the deadline of this fixture job, independently of the platform clock.
  await db.prepare("UPDATE jobs SET started_at=? WHERE id=?").bind("2000-01-01T00:00:00.000Z",second).run();
  const timedOut=await waitJob(second,"failed");
  assert.match(timedOut.detail,/超时/);
  assert.ok(cancelled.has(secondJob.messageId));
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE project_id=?").bind(imported.data.id).first("n"),2);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE role='assistant' AND project_id=?").bind(imported.data.id).first("n"),2);
});

test("two branches of one project run together while successive turns on one branch keep their base", async t => {
  const starts=[],done=new Set(),secret="fixture-two-branches-model-gateway".repeat(2);
  let apiCall;
  const {call,db}=await fixture(t,{bindings:{DSH_PROJECT_SECRET:secret,DEEPSEEK_API_KEY:"fixture-only"},
    outboundService:async req=>{
      if(req.url==="https://api.deepseek.com/anthropic/v1/messages")
        return Response.json({error:"fixture provider is busy"},{status:429});
      const op=new URL(req.url).pathname.split("/").at(-1), msg=await req.json();
      if(op==="managed-handoff"){
        starts.push(msg);
        if(msg.prompt==="备选设计") {
          const signing=createHmac("sha256",secret).update("lingchuang-harness:"+msg.projectId).digest("hex");
          const auth=createHmac("sha256",signing).update("lingchuang-inference/v1").digest("hex");
          await apiCall("/api/inference/"+msg.projectId+"/v1/messages",{status:429,headers:{Authorization:"Bearer "+auth},
            body:{model:msg.model,lingchuang_turn:msg.messageId,messages:[]}});
        }
        return Response.json({status:"accepted",sessionId:msg.projectId,progress:true});
      }
      const original=starts.find(turn=>turn.messageId===msg.messageId);
      if(!original || !done.has(msg.messageId)) return Response.json({accepted:true,state:"running"});
      return Response.json(original.prompt==="备选设计" ? {state:"failed",text:"生成失败"} :
        {state:"ready",html:"<h1>"+original.prompt+"</h1>",text:"已生成"});
    }});
  apiCall=call;
  const account=(await call("/api/auth/register",{body:{email:"parallel-branches@example.invalid",password:"same-project-fixture"},status:201})).cookie;
  const project=(await call("/api/projects/import",{cookie:account,body:{title:"一个项目",html:"<h1>初稿</h1>",requestId:crypto.randomUUID()},status:201})).data.id;
  const root="/api/projects/"+project;
  const base=(await call(root+"/versions",{cookie:account})).data.thread.headVersionId;
  const branch=(await call(root+"/threads",{cookie:account,body:{title:"备选",baseVersionId:base,requestId:crypto.randomUUID()},status:201})).data.thread.id;
  for(const [id,prompt] of [[project,"第一步"],[project,"第二步"],[branch,"备选设计"]])
    await call(root+"/messages?thread="+id,{cookie:account,body:{prompt,requestId:crypto.randomUUID()}});
  Object.assign(process.env,{DSH_LOCAL_BROKER:"http://127.0.0.1:18664",LC_QUEUE_SLOTS:"2",LC_QUEUE_USER_SLOTS:"2"});
  t.after(()=>{delete process.env.LC_QUEUE_SLOTS;delete process.env.LC_QUEUE_USER_SLOTS;});
  async function wait(check) {
    const deadline=Date.now()+60_000;
    while(Date.now()<deadline) {wakeQueue(db);await synchronizeJobs(db);if(await check())return;await delay(150);}
    assert.fail("Parallel branch check did not converge");
  }
  await wait(()=>starts.length===2);
  assert.deepEqual(new Set(starts.map(m=>m.prompt)),new Set(["第一步","备选设计"]));
  assert.ok(starts.every(m=>m.base.id===base));
  starts.forEach(msg=>done.add(msg.messageId));
  await wait(()=>starts.length===3);
  assert.equal(starts[2].prompt,"第二步");
  assert.equal(starts[2].base.html,"<h1>第一步</h1>");
  done.add(starts[2].messageId);
  await wait(async()=>await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='ready'").first("n")===2);
  const restricted=(await call(root+"?thread="+branch,{cookie:account})).data.task;
  assert.equal(restricted.status,"failed");assert.match(restricted.detail,/限流/);
  const failedUsage=(await call("/api/account/usage?projectId="+project+"&thread="+branch,{cookie:account})).data.usage;
  assert.equal(failedUsage.length,1);assert.equal(failedUsage[0].failureKind,"rate_limit");
  assert.equal(failedUsage[0].jobId,restricted.id);
});

test("two owners develop eight isolated conversations with two fair slots, durable receipts and separate publication", async t => {
  const secret="independent-qa-signing-secret-for-fixtures-only";
  const planned=new Map(),admissions=new Map(),active=new Set(),starts=[];
  let peak=0,releaseTasks=false,lostAck,receiptChecks=0;
  let call;
  const harness=async req=>{
    if(req.url==="https://api.deepseek.com/models") return Response.json({data:[]});
    const payload=await req.json();
    if(req.url==="https://api.deepseek.com/anthropic/v1/messages"){
      const plan=planned.get(payload.messages[0].content);
      assert.ok(plan,"inference must refer to this exact test branch");
      assert.equal(req.headers.get("Authorization"),"Bearer fixture-personal-"+plan.account);
      return Response.json({type:"message",usage:{input_tokens:12,output_tokens:4}});
    }
    const thread=payload.projectId, plan=planned.get(thread);
    assert.ok(plan,"only a test thread can reach the runner");
    const signed=createHmac("sha256",secret).update("lingchuang-harness:"+thread).digest("hex");
    assert.equal(req.headers.get("Authorization"),"Bearer "+signed);
    const op=new URL(req.url).pathname.split("/").at(-1);
    const output={state:"ready",accepted:true,text:"测试生成完成",html:"<h1>结果 "+thread+"</h1>"};
    if(op==="managed-handoff"){
      assert.equal(payload.prompt,plan.prompt);
      assert.equal(payload.base.html,"<main>"+plan.projectLabel+"</main>");
      assert.equal(admissions.has(thread),false,"an accepted message must never be submitted twice");
      admissions.set(thread,payload.messageId);
      starts.push(thread);active.add(thread);peak=Math.max(peak,active.size);
      const token=createHmac("sha256",signed).update("lingchuang-inference/v1").digest("hex");
      await call("/api/inference/"+thread+"/v1/messages",{headers:{Authorization:"Bearer "+token},
        body:{model:"deepseek-flash",lingchuang_turn:payload.messageId,messages:[{role:"user",content:thread}]}});
      if(!lostAck){lostAck=thread;throw Error("simulate lost reply after durable acceptance");}
      return Response.json({status:"accepted",sessionId:thread,progress:true});
    }
    if(op==="receipt"){receiptChecks++;return Response.json({state:"running",accepted:true});}
    if(op==="progress"){
      if(!releaseTasks)return Response.json({state:"running",accepted:true});
      active.delete(thread);return Response.json(output);
    }
    throw Error("Unexpected fixture request: "+op);
  };
  const fixtureData=await fixture(t,{bindings:{DSH_PROJECT_SECRET:secret},outboundService:harness});
  call=fixtureData.call;
  const users=await Promise.all([0,1].map(async account=>(await call("/api/auth/register",{
    body:{email:"isolation-"+account+"@example.invalid",password:"two-test-accounts-only"},status:201})).cookie));
  for(const [account,cookie] of users.entries()){
    await call("/api/account/model",{cookie,body:{provider:"deepseek",key:"fixture-personal-"+account}});
    for(let index=0;index<2;index++){
      const projectLabel="项目 "+account+" / "+index;
      const {data:{id}}=await call("/api/projects/import",{cookie,status:201,body:{title:projectLabel,html:"<main>"+projectLabel+"</main>",requestId:crypto.randomUUID()}});
      const path="/api/projects/"+id;
      const initial=(await call(path+"/versions",{cookie})).data;
      const base=initial.versions[0].id;
      const before=(await call(path+"/threads",{cookie})).data.threads;
      assert.deepEqual(before.map(thread=>thread.id),[id]);
      const fork={title:"独立修改",baseVersionId:base,requestId:crypto.randomUUID()};
      const {data:{thread}}=await call(path+"/threads",{cookie,body:fork,status:201});
      assert.equal((await call(path+"/threads",{cookie,body:fork,status:201})).data.thread.id,thread.id);
      for(const tid of [id,thread.id]) planned.set(tid,{
        account,cookie,project:id,thread:tid,base,projectLabel,prompt:"修改 "+tid,
      });
    }
  }
  // Queue all eight before starting the service. Two duplicate browser submits
  // per branch intentionally use the same client request ID.
  await Promise.all([...planned.values()].map(async plan=>{
    const path="/api/projects/"+plan.project+"/messages?thread="+plan.thread;
    const body={prompt:plan.prompt,requestId:crypto.randomUUID()};
    const [a,b]=await Promise.all([call(path,{cookie:plan.cookie,body}),call(path,{cookie:plan.cookie,body})]);
    assert.equal(a.data.task.id,b.data.task.id);assert.equal(a.data.messages.length,1);
    assert.equal(a.data.task.status,"queued");assert.ok(a.data.task.queuePosition>=1);
    plan.job=a.data.task.id;
  }));
  const sample=[...planned.values()][1],own=sample.cookie,other=users[1-sample.account];
  const path="/api/projects/"+sample.project;
  const runner="/api/runner/"+sample.project, query="?thread="+sample.thread;
  for(const [endpoint,body] of [[path+query],[path+"/versions"+query],[runner+"/preview"+query],
    [runner+"/launch"+query,{}],[path+"/tasks"+query,{action:"cancel",jobId:sample.job}],
    ["/api/account/usage?projectId="+sample.project+"&thread="+sample.thread],
    [path+"/versions"+query,{action:"publish",version:sample.base,basePublishedVersionId:null}]]){
    await call(endpoint,{cookie:other,body,status:404});
  }
  const unrelated=[...planned.values()].find(plan=>plan.project!==sample.project);
  await call(path+"?thread="+unrelated.thread,{cookie:own,status:404});
  Object.assign(process.env,{DSH_LOCAL_BROKER:"http://127.0.0.1:18664",LC_QUEUE_SLOTS:"2",LC_QUEUE_USER_SLOTS:"2"});
  t.after(()=>{delete process.env.LC_QUEUE_SLOTS;delete process.env.LC_QUEUE_USER_SLOTS;});
  async function until(ready) {
    const deadline=Date.now()+150000;
    const otherProcess=new PlatformDatabase(pool);
    while(Date.now()<deadline){
      wakeQueue(db);
      wakeQueue(otherProcess);
      await synchronizeJobs(db);
      if(await ready())return;
      await delay(180);
    }
    const rows=(await db.prepare("SELECT status,detail,COUNT(*) AS n FROM jobs GROUP BY status,detail").all()).results;
    throw Error("Queue did not converge: "+JSON.stringify({rows,starts:starts.length,receiptChecks}));
  }
  await until(()=>starts.length>=2);
  assert.notEqual(planned.get(starts[0]).account,planned.get(starts[1]).account);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='queued'").first("n")),6);
  releaseTasks=true;
  await until(async()=>Number(await db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='ready'").first("n"))===8);
  assert.equal(peak,2);assert.equal(starts.length,8);assert.ok(receiptChecks>0);
  for(const plan of planned.values()){
    const prefix="/api/projects/"+plan.project,q="?thread="+plan.thread;
    const detail=(await call(prefix+q,{cookie:plan.cookie})).data;
    assert.deepEqual(detail.messages.map(m=>m.content),[plan.prompt,"测试生成完成"]);
    const v=(await call(prefix+"/versions"+q,{cookie:plan.cookie})).data;
    assert.equal(v.source,"<h1>结果 "+plan.thread+"</h1>");
    plan.head=v.thread.headVersionId;
    const report=(await call("/api/account/usage?projectId="+plan.project+"&thread="+plan.thread,{cookie:plan.cookie})).data;
    assert.equal(report.usage.length,1);
    assert.equal(report.usage[0].jobId,plan.job);
    assert.deepEqual([report.usage[0].threadId,report.usage[0].keySource,report.usage[0].inputTokens],
      [plan.thread,"personal",12]);
  }
  const first=planned.get(sample.project),second=sample;
  const publish=(plan,base,reapply=false,status=200)=>call(path+"/versions?thread="+plan.thread,{cookie:own,status,
    body:{action:"publish",version:plan.head,basePublishedVersionId:base,reapply}});
  await publish(first,null);await publish(second,null,false,409);
  const conflict=(await call(path+"/versions"+query,{cookie:own})).data;
  assert.equal(conflict.thread.headVersionId,second.head);assert.equal(conflict.publication.versionId,first.head);
  await publish(second,first.head,true);
  assert.equal((await call(path+"/versions"+query,{cookie:own})).data.publication.versionId,second.head);
});

test("active jobs verify backend business assertions using only disposable state", async t => {
  const secret = "generation-check-fixture".repeat(3);
  const {call, db} = await fixture(t,{bindings:{DSH_PROJECT_SECRET:secret}});
  const created = await call("/api/projects",{body:{prompt:"生成客户统计",requestId:crypto.randomUUID()},status:201});
  const thread = created.data.project.id, job = (await call("/api/projects/"+thread,{cookie:created.cookie})).data.task;
  const route = "/api/inference/"+thread+"/check";
  const signing = createHmac("sha256",secret).update("lingchuang-harness:"+thread).digest("hex");
  const token = createHmac("sha256",signing).update("lingchuang-inference/v1").digest("hex");
  const headers = {Authorization:"Bearer "+token,"x-lingchuang-turn":job.messageId};
  const bundle = runtime => ({format:"lengchuang.web.v1", runtime, files:{
    "index.html":"<main>客户统计</main>","lengchuang.json":JSON.stringify({format:"lengchuang.web.v1",runtime}),
    ...(runtime === "node" ? {"server.mjs":`export default (r,s) => r.method === 'POST'
      ? {status:201,body:true,state:{count:(s.count||0)+1}} : {status:200,body:{count:s.count||0}}`} :
      {"server.py":`def handle(r,s):
    if r["method"] == "POST":
        return {"status":201,"body":True,"state":{"count":s.get("count",0)+1}}
    return {"status":200,"body":{"count":s.get("count",0)}}`}),
  }});
  const read = count => ({method:"GET",path:"/api/customers",expectStatus:200,expect:{at:["count"],equals:count}});
  const body = {bundle:bundle("node"),cases:[{method:"POST",path:"/api/customers",expectStatus:201},read(1)]};
  await call(route,{cookie:created.cookie,body,status:403});
  await call(route,{headers,body,status:409});
  await db.prepare("UPDATE jobs SET status='running' WHERE id=?").bind(job.id).run();
  await call(route,{headers:{...headers,"x-lingchuang-turn":crypto.randomUUID()},body,status:409});
  await call(route,{headers,body:{...body,cases:[{...read(0),path:"https://example.invalid/api/customers"}]},status:400});
  const original = process.env.LC_APP_EXECUTOR_SOCKET;
  const socket = process.env.LC_TEST_EXECUTOR_SOCKET;
  if (!socket) {
    const {createServer} = await import("node:http");
    const path = "/tmp/lc-test-check-"+crypto.randomUUID()+".sock";
    const server = createServer(async (req,res) => {
      const chunks=[]; for await (const chunk of req) chunks.push(chunk);
      const {request,state} = JSON.parse(Buffer.concat(chunks).toString());
      const result = request.method === "POST" ? {status:201,body:true,state:{count:(state.count??0)+1}} :
        {status:200,body:{count:state.count??0}};
      res.end(JSON.stringify(result));
    });
    await new Promise((resolve,reject) => server.once("error",reject).listen(path,resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    process.env.LC_APP_EXECUTOR_SOCKET = path;
  } else process.env.LC_APP_EXECUTOR_SOCKET = socket;
  t.after(() => { if (original) process.env.LC_APP_EXECUTOR_SOCKET=original; else delete process.env.LC_APP_EXECUTOR_SOCKET; });
  for (const runtime of ["node","python"]) {
    const source = bundle(runtime);
    assert.deepEqual((await call(route,{headers,body:{...body,bundle:source}})).data,{ok:true,code:"ok",passed:2,total:2});
    const mismatch = await call(route,{headers,body:{bundle:source,cases:[read(1)]}});
    assert.deepEqual(mismatch.data,{ok:false,code:"assertion",passed:0,total:1});
  }
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM app_states WHERE project_id=?").bind(thread).first("n"),0);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM app_requests WHERE project_id=?").bind(thread).first("n"),0);
  await db.prepare("UPDATE jobs SET status='cancelled' WHERE id=?").bind(job.id).run();
  await call(route,{headers,body,status:409});
});

test("full-stack versions, conditional publication, isolated data, racing writes and request replay", async t => {
  const {createServer} = await import("node:http");
  const {call} = await fixture(t);
  const socket = "/tmp/lc-backend-" + crypto.randomUUID() + ".sock";
  const previousSocket = process.env.LC_APP_EXECUTOR_SOCKET;
  process.env.LC_APP_EXECUTOR_SOCKET = socket;
  let pause, failProbe = false;
  const server = createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    const {bundle, request, state} = JSON.parse(text);
    const send = value => { res.setHeader("Content-Type","application/json"); res.end(JSON.stringify(value)); };
    assert.equal(req.url, "/execute");
    if (request.path === "/api/health") return send({status: failProbe ? 500 : 404, body: null});
    if (request.method === "GET") return send({status: 200, body: state});
    const held = pause;
    if (held) { pause = null; held.enter(); await held.done; }
    const items = [...(state.items ?? []), request.body];
    send({status: 201, body: {count: items.length, language: bundle.runtime}, state: {items}});
  });
  await new Promise((resolve,reject) => server.once("error",reject).listen(socket,resolve));
  t.after(async () => {
    if (previousSocket === undefined) delete process.env.LC_APP_EXECUTOR_SOCKET; else process.env.LC_APP_EXECUTOR_SOCKET = previousSocket;
    await new Promise(resolve => server.close(resolve));
  });
  const make = (runtime, shared = true) => ({
    format:"lengchuang.web.v1",runtime,files:{
      "index.html":"<h1>页面相同</h1>",
      "lengchuang.json":JSON.stringify({format:"lengchuang.web.v1",runtime,...(shared && {dataAccess:"shared"})}),
      [runtime === "node" ? "server.mjs" : "server.py"]:"fixture backend",
    },
  });
  const source = make("node"), token = crypto.randomUUID();
  const account = (await call("/api/session")).cookie;
  const other = (await call("/api/session")).cookie;
  const imported = (await call("/api/projects/import",{cookie:account,body:{title:"在线簿",bundle:source,requestId:token},status:201})).data.id;
  await call("/api/projects/import",{cookie:account,body:{title:"在线簿",bundle:make("python"),requestId:token},status:409});
  const path = "/api/projects/"+imported, versions = path+"/versions", cloud = "/api/apps/"+imported+"/backend";
  const request = (url, method, body = null, cookie = account, requestId = crypto.randomUUID(), status=200) =>
    call(url, {cookie, body:{method,path:"/api/notes",body,requestId},status});
  const first = (await call(versions,{cookie:account})).data;
  assert.deepEqual(first.bundle,source);
  const one = first.thread.headVersionId;
  const draft = path+"/backend?version="+one;
  await request(draft,"GET",null,other,undefined,404);
  await request(cloud,"GET",null,undefined,undefined,404);
  await request(draft,"POST","draft");
  const branch = (await call(path+"/threads",{cookie:account,status:201,body:{title:"分支",baseVersionId:one,requestId:crypto.randomUUID()}})).data.thread.id;
  assert.deepEqual((await request(draft+"&thread="+branch,"GET")).data.body,{});
  const publish = (version, base, status=200) => call(versions,{cookie:account,body:{action:"publish",version,basePublishedVersionId:base},status});
  await publish(one,null);
  const visitor = (await request(cloud,"GET",null,other)).cookie;
  assert.ok(visitor);
  assert.deepEqual((await request(cloud,"GET",null,visitor)).data.body,{});
  const once = crypto.randomUUID();
  const writes = await Promise.all([request(cloud,"POST","one",visitor,once),request(cloud,"POST","one",visitor,once)]);
  assert.equal(writes[0].data.body.count,1);
  assert.equal(writes[1].data.body.count,1);
  await request(cloud,"POST","different",visitor,once,409);
  await Promise.all(["two","three"].map(value => request(cloud,"POST",value,visitor)));
  assert.deepEqual((await request(cloud,"GET")).data.body.items.sort(),["one","three","two"]);
  const next = structuredClone(source);
  next.files["server.mjs"] += " updated";
  const two = (await call(versions,{cookie:account,body:{action:"save",base:one,bundle:next}})).data.version;
  const conflict = await call(versions,{cookie:account,body:{action:"save",base:one,bundle:make("python")},status:409});
  assert.equal((await call(versions+"?version="+conflict.data.retainedVersionId,{cookie:account})).data.bundle.runtime,"python");
  failProbe = true; await publish(two,one,422); failProbe = false;
  assert.deepEqual((await request(cloud+"?version="+one,"GET",null,visitor)).data.body.items.sort(),["one","three","two"]);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  pause = {enter:entered.resolve, done:release.promise};
  const stale = request(cloud+"?version="+one,"POST","stale",visitor,undefined,409);
  await entered.promise;
  try { await publish(two,one); } finally { release.resolve(); }
  await stale;
  assert.equal((await request(cloud+"?version="+two,"GET",null,visitor)).data.body.items.length,3);
  const restored = (await call(versions,{cookie:account,body:{action:"restore",base:two,version:one}})).data.version;
  await publish(restored,two);
  assert.deepEqual((await call(versions,{cookie:account})).data.bundle,source);
  const personal = make("python",false);
  const privateVersion = (await call(versions,{cookie:account,body:{action:"save",base:restored,bundle:personal}})).data.version;
  await publish(privateVersion,restored);
  await request(cloud,"POST","private",visitor);
  assert.deepEqual((await request(cloud,"GET",null,visitor)).data.body,{items:["private"]});
  assert.deepEqual((await request(cloud,"GET",null,other)).data.body,{});
  const htmlOnly = (await call(versions,{cookie:account,body:{action:"save",base:privateVersion,html:"<p>编辑首页</p>"}})).data;
  assert.ok(htmlOnly.version);
  assert.equal((await call(versions,{cookie:account})).data.bundle.files["server.py"],"fixture backend");
});

test("thread goals preserve the original request, isolate branches and freeze queued handoffs", async t => {
  const {threadGoalCheck} = await import("./thread-goal-check.mjs");
  await threadGoalCheck(t, fixture);
});
