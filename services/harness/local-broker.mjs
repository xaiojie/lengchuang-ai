// Shared control protocol for isolated Linux units and the developer-only local subprocess backend.
import { DatabaseSync } from "node:sqlite";
import { managedOnlyAction } from "./access.mjs";
import { isolatedUnits, unitPost } from "./isolated-units.mjs";
import { spawn } from "node:child_process";
import { proxyEditor, proxyEditorUpgrade } from "./editor-proxy.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { mkdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as portReservation } from "node:net";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { MAX_HANDOFF_BYTES } from "../../shared/web-bundle.mjs";

const settingsDir = process.env.LC_LOCAL_DATA;
const isolated = process.env.LC_RUNTIME_MODE === "isolated";
if (process.env.NODE_ENV === "production" && !isolated) throw Error("Production requires isolated runtime units");
if (!isolated && (!settingsDir || !isAbsolute(settingsDir))) throw Error("请配置生成器的持久化目录 LC_LOCAL_DATA。");
const engine = process.env.LC_AGENT_ENGINE;
if (engine !== undefined && !["dsh", "lc-agent"].includes(engine)) throw Error("Invalid LC_AGENT_ENGINE");
const secret = process.env.DSH_PROJECT_SECRET;
const host = "127.0.0.1";
const port = Number(process.env.LC_BROKER_PORT || 18664);
if (!secret || secret.length < 32) throw Error("请先配置项目服务凭据。");
const tokenFor = id => createHmac("sha256", secret).update("lingchuang-harness:" + id).digest("hex");
const units = isolated && isolatedUnits(process.env.LC_UNIT_CHANNELS, process.env.LC_PLATFORM_ORIGIN, tokenFor);
const brokerState = process.env.LC_BROKER_STATE || settingsDir;
if (!isAbsolute(brokerState || "")) throw Error("An absolute private broker state path is required");
await mkdir(brokerState, { recursive: true, mode: 0o700 });
const ledger = new DatabaseSync(join(brokerState,"cancellations.sqlite"));
ledger.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS cancellations (runtime TEXT, message TEXT, result TEXT, PRIMARY KEY(runtime,message))");
const cancellation = (id, messageId) => ledger.prepare("SELECT result FROM cancellations WHERE runtime=? AND message=?").get(id,messageId);
const rememberCancel = (id, messageId, result) => ledger.prepare("UPDATE cancellations SET result=? WHERE runtime=? AND message=?").run(JSON.stringify(result),id,messageId);
const instances = new Map();
const locks = new Map();
const script = fileURLToPath(new URL("./start.mjs", import.meta.url));
const idleTime = Number(process.env.LC_IDLE_SECONDS || 600) * 1000;
if (!Number.isSafeInteger(idleTime) || idleTime < 1000) throw Error("Invalid idle timeout");
const maxInstances = Number(process.env.LC_MAX_INSTANCES || 4);
if (!Number.isInteger(maxInstances) || maxInstances < 1) throw Error("LC_MAX_INSTANCES must be positive");
const starting = new Set();

async function freePort() {
  const server = portReservation();
  server.listen(0, host);
  await once(server, "listening");
  const selected = server.address().port;
  await new Promise((done) => server.close(done));
  return selected;
}

async function projectInstance(id, token) {
  const old = instances.get(id);
  if (old?.stopping) await old.stopping;
  else if (old) {
    old.touched = Date.now();
    return old;
  }
  if (instances.size + starting.size >= maxInstances) {
    for (const [otherId, entry] of [...instances].sort((a,b) => a[1].touched-b[1].touched)) {
      await releaseIdle(otherId, entry, true).catch(() => {});
      if (instances.size + starting.size < maxInstances) break;
    }
  }
  if (instances.size + starting.size >= maxInstances) throw Object.assign(Error("Generation capacity is in use"), { code: "capacity" });
  starting.add(id);
  try {
    const entry = units ? await bootUnit(id, token) : await bootProject(id, token);
    instances.set(id, entry);
    return entry;
  }
  finally { starting.delete(id); }
}

