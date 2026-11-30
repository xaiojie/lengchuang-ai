// These dependency-free launchers are written into full-stack source downloads.
export const nodeLauncher = String.raw`import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import handle from "./app/server.mjs";

const root = new URL("./app/", import.meta.url);
const data = new URL("./data/", import.meta.url);
const manifest = JSON.parse((await readFile(new URL("lengchuang.json", root), "utf8")).replace(/^\uFEFF/, ""));
const hash = text => createHash("sha256").update(text).digest("hex");
const cookieName = "lc_local_" + hash(root.href).slice(0, 12);
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const readonly = method => method === "GET" || method === "HEAD";
class InputError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const failure = (status, message) => new InputError(status, message);
await mkdir(data, { recursive: true, mode: 0o700 });

function visitor(req, res) {
  const pair = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(cookieName + "="));
  let token = pair?.slice(cookieName.length + 1) || "";
  if (!/^[a-f0-9]{64}$/.test(token)) {
    token = randomBytes(32).toString("hex");
    res.setHeader("Set-Cookie", cookieName + "=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000");
  }
  return hash("viewer/" + token);
}

function jsonBytes(value) {
  const json = JSON.stringify(value);
  if (json === undefined || Buffer.byteLength(json) > 256 * 1024) throw Error("Invalid handler output");
  return Buffer.from(json);
}

async function application(request) {
  const key = manifest.dataAccess === "shared" ? "shared" : request.viewer;
  const file = new URL(key + ".json", data);
  let state = {};
  try { state = JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const result = await handle(request, state);
  if (!Number.isInteger(result?.status) || result.status < 200 || result.status > 599 || !Object.hasOwn(result, "body"))
    throw Error("Expected {status, body, state?}");
  const body = jsonBytes(result.body);
  if (Object.hasOwn(result, "state")) {
    if (!result.state || typeof result.state !== "object" || Array.isArray(result.state)) throw Error("State must be an object");
    const next = jsonBytes(result.state);
    if (!readonly(request.method) && result.status < 300) {
      const temporary = new URL(key + ".tmp", data);
      await writeFile(temporary, next, {mode: 0o600});
      await rename(temporary, file);
    }
  }
  return {status: result.status, body};
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw failure(413, "JSON exceeds 64 KiB");
    chunks.push(chunk);
  }
  if (!size) return null;
  if (readonly(req.method)) throw failure(400, "GET and HEAD cannot contain a body");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw failure(400, "Invalid JSON"); }
}

// Serialize read/modify/write through this local process. Each file replacement is atomic.
let queue = Promise.resolve();
const server = createServer(async (req, res) => {
  const method = req.method, path = req.url || "/";
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const host = req.headers.host || "";
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || (req.headers.origin && req.headers.origin !== "http://" + host))
      throw failure(403, "Local requests only");
    const viewer = visitor(req, res);
    if (readonly(method) && ["/", "/index.html"].includes(path.split("?", 1)[0])) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(method === "HEAD" ? undefined : await readFile(new URL(manifest.frontend ? "../index.html" : "index.html", root)));
      return;
    }
    if (!path.startsWith("/api/") || path.length > 2048 || /[\\#\s]/.test(path) ||
        !new URL(path, "http://localhost").pathname.startsWith("/api/")) throw failure(404, "No such route");
    if (!methods.has(method)) throw failure(405, "Unsupported method");
    const body = await readBody(req);
    const work = queue.then(() => application({method, path, body, viewer}));
    queue = work.catch(() => {});
    const result = await work;
    res.writeHead(result.status, {"Content-Type": "application/json; charset=utf-8"});
    res.end(method === "HEAD" || [204, 205, 304].includes(result.status) ? undefined : result.body);
  } catch (error) {
    const input = error instanceof InputError;
    res.writeHead(input ? error.status : 500, {"Content-Type": "application/json; charset=utf-8"});
    res.end(JSON.stringify({error: input ? error.message : "Application handler failed"}));
  }
});
server.listen(Number(process.env.PORT || 8000), "127.0.0.1", () => {
  console.log("http://127.0.0.1:" + server.address().port);
});
`;

