// Local equivalent of the per-project HTTPS routing used by the hosted service.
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

const settingsDir = process.env.LC_LOCAL_DATA;
if (!settingsDir || !isAbsolute(settingsDir)) throw Error("请配置服务器上生成器的持久化目录 LC_LOCAL_DATA。");
const secret = process.env.DSH_PROJECT_SECRET;
const host = "127.0.0.1";
const port = Number(process.env.LC_BROKER_PORT || 18664);
if (!secret || secret.length < 32) throw Error("请先配置项目服务凭据。");
const instances = new Map();
const locks = new Map();
const script = fileURLToPath(new URL("./start.mjs", import.meta.url));
const idleTime = 10 * 60_000;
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
  if (instances.size + starting.size >= maxInstances) throw Error("Generation capacity is in use");
  starting.add(id);
  try { return await bootProject(id, token); }
  finally { starting.delete(id); }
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
    try {
      const res = await fetch(origin + "/__lingchuang/preview", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: id }),
        signal: AbortSignal.timeout(1000),
      });
      await res.arrayBuffer();
      if (res.ok) {
        instances.set(id, instance);
        return instance;
      }
    } catch {}
    await delay(170);
  }
  child.kill("SIGTERM");
  throw Error("runtime timed out");
}

async function serve(req, res) {
  if (req.url?.startsWith("/runtime/")) return proxyEditor(req, res, instances);
  const match = /^\/__lingchuang\/(managed-handoff|managed-launch|preview|progress)$/.exec(req.url || "");
  if (req.method !== "POST" || req.headers.host !== host + ":" + port || !match)
    return res.writeHead(404).end();
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 1100000) return res.writeHead(413).end();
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
  const token = createHmac("sha256", secret)
    .update("lingchuang-harness:" + id)
    .digest("hex");
  const auth = Buffer.from(req.headers.authorization || "");
  const expected = Buffer.from("Bearer " + token);
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.writeHead(401).end();
  const action = match[1];
  if (
    action !== "managed-handoff" &&
    !instances.has(id) &&
    !locks.has(id) &&
    !(await stat(join(settingsDir, "projects", id, "state")).catch(() => null))
  ) {
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(action === "preview" ? { html: null } : { state: "idle" }));
    return;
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
    const response = await fetch(instance.origin + req.url, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    res.writeHead(response.status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(Buffer.from(await response.arrayBuffer()));
  } finally {
    instance.inFlight--;
    instance.touched = Date.now();
  }
}
const server = createServer(
  (req, res) =>
    void serve(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(503);
      res.end();
    }),
);
server.on("upgrade", (req,socket,head) => proxyEditorUpgrade(req,socket,head,instances));
server.listen(port, host);
await once(server, "listening");
console.log("项目生成服务已就绪");
async function releaseIdle(id, entry, reclaim = false) {
  const lastUse = entry.touched;
  if (entry.stopping || entry.inFlight || locks.has(id) || (!reclaim && Date.now() - lastUse <= idleTime)) return;
  const response = await fetch(entry.origin + "/__lingchuang/progress", {
    method: "POST", headers: { Authorization: "Bearer " + entry.token, "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: id }), signal: AbortSignal.timeout(3000),
  });
  if (!response.ok || (await response.json()).state !== "idle") return;
  if (instances.get(id) !== entry || entry.touched !== lastUse || entry.inFlight || locks.has(id)) return;
  entry.stopping = once(entry.child, "exit");
  entry.child.kill("SIGTERM");
  await entry.stopping;
}
const cleanup = setInterval(() => {
  for (const [id, entry] of instances) void releaseIdle(id, entry).catch(() => {});
}, 60_000).unref();
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => {
    clearInterval(cleanup);
    server.close();
    for (const entry of instances.values()) entry.child.kill("SIGTERM");
    process.exit(0);
  });