const post = (entry, action, data, timeout) => unitPost(entry, "/__lingchuang/" + action, data, timeout);
async function healthy(entry, id) {
  try {
    const result = await post(entry, "preview", { projectId: id }, 1200);
    return result.ok;
  } catch { return false; }
}
async function bootUnit(id, token) {
  await units.manager("start", id, token, undefined, engine);
  const entry = await units.attach(id);
  const deadline = Date.now() + 85_000;
  while (Date.now() < deadline) {
    if (await healthy(entry, id)) return entry;
    await delay(200);
  }
  await units.stop(id,"startup_timeout");
  throw Error("runtime startup timed out");
}
async function bootProject(id, token) {
  const projectDir = join(settingsDir, "projects", id);
  const home = join(projectDir, "user");
  await mkdir(home, { recursive: true, mode: 0o700 });
  const selected = await freePort();
  const origin = "http://" + host + ":" + selected;
  const child = spawn(process.execPath, [script], {
    cwd: projectDir,
    stdio: ["ignore", "ignore", "ignore"],
    env: {
      PATH: process.env.PATH,
      LANG: "en_US.UTF-8",
      // Load the packaged native addon in place on hosts with a noexec temporary filesystem.
      NARB_DISABLE_NATIVE_CACHE: "1",
      HOME: home,
      LC_PROJECT_ID: id,
      LC_AGENT_ENGINE: engine, LC_TURN_SECONDS: process.env.LC_TURN_SECONDS,
      LC_PROJECT_TOKEN: token,
      LC_PLATFORM_ORIGIN: process.env.LC_PLATFORM_ORIGIN,
      ...(process.env.LC_EDITOR_PREFIXED === "1" && {
        LC_EDITOR_PATH: "/runtime/" + id + "/", LC_EDITOR_SECURE: process.env.LC_EDITOR_SECURE || "0",
      }),
      LC_PUBLIC_ORIGIN: origin,
      LC_PORT: String(selected),
      LC_WORKSPACE: join(projectDir, "workspace"),
      DSH_HOME: join(projectDir, "state"),
      DSH_TELEMETRY_MODE: "DISABLED",
    },
  });
  const instance = { origin, child, token, touched: Date.now(), inFlight: 0 };
  child.once("exit", () => {
    if (instances.get(id) === instance) instances.delete(id);
  });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error("runtime exited");
    if (await healthy(instance, id)) return instance;
    await delay(170);
  }
  child.kill("SIGTERM");
  throw Error("runtime timed out");
}

