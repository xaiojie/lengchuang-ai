// Runs in an offline coordinator with only fresh fixture mounts. The broker,
// manager, guest, official Harness write tool and inference gateways are real.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { isolatedUnits, unitPost } from "/opt/lingchuang/isolated-units.mjs";

const ids = process.argv.slice(2);
assert.ok([1, 2].includes(ids.length) && new Set(ids).size === ids.length);
const credentials = randomBytes(32).toString("hex");
const sign = (secret, value) => createHmac("sha256", secret).update(value).digest("hex");
const tokenFor = id => sign(credentials, "lingchuang-harness:" + id);
const projects = ids.map(id => ({
  id, token: tokenFor(id), gatewayKey: sign(tokenFor(id), "lingchuang-inference/v1"),
  nonce: randomUUID(), message: randomUUID(), refused: randomUUID(),
  before: "<h1>boot fixture " + id + "</h1>", after: "<h1>write fixture " + randomUUID() + "</h1>",
  gatewayCalls: 0, modelCalls: 0,
}));
const parallel = projects.length === 2;
const upstreamErrors = [];
let broker;
const releaseWrites = Promise.withResolvers();
const lifetime = setTimeout(() => { console.error("VM fixture deadline exceeded."); process.exit(1); }, 340_000);

function frames(block) {
  const events = [
    {type:"message_start", message:{role:"assistant",usage:{input_tokens:2}}},
    {type:"content_block_start",index:0,content_block:block}, {type:"content_block_stop",index:0},
    {type:"message_delta",delta:{stop_reason:block.type === "tool_use" ? "tool_use" : "end_turn"},usage:{output_tokens:2}},
    {type:"message_stop"},
  ];
  return events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join("");
}

const model = createServer(async (req, res) => {
  try {
    const project = projects.find(p => req.url.startsWith("/api/inference/" + p.id + "/"));
    assert.ok(parallel && project, "unexpected fixture upstream route");
    assert.equal(req.method, "POST");
    const bearer = req.headers["x-api-key"] || req.headers.authorization?.slice(7);
    assert.ok(bearer === project.gatewayKey, "wrong project key reached fixture upstream");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === "/api/inference/" + project.id + "/check") {
      assert.deepEqual(body, {nonce:project.nonce});
      project.gatewayCalls++;
      res.writeHead(200, {"Content-Type":"application/json"}).end(JSON.stringify({id:project.id,nonce:body.nonce}));
      return;
    }
    assert.equal(req.url, "/api/inference/" + project.id + "/v1/messages");
    assert.equal(body.model, "deepseek-flash");
    assert.equal(body.lingchuang_turn, project.message);
    assert.equal(body.stream, true);
    const step = ++project.modelCalls;
    assert.ok(step <= 2, "unexpected model call after completion");
    if (step === 1) await releaseWrites.promise;
    else assert.ok(body.messages.at(-1).content.some(item => item.type === "tool_result" && !item.is_error), "write tool failed");
    const block = step === 1
      ? {type:"tool_use", id:"call_fixture_write", name:"write", input:{file_path:"index.html",content:project.after}}
      : {type:"text", text:"Fixture page saved."};
    res.writeHead(200, {"Content-Type":"text/event-stream"}).end(frames(block));
  } catch (error) {
    upstreamErrors.push(error.message);
    res.writeHead(400).end();
  }
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
async function until(label, predicate, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (broker.exitCode !== null || broker.signalCode) throw Error("Private broker exited during " + label);
    if (upstreamErrors.length) throw Error(upstreamErrors[0]);
    if (await predicate()) return;
    await delay(200);
  }
  throw Error(label + " timed out");
}

const platform = await listen(model);
const reservation = createServer();
const origin = await listen(reservation);
await new Promise(done => reservation.close(done));
process.env.LC_SITE_ORIGIN = origin;
const units = isolatedUnits("/channels", platform, tokenFor);
async function brokerPost(project, action, body = {}) {
  const response = await fetch(origin + "/__lingchuang/" + action, {
    method:"POST", signal:AbortSignal.timeout(120_000),
    headers:{Authorization:"Bearer " + project.token,"Content-Type":"application/json"},
    body:JSON.stringify({projectId:project.id,...body}),
  });
  assert.equal(response.status, 200, "broker " + action + " returned HTTP " + response.status);
  return response.json();
}
function guestPost(project, action, body = {}, token = project.token) {
  const entry = {origin:"http://127.0.0.1:3080", socketPath:"/channels/" + project.id + "/unit/control.sock", token};
  return unitPost(entry, "/__lingchuang/" + action, {projectId:project.id,...body}, 5000);
}
function gatewayPost(project, token) {
  const entry = {origin:platform, socketPath:"/channels/" + project.id + "/gate/inference.sock", token};
  return unitPost(entry, "/api/inference/" + project.id + "/check", {nonce:project.nonce}, 5000);
}

