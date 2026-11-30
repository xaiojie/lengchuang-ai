import { createHmac, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { chmod, unlink } from "node:fs/promises";
import { createServer, request } from "node:http";
import { request as requestHttps } from "node:https";
import { createConnection } from "node:net";
import { join } from "node:path";

const origin = "http://127.0.0.1:3080";
const safeEqual = (a, b) => typeof a === "string" && a.length === b.length && /^[a-f0-9]+$/.test(a) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function unitPost(entry, path, body, milliseconds = 30000) {
  return new Promise((resolve, reject) => {
    const upstream = request(entry.origin, {
      socketPath: entry.socketPath, path, method: "POST", signal: AbortSignal.timeout(milliseconds),
      headers: { Authorization: "Bearer " + entry.token, "Content-Type": "application/json" },
    }, res => {
      const chunks = [];
      let size = 0;
      res.on("error", reject);
      res.on("data", chunk => {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) upstream.destroy(Error("unit response exceeds limit"));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, { status: res.statusCode })));
    });
    upstream.on("error", reject);
    upstream.end(JSON.stringify(body));
  });
}

export function isolatedUnits(channelRoot, platformUrl, tokenFor) {
  const target = new URL(platformUrl);
  if (target.origin !== platformUrl || target.username || target.password ||
      (target.protocol !== "https:" && !(target.protocol === "http:" && target.hostname === "127.0.0.1")))
    throw Error("Invalid inference gateway origin");
  const site = new URL(process.env.LC_SITE_ORIGIN);
  if (site.origin !== process.env.LC_SITE_ORIGIN || (site.protocol !== "https:" && !(site.protocol === "http:" && site.hostname === "127.0.0.1")))
    throw Error("Invalid frontend origin");
  const cookieName = site.protocol === "https:" ? "__Host-lengchuang" : "lengchuang";
  function authorize(req, id) {
    if (!id || req.headers.host !== site.host) return false;
    const values = (req.headers.cookie || "").split(";").map(part => part.trim()).filter(part => part.startsWith(cookieName + "="));
    if (values.length !== 1 || !/^[a-f0-9]{64}$/.test(values[0].slice(cookieName.length+1))) return false;
    return new Promise(resolve => {
      const send = target.protocol === "https:" ? requestHttps : request;
      const check = send(target, { path:"/api/runtime-access/"+id, method:"GET", signal:AbortSignal.timeout(3500), headers:{
        Host:site.host, "X-Forwarded-Host":site.host, "X-Forwarded-Proto":site.protocol.slice(0,-1), Cookie:values[0],
      } }, response => { response.resume(); resolve(response.statusCode === 204); });
      check.on("error",() => resolve(false)); check.end();
    });
  }
  const gateways = new Map();
  function manager(action, id, token, reason, engine) {
    return new Promise((resolve, reject) => {
      const stream = createConnection(join(channelRoot, "manager.sock"));
      const timer = setTimeout(() => stream.destroy(Error("unit manager timeout")), 65_000).unref();
      let response = "";
      stream.setEncoding("utf8");
      stream.once("connect", () => stream.write(JSON.stringify({ action, id, token, reason, engine }) + "\n"));
      stream.on("error", reject);
      stream.on("close", () => { clearTimeout(timer); if (!response.endsWith("\n")) reject(Error("unit manager disconnected")); });
      stream.on("data", part => {
        response += part;
        if (response.length > 4096) return stream.destroy(Error("invalid manager reply"));
        if (!response.endsWith("\n")) return;
        stream.end();
        try {
          const result = JSON.parse(response);
          if (result.ok) resolve(result);
          else reject(Object.assign(Error("unit operation failed"), { code: result.error }));
        } catch (error) { reject(error); }
      });
    });
  }
  function forward(id, credential, req, res) {
    const prefix = "/api/inference/" + id;
    const suffix = req.url?.startsWith(prefix) && req.url.slice(prefix.length);
    const messages = suffix === "/v1/messages";
    // The site authorizes its catalog and turn. The unit relay only permits this
    // fixed inference routes under its own project and always uses the site origin.
    const chat = /^\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/v1\/chat\/completions$/.test(suffix) &&
      suffix !== "/deepseek/v1/chat/completions";
    if (req.method !== "POST" || (!messages && !chat && suffix !== "/openai/v1/responses" && suffix !== "/check")) return res.writeHead(404).end();
    const auth = req.headers.authorization?.replace(/^Bearer /, "") || req.headers["x-api-key"];
    function rejectInference(status, inferenceCode, error) {
      if (suffix === "/check") return res.writeHead(status).end();
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error, inferenceCode }));
    }
    if (!safeEqual(auth, credential)) return rejectInference(401, "platform_auth", "生成服务凭据无效。");
    const headers = { Host: site.host, "X-Forwarded-Host": site.host, "X-Forwarded-Proto": site.protocol.slice(0, -1) };
    for (const name of ["content-type","content-length","authorization","x-api-key","anthropic-version","anthropic-beta","x-lingchuang-turn"])
      if (typeof req.headers[name] === "string") headers[name] = req.headers[name];
    if (suffix === "/check" && req.headers["x-lingchuang-diagnostics"] === "1") headers["x-lingchuang-diagnostics"] = "1";
    const send = target.protocol === "https:" ? requestHttps : request;
    const next = send(target, { path: prefix + suffix, method: "POST", headers }, upstream => {
      const safe = { "Cache-Control": "no-store" };
      for (const key of ["content-type","retry-after"]) if (upstream.headers[key]) safe[key] = upstream.headers[key];
      res.writeHead(upstream.statusCode || 502, safe);
      upstream.on("error", () => res.destroy());
      upstream.pipe(res);
    });
    next.on("error", () => {
      if (res.headersSent) res.destroy();
      else rejectInference(502, "platform_unavailable", "暂时无法连接平台推理网关。");
    });
    res.on("close", () => next.destroy());
    req.on("error", () => next.destroy());
    req.pipe(next);
  }
  async function attach(id) {
    const token = tokenFor(id);
    if (!gateways.has(id)) {
      const path = join(channelRoot, id, "gate", "inference.sock");
      await unlink(path).catch(error => { if (error.code !== "ENOENT") throw error; });
      const credential = createHmac("sha256", token).update("lingchuang-inference/v1").digest("hex");
      const gate = createServer((req, res) => forward(id, credential, req, res));
      gate.maxConnections = 8;
      gate.listen(path);
      await once(gate, "listening");
      await chmod(path, 0o600);
      gateways.set(id, gate);
    }
    return { origin, socketPath: join(channelRoot, id, "unit", "control.sock"), token, touched: Date.now(), inFlight: 0 };
  }
  function detach(id) {
    const gate = gateways.get(id);
    if (gate) { gate.closeAllConnections(); gate.close(); gateways.delete(id); }
  }
  return { manager, attach, detach, authorize, async stop(id, reason = "idle") { await manager("stop", id, undefined, reason); detach(id); } };
}