const editorId = req => /^\/runtime\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:[/?]|$)/.exec(req.url || "")?.[1];
async function serve(req, res) {
  if (req.url?.startsWith("/runtime/")) {
    if (units && !await units.authorize(req,editorId(req))) return res.writeHead(403,{"Cache-Control":"no-store"}).end();
    const rpc = /^\/runtime\/[^/]+\/api\/([^?]*)/.exec(req.url)?.[1];
    if (units && req.method === "POST" && managedOnlyAction(rpc)) {
      return res.writeHead(403, { "Content-Type":"application/json","Cache-Control":"no-store" })
        .end(JSON.stringify({status:"forbidden",message:"请在棱创 AI 工作台发送需求、选择模型或取消任务。"}));
    }
    return proxyEditor(req, res, instances);
  }
  const match = /^\/__lingchuang\/(managed-handoff|managed-launch|preview|progress|receipt|cancel)$/.exec(req.url || "");
  if (req.method !== "POST" || req.headers.host !== host + ":" + port || !match)
    return res.writeHead(404).end();
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_HANDOFF_BYTES) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return res.writeHead(400).end();
  }
  if (!data || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.projectId))
    return res.writeHead(400).end();
  const id = data.projectId;
  const token = tokenFor(id);
  const auth = Buffer.from(req.headers.authorization || "");
  const expected = Buffer.from("Bearer " + token);
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.writeHead(401).end();
  const action = match[1], messageId = data.messageId;
  const reply = (status, value) => res.writeHead(status, { "Content-Type": "application/json","Cache-Control":"no-store" }).end(JSON.stringify(value));
  const messageScoped = ["cancel","receipt","managed-handoff"].includes(action) || (action === "progress" && messageId !== undefined);
  if (messageScoped && (typeof messageId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(messageId))) return reply(400,{error:"invalid_message"});
  // Persist before any boot/transport await. A late handoff cannot pass a cancellation, even across broker restarts.
  if (action === "cancel") ledger.prepare("INSERT OR IGNORE INTO cancellations(runtime,message) VALUES(?,?)").run(id,messageId);
  const stopped = messageScoped && cancellation(id,messageId);
  if (stopped) {
    if (action === "managed-handoff") return reply(409, { status:"message_cancelled" });
    if (stopped.result) return reply(200,JSON.parse(stopped.result));
  }
  if (action !== "managed-handoff" && !instances.has(id) && !locks.has(id)) {
    const exists = units ? (await units.manager("exists", id)).exists : Boolean(await stat(join(settingsDir, "projects", id, "state")).catch(() => null));
    if (!exists) {
      if (stopped) {
        const result = { accepted:false,state:"cancelled",text:"本轮生成已取消。",html:null };
        rememberCancel(id,messageId,result);
        return reply(200,result);
      }
      return reply(200,action === "receipt" ? { accepted:false,state:"missing" } : action === "preview" ? { html:null } : { state:"idle" });
    }
  }
  const prior = locks.get(id) || Promise.resolve();
  const loading = prior.catch(() => {}).then(() => projectInstance(id, token));
  locks.set(id, loading);
  let instance;
  try {
    instance = await loading;
  } finally {
    if (locks.get(id) === loading) locks.delete(id);
  }
  instance.inFlight++;
  try {
    if (action === "managed-handoff" && cancellation(id,messageId)) return reply(409,{ status:"message_cancelled" });
    // Apply a previously recorded stop before servicing another control after an interrupted request.
    const pending = ledger.prepare("SELECT message FROM cancellations WHERE runtime=? AND result IS NULL").all(id);
    for (const { message } of pending) {
      const result = await post(instance, "cancel", { projectId:id, messageId:message });
      if (!result.ok) throw Error("cancel pending");
      rememberCancel(id,message,await result.json());
    }
    if (stopped) return reply(200,JSON.parse(cancellation(id,messageId).result));
    const response = await post(instance, action, data, 90_000);
    res.writeHead(response.status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (units) await syncUnits().catch(() => {});
    throw error;
  } finally {
    instance.inFlight--;
    instance.touched = Date.now();
  }
}
const server = createServer(
  (req, res) =>
    void serve(req, res).catch(error => {
      if (!res.headersSent && error.code === "capacity") return res.writeHead(429,{ "Content-Type":"application/json", "Cache-Control":"no-store" }).end(JSON.stringify({error:"capacity"}));
      if (!res.headersSent) res.writeHead(503);
      res.end();
    }),
);
const recheck = Number(process.env.LC_AUTH_RECHECK_SECONDS || 15) * 1000;
if (!Number.isSafeInteger(recheck) || recheck < 1000 || recheck > 60000) throw Error("Invalid editor authorization interval");
server.on("upgrade", async (req,socket,head) => {
  socket.on("error", () => socket.destroy());
  if (units) {
    const id = editorId(req);
    if (!await units.authorize(req,id) || socket.destroyed) return socket.destroy();
    let checking = false;
    const timer = setInterval(async () => {
      if (checking) return;
      checking = true;
      try { if (!await units.authorize(req,id)) socket.destroy(); }
      finally { checking=false; }
    },recheck).unref();
    socket.once("close",() => clearInterval(timer));
  }
  proxyEditorUpgrade(req,socket,head,instances);
});
// Same-release workers outlive this broker. Reconnect only to units belonging to this deployment.
async function syncUnits() {
  const ids = new Set((await units.manager("list")).ids);
  for (const [id, entry] of instances) if (!ids.has(id) && !entry.stopping && !starting.has(id)) {
    instances.delete(id); units.detach(id);
  }
  return ids;
}
if (units) {
  for (const id of await syncUnits()) instances.set(id, await units.attach(id));
}
server.listen(port, host);
await once(server, "listening");
console.log("项目生成服务已就绪");
async function releaseIdle(id, entry, reclaim = false) {
  const lastUse = entry.touched;
  if (entry.stopping || entry.inFlight || locks.has(id) || (!reclaim && Date.now() - lastUse <= idleTime)) return;
  const response = await post(entry,"progress",{ projectId:id },3000);
  if (!response.ok || (await response.json()).state !== "idle") return;
  if (instances.get(id) !== entry || entry.touched !== lastUse || entry.inFlight || locks.has(id)) return;
  if (units) {
    entry.stopping = units.stop(id);
  } else {
    entry.stopping = once(entry.child, "exit");
    entry.child.kill("SIGTERM");
  }
  try {
    await entry.stopping;
    if (instances.get(id) === entry) instances.delete(id);
  } finally { delete entry.stopping; }
}
const cleanup = setInterval(async () => {
  if (units) await syncUnits().catch(() => {});
  for (const [id, entry] of instances) void releaseIdle(id, entry).catch(() => {});
}, Math.min(30_000,idleTime)).unref();
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => {
    clearInterval(cleanup);
    server.close();
    for (const [id,entry] of instances) {
      if (units) units.detach(id);
      else entry.child.kill("SIGTERM");
    }
    process.exit(0);
  });