async function start(project, other) {
  // A pre-existing private fixture forces the broker to boot the guest. An
  // unprovisioned project can legitimately return a synthetic idle response.
  const started = Date.now();
  assert.deepEqual(await brokerPost(project, "preview"), {html:project.before});
  const progress = await guestPost(project, "progress");
  assert.equal(progress.status, 200);
  assert.deepEqual(await progress.json(), {state:"idle",turnActive:false});
  const wrongProject = await guestPost(project, "preview", {projectId:randomUUID()});
  assert.equal(wrongProject.status, 409);
  assert.deepEqual(await wrongProject.json(), {status:"incorrect_project"});
  console.log("unit_" + (projects.indexOf(project) + 1) + "_authenticated_start_ms " + (Date.now() - started));
  if (!other) return;

  const accepted = await gatewayPost(project, project.gatewayKey);
  assert.equal(accepted.status, 200, "valid inference credential did not reach the private upstream");
  assert.deepEqual(await accepted.json(), {id:project.id,nonce:project.nonce});
  const denied = await gatewayPost(project, other.gatewayKey);
  assert.equal(denied.status, 401, "another project's inference credential was accepted");
  assert.equal(project.gatewayCalls, 1, "a refused request reached the upstream");

  for (const [action, body] of [["preview", {}], ["managed-handoff", {messageId:project.refused,prompt:"Write the fixture page."}]]) {
    const refused = await guestPost(project, action, body, other.token);
    assert.equal(refused.status, 401, "another project's guest credential was accepted for " + action);
    assert.deepEqual(await refused.json(), {status:"unauthorized"});
  }
  assert.deepEqual(await brokerPost(project, "receipt", {messageId:project.refused}), {accepted:false,state:"missing"});
  assert.deepEqual(await brokerPost(project, "preview"), {html:project.before});
  const receipt = await brokerPost(project, "managed-handoff", {
    messageId:project.message,prompt:"Write the fixture page.",provider:"deepseek",model:"deepseek-flash",
  });
  assert.equal(receipt.status, "accepted");
  assert.equal(receipt.sessionId, "session-" + project.id);
}

try {
  broker = spawn(process.execPath, ["/opt/lingchuang/local-broker.mjs"], {
    stdio:["ignore","inherit","inherit"], env:{...process.env,
      LC_RUNTIME_MODE:"isolated", LC_UNIT_CHANNELS:"/channels", LC_BROKER_STATE:"/fixture",
      LC_PLATFORM_ORIGIN:platform, LC_SITE_ORIGIN:origin, LC_BROKER_PORT:new URL(origin).port,
      DSH_PROJECT_SECRET:credentials, LC_IDLE_SECONDS:"12", LC_MAX_INSTANCES:String(projects.length),
    },
  });
  await until("broker startup", async () => {
    try { return (await fetch(origin, {signal:AbortSignal.timeout(1000)})).status === 404; }
    catch { return false; }
  }, 15_000);
  await Promise.all(projects.map((project, index) => start(project, projects[1 - index])));
  if (parallel) await until("two simultaneous guest inferences", () => projects.every(p => p.modelCalls === 1), 70_000);
  const active = (await units.manager("list")).ids;
  assert.deepEqual([...active].sort(), [...ids].sort());
  await writeFile("/fixture/ready", "ready\n");
  await until("live host inspection", async () => {
    try { await access("/fixture/measured"); return true; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    // Keep a finished read-only fixture live during a slow host inspection.
    if (!parallel) assert.equal((await brokerPost(projects[0], "progress")).state, "idle");
    return false;
  }, 60_000);
  releaseWrites.resolve();
  if (parallel) {
    await Promise.all(projects.map(async (project, index) => {
      await until("guest write receipt", async () => {
        const result = await brokerPost(project, "receipt", {messageId:project.message});
        assert.ok(!["failed","cancelled","missing"].includes(result.state), "fixture write ended in " + result.state);
        if (result.state !== "ready") return false;
        assert.equal(result.accepted, true);
        assert.equal(result.html, project.after);
        return true;
      }, 70_000);
      assert.equal(project.modelCalls, 2);
      assert.deepEqual(await brokerPost(project, "receipt", {messageId:projects[1 - index].message}), {accepted:false,state:"missing"});
    }));
    // Re-read both disks after both writes have finished.
    for (const project of projects) assert.deepEqual(await brokerPost(project, "preview"), {html:project.after});
    console.log("Both private inference routes accepted their own credential and rejected the other. Both DSH guests wrote and read their own distinct marker.");
  }
  for (const [index, project] of projects.entries()) {
    await writeFile("/fixture/expected-" + (index + 1), parallel ? project.after : project.before);
  }
  await until("broker idle collection", async () => (await units.manager("list")).ids.length === 0, 55_000);
  assert.deepEqual(upstreamErrors, []);
  console.log("Authenticated guest preview and progress, project identity, and automatic idle collection passed.");
} finally {
  releaseWrites.resolve();
  clearTimeout(lifetime);
  if (broker && broker.exitCode === null && !broker.signalCode) {
    const exited = once(broker, "exit");
    broker.kill("SIGTERM");
    await exited;
  }
  model.closeAllConnections();
  await new Promise(done => model.close(done));
}
