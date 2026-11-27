import { request } from "node:http";
import { browserRoute } from "./access.mjs";

// Project controls and upstream credentials never cross the public editor prefix.
function editorTarget(req, instances, upgrade) {
  const match = /^\/runtime\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\/[^?]*)?(\?.*)?$/.exec(req.url || "");
  if (!match) return;
  const [,id,pathname = "/",search = ""] = match;
  if (pathname.includes("\\") || /%(?:2f|5c|2e)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(pathname)) return;
  const allowed = upgrade ? req.method === "GET" && pathname === "/api/remote.mux" :
    browserRoute(req.method, pathname) || (req.method === "GET" && pathname === "/__lingchuang/open") ||
    (req.method === "POST" && pathname === "/__lingchuang/redeem");
  const entry = allowed && instances.get(id);
  if (!entry || entry.stopping) return;
  const origin = req.headers.origin;
  const localOrigin = typeof origin === "string" && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(origin);
  const validOrigin = origin === process.env.LC_SITE_ORIGIN || (process.env.LC_RUNTIME_MODE !== "isolated" && localOrigin);
  if ((origin && !validOrigin) || ((upgrade || req.method === "POST") && !origin)) return;
  const headers = {};
  for (const key of ["accept","accept-encoding","content-type","content-length","if-none-match","if-modified-since"]) {
    if (req.headers[key] !== undefined) headers[key] = req.headers[key];
  }
  if (origin) headers.origin = entry.origin;
  const editorCookie = req.headers.cookie?.split(";").map(part => part.trim())
    .find(part => part.startsWith("lc_editor_" + id + "="));
  if (editorCookie) headers.cookie = editorCookie;
  if (upgrade) {
    headers.connection = "Upgrade"; headers.upgrade = "websocket";
    for (const key of ["sec-websocket-key","sec-websocket-version","sec-websocket-protocol","sec-websocket-extensions"])
      if (req.headers[key]) headers[key] = req.headers[key];
  }
  entry.touched = Date.now();
  return { origin: entry.origin, socketPath: entry.socketPath, path: pathname + search, headers };
}

export function proxyEditor(req, res, instances) {
  const bare = /^\/runtime\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(\?.*)?$/.exec(req.url || "");
  if (bare && (req.method === "GET" || req.method === "HEAD"))
    return res.writeHead(308,{Location: "/runtime/" + bare[1] + "/" + (bare[2] || ""), "Cache-Control":"no-store"}).end();
  const target = editorTarget(req, instances, false);
  if (!target) return res.writeHead(404,{"Cache-Control":"no-store"}).end();
  const next = request(target.origin, { socketPath: target.socketPath, method: req.method, path: target.path, headers: target.headers }, upstream => {
    const headers = { ...upstream.headers };
    delete headers.connection;
    delete headers["transfer-encoding"];
    res.writeHead(upstream.statusCode || 502, headers);
    upstream.on("error", () => res.destroy());
    upstream.pipe(res);
  });
  next.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on("close", () => next.destroy());
  req.pipe(next);
}

export function proxyEditorUpgrade(req, socket, head, instances) {
  const target = editorTarget(req, instances, true);
  if (!target) return socket.destroy();
  const next = request(target.origin, { socketPath: target.socketPath, path: target.path, headers: target.headers });
  socket.on("error", () => next.destroy());
  next.on("error", () => socket.destroy());
  next.on("response", response => { response.resume(); socket.destroy(); });
  next.on("upgrade", (response, upstream, first) => {
    const lines = ["HTTP/1.1 101 Switching Protocols"];
    for (let i=0; i<response.rawHeaders.length; i+=2) lines.push(response.rawHeaders[i]+": "+response.rawHeaders[i+1]);
    socket.write(lines.join("\r\n")+"\r\n\r\n");
    if (head.length) upstream.write(head);
    if (first.length) socket.write(first);
    socket.on("close", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    upstream.on("close", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  next.end();
}
