const STRIP_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "upgrade",
  "accept-encoding",
]);

const STRIP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "content-encoding",
]);

/**
 * Tiny client-side shim injected into proxied HTML documents so root-relative
 * `/api/...` calls seamlessly route through the mounted base path (e.g. `/p/<id>` or `/api/sandbox/<id>/proxy`).
 */
export function buildApiShimScript(basePath: string, includeErrorOverlay = false): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  const overlayCode = includeErrorOverlay
    ? `function showErr(m){if(!m)return;var msg=String(m).slice(0,500);try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"lc-preview-runtime-error",message:msg},"*");}}catch(e){}if(!document.body){window.addEventListener("DOMContentLoaded",function(){showErr(msg);},{once:true});return;}var b=document.getElementById("__lc_err_bar");if(!b){b=document.createElement("div");b.id="__lc_err_bar";b.style.cssText="position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;background:rgba(15,23,42,.95);color:#fecaca;border:1px solid rgba(248,113,113,.45);border-radius:10px;padding:10px 12px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;box-shadow:0 12px 30px rgba(0,0,0,.35);display:flex;align-items:flex-start;gap:10px;";b.innerHTML='<div style="flex:1;min-width:0;word-break:break-word;"><strong style="color:#f87171;display:block;margin-bottom:2px;">页面运行时异常</strong><span id="__lc_err_txt"></span></div><button id="__lc_err_cp" style="border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:11px;flex:none;">复制报错</button><button id="__lc_err_x" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:14px;line-height:1;padding:2px 4px;flex:none;">×</button>';document.body.appendChild(b);document.getElementById("__lc_err_x").onclick=function(){b.remove();};document.getElementById("__lc_err_cp").onclick=function(){var t=document.getElementById("__lc_err_txt");if(t&&navigator.clipboard)navigator.clipboard.writeText(t.textContent||"");};}var s=document.getElementById("__lc_err_txt");if(s)s.textContent=msg;}window.addEventListener("error",function(ev){showErr((ev&&ev.error&&ev.error.message)||ev.message||"未知脚本错误");});window.addEventListener("unhandledrejection",function(ev){var r=ev&&ev.reason;showErr((r&&r.message)||String(r||"未处理的异步异常"));});`
    : "";
  return `<script data-lc-proxy-shim="1">(function(){var B=${JSON.stringify(cleanBase)};function rw(u){if(typeof u!=="string")return u;if(u==="/api"||u.indexOf("/api/")===0||u.indexOf("/api?")===0)return B+u;return u;}var of=window.fetch;if(of){window.fetch=function(i,n){if(typeof i==="string")return of.call(this,rw(i),n);if(i&&typeof URL!=="undefined"&&i instanceof URL&&i.origin===location.origin){var p=rw(i.pathname+i.search);if(p!==i.pathname+i.search)return of.call(this,p,n);}if(i&&typeof Request!=="undefined"&&i instanceof Request){try{var u=new URL(i.url);if(u.origin===location.origin){var np=rw(u.pathname+u.search);if(np!==u.pathname+u.search)return of.call(this,new Request(np,i),n);}}catch(e){}}return of.call(this,i,n);};}var ox=window.XMLHttpRequest&&XMLHttpRequest.prototype.open;if(ox){XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);if(typeof u==="string")a[1]=rw(u);return ox.apply(this,a);};}${overlayCode}})();</script>`;
}

