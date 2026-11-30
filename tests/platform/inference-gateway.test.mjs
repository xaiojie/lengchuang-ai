import assert from "node:assert/strict";
import { createCipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Load the real route, auth, project-key decryption and SQL. Only the connection
// and provider network are replaced. No shared database or provider keys are used.
const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root, entryPoints: ["lib/platform/inference.ts"], platform: "node", format: "esm",
  bundle: true, write: false, plugins: [{
    name: "test-connection", setup(builder) {
      builder.onResolve({ filter: /^@\/db$/ }, () => ({ path: "db", namespace: "inference-test" }));
      builder.onLoad({ filter: /.*/, namespace: "inference-test" }, () => ({
        contents: 'export const getDb = () => globalThis[Symbol.for("inference-test-db")];',
      }));
    },
  }],
});
const { inference } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));

test("gateway chooses the actual job or native model, fixes upstream addresses and records every forwarded call", async t => {
  const db = new DatabaseSync(":memory:");
  const fixture = Symbol.for("inference-test-db");
  globalThis[fixture] = {
    prepare: sql => ({ bind: (...params) => ({
      first: async () => db.prepare(sql).get(...params) ?? null,
      run: async () => db.prepare(sql).run(...params),
    }) }),
  };
  t.after(() => { db.close(); delete globalThis[fixture]; });
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, provider TEXT, model TEXT, reasoning_effort TEXT);
    CREATE TABLE project_threads (id TEXT PRIMARY KEY, project_id TEXT, provider TEXT, model TEXT, reasoning_effort TEXT);
    CREATE TABLE owners (id TEXT PRIMARY KEY, account_id TEXT);
    CREATE TABLE model_keys (identity TEXT, provider TEXT, encrypted TEXT);
    CREATE TABLE jobs (seq INTEGER PRIMARY KEY, id TEXT, project_id TEXT, thread_id TEXT, message_id TEXT, provider TEXT, model TEXT, reasoning_effort TEXT, status TEXT, created_at TEXT DEFAULT '2026-11-20T00:00:00.000Z');
    CREATE TABLE messages (id TEXT PRIMARY KEY, project_id TEXT, role TEXT);
    CREATE TABLE model_usage (id TEXT PRIMARY KEY, project_id TEXT, thread_id TEXT, job_id TEXT, provider TEXT, model TEXT, key_source TEXT,
      status TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT,
      upstream_status INTEGER, failure_kind TEXT, pricing_state TEXT, rate_snapshot TEXT, cost_cny TEXT);
  `);
  const id = randomUUID(), secret = randomBytes(32).toString("hex");
  const token = createHmac("sha256", createHmac("sha256", secret).update("lingchuang-harness:" + id).digest("hex"))
    .update("lingchuang-inference/v1").digest("hex");
  const routes = [
    ["deepseek", "deepseek-flash", "DEEPSEEK_API_KEY", "https://api.deepseek.com/anthropic/v1/messages"],
    ["openai", "gpt-4.1-mini", "OPENAI_API_KEY", "https://api.openai.com/v1/chat/completions"],
    ["moonshotai", "kimi-k2.5", "MOONSHOT_API_KEY", "https://api.moonshot.cn/v1/chat/completions"],
    ["zai", "glm-4.7", "ZHIPU_API_KEY", "https://open.bigmodel.cn/api/paas/v4/chat/completions"],
  ];
  const rates = JSON.stringify({"deepseek/deepseek-flash": {input: 2, output: 5, cacheRead: 0.5, cacheWrite: 4},
    "openai/gpt-4.1-mini": {input: 2, output: 5}});
  const env = { DSH_PROJECT_SECRET: secret, LC_MODEL_PRICING_CNY: rates, LC_QUEUE_SINCE: "2026-11-01T00:00:00.000Z", ...Object.fromEntries(routes.map(([, , name]) => [name, randomUUID()])) };
  const original = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(original)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  db.prepare("INSERT INTO owners VALUES ('owner','account')").run();
  db.prepare("INSERT INTO projects VALUES (?,'owner','deepseek','deepseek-flash','low')").run(id);

  const personalKey = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update("lc/account-keys/v1/" + secret).digest(), iv);
  cipher.setAAD(Buffer.from("account:openai"));
  const encrypted = Buffer.concat([cipher.update(personalKey), cipher.final(), cipher.getAuthTag()]);
  db.prepare("INSERT INTO model_keys VALUES ('account','openai',?)").run("v2." + iv.toString("base64") + "." + encrypted.toString("base64"));
  const ask = (provider, body, marked, bearer = token) => inference(new Request("https://test.invalid/inference", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer,
      ...(marked && provider !== "deepseek" && { "x-lingchuang-turn": marked }) },
    body: JSON.stringify({ ...body, ...(marked && provider === "deepseek" && { lingchuang_turn: marked }) }),
  }), id, provider);
  let expected, network = "ok";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url);
    const body = JSON.parse(options.body);
    assert.equal(url, expected.url);
    assert.equal(options.redirect, "manual");
    assert.ok(options.headers.get("authorization") === "Bearer " + expected.key, "gateway used an incorrect provider credential");
    assert.ok(!options.headers.has("x-lingchuang-turn") && !Object.hasOwn(body, "lingchuang_turn"));
    assert.equal(body.model, expected.model);
    const pending = db.prepare("SELECT status, pricing_state, cost_cny FROM model_usage ORDER BY rowid DESC LIMIT 1").get();
    assert.deepEqual([pending.status,pending.pricing_state,pending.cost_cny], ["pending","pending",null]);
    if (expected.responsesEffort) {
      assert.deepEqual(body.reasoning, {effort:expected.responsesEffort});
      assert.equal(body.store, false);
      assert.ok(!Object.hasOwn(body,"reasoning_effort"));
      return Response.json({object:"response",status:"completed",output:[{type:"message",content:[{type:"output_text",text:"ok"}]}],
        usage:{input_tokens:24,output_tokens:7,input_tokens_details:{cached_tokens:8}}});
    }
    if (typeof network === "function") return network();
    if (network === "error") throw Error("fixture transport failed");
    if (network === "quota") return Response.json({ error: "fixture rejected", usage: { prompt_tokens: 3 } }, { status: 429 });
    if (network === "refusal" || network === "zero-refusal") {
      const usage = {prompt_tokens: network === "refusal" ? 4 : 0, completion_tokens: 0};
      return new Response('data: {"choices":[{"finish_reason":"content_filter"}]}\n\ndata: ' +
        JSON.stringify({choices: [], usage}) + '\n\ndata: [DONE]\n\n', {headers: {"Content-Type": "text/event-stream"}});
    }
    if (expected.provider === "deepseek") {
      assert.deepEqual(body.thinking, {type:"enabled"});
      assert.deepEqual(body.output_config, {effort:"max"});
      return Response.json({ type: "message", usage: { input_tokens: 15, output_tokens: 1, cache_read_input_tokens: 6, cache_creation_input_tokens: 0 } });
    }
    assert.equal(body.stream_options.include_usage, true);
    return new Response('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":15,"completion_tokens":1}}\n\ndata: [DONE]\n\n',
      { headers: { "Content-Type": "text/event-stream" } });
  });
  async function verifyError(response, status, inferenceCode, upstreamStatus) {
    assert.equal(response.status, status);
    const payload = await response.json();
    assert.deepEqual(Object.keys(payload).sort(), upstreamStatus === undefined
      ? ["error", "inferenceCode"] : ["error", "inferenceCode", "upstreamStatus"]);
    assert.equal(payload.inferenceCode, inferenceCode);
    assert.equal(payload.upstreamStatus, upstreamStatus);
    assert.doesNotMatch(payload.error, /private-fixture/);
  }
  await verifyError(await ask("deepseek", {}, null, "bad"), 403, "platform_auth");
  await verifyError(await ask("unexpected", {}), 404, "platform_request");
  await verifyError(await ask("deepseek", { model: "deepseek-v4-pro" }), 409, "platform_conflict");
  await verifyError(await ask("deepseek", { stream: "private-fixture" }), 400, "platform_request");
  await verifyError(await ask("deepseek", { message: "x".repeat(4 * 1024 * 1024) }), 413, "platform_context");
  assert.equal(calls.length, 0);
  for (const [provider, model, keyEnv, url] of routes) {
    const jobId = randomUUID(), messageId = randomUUID();
    db.prepare("INSERT INTO jobs(id,project_id,message_id,provider,model,reasoning_effort,status) VALUES(?,?,?,?,?,?,'running')")
      .run(jobId, id, messageId, provider, model, provider === "deepseek" ? "max" : null);
    expected = { provider, model, url, key: provider === "openai" ? personalKey : env[keyEnv] };
    const body = { stream: provider !== "deepseek", model, ...(provider === "deepseek" && {thinking:{type:"disabled"}, output_config:{effort:"low"}}), messages: [{ role: "user", content: "fixture" }] };
    const before = calls.length;
    await verifyError(await ask(provider, body, randomUUID()), 409, "platform_conflict");
    assert.equal((await ask(provider, { ...body, model: "other" }, messageId)).status, 409);
    assert.equal(calls.length, before);
    const response = await ask(provider, body, messageId);
    assert.equal(response.status, 200);
    // This stream settles after both the job and the live tariff have changed.
    if (provider === "openai") {
      db.prepare("UPDATE jobs SET status='ready' WHERE id=?").run(jobId);
      process.env.LC_MODEL_PRICING_CNY = "{}";
    }
    await response.arrayBuffer();
    const saved = db.prepare("SELECT * FROM model_usage WHERE job_id=?").get(jobId);
    process.env.LC_MODEL_PRICING_CNY = rates;
    assert.equal(saved.key_source, provider === "openai" ? "personal" : "platform");
    assert.deepEqual([saved.provider, saved.model, saved.input_tokens, saved.output_tokens, saved.status], [provider, model, 15, 1, "success"]);
    const amount = provider === "openai" ? "0.000035" : provider === "deepseek" ? "0.000038" : null;
    assert.deepEqual([saved.pricing_state, saved.cost_cny], [amount ? "priced" : "unpriced", amount]);
    if (amount) assert.equal(JSON.parse(saved.rate_snapshot).input, "2");
    db.prepare("UPDATE jobs SET status='ready' WHERE id=?").run(jobId);
  }
  // A queued preference and an unsent failure must not select the native editor's model.
  db.prepare("UPDATE projects SET provider='openai',model='gpt-4.1-mini' WHERE id=?").run(id);
  db.prepare("INSERT INTO jobs(id,project_id,provider,model,status) VALUES(?,?,'openai','gpt-4.1-mini','failed')").run(randomUUID(), id);
  const native = () => ask("zai", { stream: true }, "native");
  const legacyMessage = randomUUID();
  db.prepare("INSERT INTO jobs(id,project_id,message_id,provider,model,status,created_at) VALUES(?,?,?,'openai','gpt-4.1-mini','running','2026-10-31T23:59:59.999Z')")
    .run(randomUUID(), id, legacyMessage);
  assert.equal((await ask("openai", { model: "gpt-4.1-mini" }, legacyMessage)).status, 409);
  const intervening = randomUUID();
  db.prepare("INSERT INTO jobs(id,project_id,provider,model,status) VALUES(?,?,'openai','gpt-4.1-mini','running')").run(intervening, id);
  const attempted = native();
  await new Promise(resolve => setTimeout(resolve, 20));
  db.prepare("UPDATE jobs SET status='queued' WHERE id=?").run(intervening);
  const continued = await attempted;
  assert.equal(continued.status, 200);
  await continued.text();
  network = "error";
  await verifyError(await native(), 502, "upstream_network", null);
  network = "quota";
  await verifyError(await native(), 429, "upstream_rate_limit", 429);
  const nativeUsage = db.prepare("SELECT status, input_tokens FROM model_usage WHERE job_id IS NULL ORDER BY rowid").all();
  assert.deepEqual(nativeUsage.map(row => [row.status, row.input_tokens]), [["success", 15], ["failure", null], ["failure", 3]]);
  assert.deepEqual(db.prepare("SELECT failure_kind AS kind,upstream_status AS status FROM model_usage WHERE status='failure' ORDER BY rowid").all().map(r=>[r.kind,r.status]), [["network",null],["rate_limit",429]]);
  assert.ok(db.prepare("SELECT cost_cny,pricing_state FROM model_usage WHERE status='failure'").all().every(r=>r.cost_cny === null && r.pricing_state === "incomplete"));
  // A sibling has its own scoped credential, pinned model and accounting within the parent project.
  const branchId=randomUUID(),branchJob=randomUUID(),branchMessage=randomUUID();
  db.prepare("INSERT INTO project_threads VALUES (?,?,?,?,null)").run(branchId,id,"openai","gpt-4.1-mini");
  db.prepare("INSERT INTO jobs(id,project_id,thread_id,message_id,provider,model,status) VALUES(?,?,?,?,?,?,'running')")
    .run(branchJob,id,branchId,branchMessage,"openai","gpt-4.1-mini");
  const branchToken=createHmac("sha256", createHmac("sha256",secret).update("lingchuang-harness:"+branchId).digest("hex"))
    .update("lingchuang-inference/v1").digest("hex");
  const sibling = bearer => inference(new Request("https://test.invalid/inference",{method:"POST",headers:{
    Authorization:"Bearer "+bearer,"Content-Type":"application/json","x-lingchuang-turn":branchMessage
  },body:JSON.stringify({model:"gpt-4.1-mini",stream:true})}),branchId,"openai");
  assert.equal((await sibling(token)).status,403);
  network="ok";
  expected={provider:"openai",model:"gpt-4.1-mini",url:routes[1][3],key:personalKey};
  const switched=await sibling(branchToken);assert.equal(switched.status,200);await switched.text();
  const recorded=db.prepare("SELECT project_id,thread_id,key_source FROM model_usage WHERE job_id=?").get(branchJob);
  assert.deepEqual([recorded.project_id,recorded.thread_id,recorded.key_source],[id,branchId,"personal"]);
  const modern = {model:"gpt-6.2-sol", messageId:randomUUID(), jobId:randomUUID()};
  db.prepare("UPDATE jobs SET status='ready' WHERE id=?").run(branchJob);
  db.prepare(`INSERT INTO jobs(id,project_id,thread_id,message_id,provider,model,reasoning_effort,status)
    VALUES(?,?,?,?,'openai',?,'xhigh','running')`).run(modern.jobId,id,branchId,modern.messageId,modern.model);
  const modernRequest = () => new Request("https://test.invalid/inference",{method:"POST", headers:{
    Authorization:"Bearer "+branchToken, "Content-Type":"application/json", "x-lingchuang-turn":modern.messageId
  }, body:JSON.stringify({model:modern.model,input:"fixture",reasoning:{effort:"none"},reasoning_effort:"low"})});
  const beforeResponses=calls.length, previousExpected=expected;
  await verifyError(await inference(modernRequest(),branchId,"openai"),400,"platform_request");
  assert.equal(calls.length,beforeResponses);
  expected={provider:"openai",model:modern.model,url:"https://api.openai.com/v1/responses",key:personalKey,responsesEffort:"xhigh"};
  const modernReply=await inference(modernRequest(),branchId,"openai","responses");
  assert.equal(modernReply.status,200);
  await modernReply.text();
  const modernUsage=db.prepare("SELECT job_id,model,status,input_tokens,output_tokens,cache_read_tokens FROM model_usage WHERE job_id=?").get(modern.jobId);
  assert.deepEqual({...modernUsage},{job_id:modern.jobId,model:modern.model,status:"success",input_tokens:24,output_tokens:7,cache_read_tokens:8});
  expected=previousExpected;
  db.prepare("UPDATE jobs SET status='ready' WHERE id=?").run(modern.jobId);
  db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(branchJob);
  const mode=process.env.LC_REQUIRE_JOB_INFERENCE;
  t.after(()=> {if(mode===undefined) delete process.env.LC_REQUIRE_JOB_INFERENCE;else process.env.LC_REQUIRE_JOB_INFERENCE=mode;});
  process.env.LC_REQUIRE_JOB_INFERENCE="1";
  const beforeRestricted=calls.length;
  assert.equal((await native()).status,403);
  assert.equal((await ask("zai",{stream:true})).status,403);
  assert.equal(calls.length,beforeRestricted);
  const tracked=await sibling(branchToken);assert.equal(tracked.status,200);await tracked.text();
  for (const [outcome, state, amount] of [["refusal","priced","0.000008"],["zero-refusal","incomplete",null]]) {
    network=outcome;
    await (await sibling(branchToken)).text();
    const final=db.prepare("SELECT status,pricing_state,cost_cny FROM model_usage WHERE job_id=? ORDER BY rowid DESC LIMIT 1").get(branchJob);
    assert.deepEqual([final.status,final.pricing_state,final.cost_cny],["failure",state,amount]);
  }
  for (const [http, error, status, code, kind] of [
    [401, {}, 401, "upstream_credentials", "credentials"],
    [403, {}, 403, "upstream_credentials", "credentials"],
    [402, {}, 402, "upstream_credit", "credit"],
    [429, { code: "insufficient_quota" }, 429, "upstream_credit", "credit"],
    [500, {}, 502, "upstream_unavailable", "provider"],
    [503, {}, 502, "upstream_unavailable", "provider"],
    [413, {}, 413, "upstream_context", "provider"],
    [400, { code: "context_length_exceeded" }, 400, "upstream_context", "provider"],
    [400, { type: "request_too_large" }, 400, "upstream_context", "provider"],
    [400, { type: "invalid_request_error", message: "context_length_exceeded" }, 400, "upstream_response", "provider"],
    [400, {}, 400, "upstream_response", "provider"],
    [200, { type: "authentication_error" }, 502, "upstream_credentials", "credentials"],
    [200, { code: "private-fixture" }, 502, "upstream_response", "response"],
  ]) {
    network = () => Response.json({ error: { message: "private-fixture: secret user content", ...error },
      inferenceCode: "upstream_credit" }, { status: http });
    await verifyError(await sibling(branchToken), status, code, http);
    const usage = db.prepare("SELECT failure_kind,upstream_status FROM model_usage ORDER BY rowid DESC LIMIT 1").get();
    assert.deepEqual([usage.failure_kind, usage.upstream_status], [kind, http]);
  }
  network = () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error("private-fixture: broken provider stream")); },
  }), { headers: { "Content-Type": "application/json" } });
  await verifyError(await sibling(branchToken), 502, "upstream_network", 200);

  network = () => new Response('event: error\ndata: {"type":"error","error":{"type":"rate_limit_error"}}\n\n',
    { headers: { "Content-Type": "text/event-stream" } });
  assert.match(await (await sibling(branchToken)).text(), /rate_limit_error/);
  assert.equal(db.prepare("SELECT failure_kind FROM model_usage ORDER BY rowid DESC LIMIT 1").get().failure_kind, "rate_limit");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM model_usage").get().n, calls.length);

  // If the call reached the provider but metering cannot settle, its status
  // stays pending. A database error must not claim a supplier credential failure.
  db.exec("CREATE TRIGGER broken_meter BEFORE UPDATE ON model_usage BEGIN SELECT RAISE(ABORT, 'private-fixture: storage failure'); END");
  network = () => Response.json({ error: { type: "authentication_error" } }, { status: 401 });
  await verifyError(await sibling(branchToken), 500, "platform_unavailable");
  assert.equal(db.prepare("SELECT status FROM model_usage ORDER BY rowid DESC LIMIT 1").get().status, "pending");

  const beforeDbFailure = calls.length;
  db.exec("DROP TABLE model_keys");
  await verifyError(await sibling(branchToken), 500, "platform_unavailable");
  assert.equal(calls.length, beforeDbFailure);
});