export const pythonLauncher = String.raw`import hashlib
import http.cookies
import json
import os
import re
import secrets
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import unquote

root = Path(__file__).resolve().parent
app = root / "app"
data = root / "data"
data.mkdir(mode=0o700, exist_ok=True)
manifest = json.loads((app / "lengchuang.json").read_text(encoding="utf-8-sig"))
sys.path.insert(0, str(app))
sys.dont_write_bytecode = True
from server import handle

name = "lc_local_" + hashlib.sha256(str(root).encode()).hexdigest()[:12]
lock = threading.Lock()


def json_bytes(value):
    encoded = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    if len(encoded) > 256 * 1024:
        raise ValueError("Output exceeds 256 KiB")
    return encoded


class LocalApp(BaseHTTPRequestHandler):
    def reply(self, status, content, kind="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if getattr(self, "new_cookie", None):
            self.send_header("Set-Cookie", self.new_cookie)
        self.end_headers()
        if self.command != "HEAD" and status not in (204, 205, 304):
            self.wfile.write(content)

    def issue(self, status, text):
        self.reply(status, json_bytes({"error": text}))

    def application(self, body, viewer):
        key = "shared" if manifest.get("dataAccess") == "shared" else viewer
        file = data / (key + ".json")
        state = json.loads(file.read_text(encoding="utf-8")) if file.is_file() else {}
        result = handle({"method": self.command, "path": self.path, "body": body, "viewer": viewer}, state)
        status = result["status"]
        if type(status) != int or not 200 <= status <= 599:
            raise ValueError("Invalid handler status")
        content = json_bytes(result["body"])
        if "state" in result:
            if not isinstance(result["state"], dict):
                raise ValueError("State must be an object")
            next_state = json_bytes(result["state"])
            if self.command not in ("GET", "HEAD") and status < 300:
                with NamedTemporaryFile(dir=data, delete=False) as temporary:
                    temporary.write(next_state)
                os.replace(temporary.name, file)
        return status, content

    def serve(self):
        host = self.headers.get("Host", "")
        if not re.fullmatch(r"(127\.0\.0\.1|localhost)(:\d+)?", host) or self.headers.get("Origin", "http://" + host) != "http://" + host:
            return self.issue(403, "Local requests only")
        cookies = http.cookies.SimpleCookie(self.headers.get("Cookie", ""))
        token = cookies[name].value if name in cookies else ""
        self.new_cookie = None
        if not re.fullmatch(r"[0-9a-f]{64}", token):
            token = secrets.token_hex(32)
            self.new_cookie = name + "=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000"
        viewer = hashlib.sha256(("viewer/" + token).encode()).hexdigest()
        route = self.path.partition("?")[0]
        if self.command in ("GET", "HEAD") and route in ("/", "/index.html"):
            return self.reply(200, ((root if manifest.get("frontend") else app) / "index.html").read_bytes(), "text/html; charset=utf-8")
        if not route.startswith("/api/") or len(self.path) > 2048 or any(c in self.path for c in ("\\", "#", " ")) or ".." in unquote(route).split("/"):
            return self.issue(404, "No such route")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 0 or size > 65536:
                return self.issue(413, "JSON exceeds 64 KiB")
            if self.headers.get("Transfer-Encoding"):
                return self.issue(400, "Send JSON with a known length")
            if size and self.command in ("GET", "HEAD"):
                return self.issue(400, "GET and HEAD cannot contain a body")
            body = json.loads(self.rfile.read(size)) if size else None
        except (ValueError, UnicodeError):
            return self.issue(400, "Invalid JSON")
        try:
            with lock:
                status, content = self.application(body, viewer)
            self.reply(status, content)
        except Exception:
            self.issue(500, "Application handler failed")

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = serve


if __name__ == "__main__":
    httpd = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", 8000))), LocalApp)
    print("http://127.0.0.1:" + str(httpd.server_port), flush=True)
    httpd.serve_forever()
`;