function rewriteHtml(html: string, basePath: string, rewriteDevAssets: boolean): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  let out = html;
  if (rewriteDevAssets) {
    // 1. Rewrite inline <script type="module"> blocks (e.g. Vite React Refresh preamble `/@react-refresh`)
    out = out.replace(
      /(<script\b[^>]*\btype=["']module["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
      (_match, openTag: string, body: string, closeTag: string) =>
        openTag + (body ? rewriteDevJs(body, cleanBase) : body) + closeTag,
    );
    // 2. Rewrite root-relative HTML src="/..." and href="/..." attributes
    out = out.replace(
      /(<(?:script|link|img|source|a)\b[^>]*?\s(?:src|href)=["'])\/(?!\/)/gi,
      `$1${cleanBase}/`,
    );
  }
  const shim = buildApiShimScript(cleanBase, rewriteDevAssets);
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (match) => match + shim);
  } else {
    out = shim + out;
  }
  return out;
}

function rewriteDevJs(code: string, basePath: string, isViteClient = false): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  // Rewrite Vite dev-server root-relative module specifiers (`from "/src/..."`, `import "/@vite/client"`, etc.)
  let out = code
    .replace(
      /(\b(?:from|import)\s*["'])\/(?=(?:@vite|@react-refresh|@fs|@id|src\/|node_modules\/))/g,
      `$1${cleanBase}/`,
    )
    .replace(
      /(\bimport\s*\(\s*["'])\/(?=(?:@vite|@react-refresh|@fs|@id|src\/|node_modules\/))/g,
      `$1${cleanBase}/`,
    );

  // Neutralize HMR WebSocket handshake inside `/@vite/client` when served over HTTP proxy
  // (keeps `updateStyle`, `removeStyle`, and `createHotContext` 100% functional with zero console WS errors).
  if (isViteClient) {
    out = out.replace(/async connect\(handlers\)\s*\{/, "async connect(handlers) { return;");
  }
  return out;
}

export async function proxyToContainer(params: {
  request: Request;
  targetOrigin: string;
  subPath: string;
  basePath: string;
  rewriteDevAssets?: boolean;
}): Promise<Response> {
  const { request, targetOrigin, subPath, basePath, rewriteDevAssets = false } = params;
  const incomingUrl = new URL(request.url);
  const normalizedSub = subPath.startsWith("/") ? subPath : "/" + subPath;

  // Strip internal `thread` query param used only by our proxy route when forwarding root page
  const forwardSearch = new URLSearchParams(incomingUrl.searchParams);
  if (rewriteDevAssets) forwardSearch.delete("__lc_thread");
  const qs = forwardSearch.toString();
  const targetUrl = `${targetOrigin}${normalizedSub}${qs ? "?" + qs : ""}`;

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!STRIP_REQUEST_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });

  const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
  const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      upstream = await fetch(targetUrl, {
        method: request.method,
        headers: forwardHeaders,
        body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      break;
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }
  if (!upstream) {
    const acceptsHtml = (request.headers.get("accept") || "").includes("text/html");
    if (acceptsHtml && request.method.toUpperCase() === "GET") {
      return new Response(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>正在唤醒预览服务</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;"><div style="text-align:center;padding:24px;"><p style="font-size:15px;margin:0 0 8px;">应用预览服务正在唤醒，2 秒后自动刷新…</p><button onclick="location.reload()" style="padding:6px 14px;border-radius:8px;border:1px solid #475569;background:transparent;color:#e2e8f0;cursor:pointer;">立即重试</button></div></body></html>`,
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
      );
    }
    return new Response("应用容器正在唤醒或暂不可用，请稍后刷新重试。", {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const respHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      respHeaders.set(key, value);
    }
  });

  const location = upstream.headers.get("location");
  if (location && location.startsWith("/") && !location.startsWith(basePath)) {
    respHeaders.set("location", basePath.replace(/\/+$/, "") + location);
  }

  const contentType = (upstream.headers.get("content-type") || "").toLowerCase();

  if (contentType.includes("text/html")) {
    const html = await upstream.text();
    const rewritten = rewriteHtml(html, basePath, rewriteDevAssets);
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  if (
    rewriteDevAssets &&
    (contentType.includes("javascript") || contentType.includes("ecmascript") || normalizedSub.endsWith(".tsx") || normalizedSub.endsWith(".ts"))
  ) {
    const js = await upstream.text();
    const rewritten = rewriteDevJs(js, basePath, normalizedSub === "/@vite/client");
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  const raw = await upstream.arrayBuffer();
  return new Response(raw, { status: upstream.status, headers: respHeaders });
}
