import { BASE_PATH } from "@/lib/base-path";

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

function legacyPublishedPrefix(cleanBase: string): string {
  if (!BASE_PATH) return "";
  if (cleanBase.startsWith(`${BASE_PATH}/p/`)) {
    return cleanBase.slice(BASE_PATH.length);
  }
  return "";
}

function rewriteLegacyPublishedPrefix(text: string, cleanBase: string): string {
  const legacy = legacyPublishedPrefix(cleanBase);
  if (!legacy) return text;
  const escaped = legacy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Replace `/p/<id>/` when NOT already preceded by BASE_PATH (e.g. `/ai/p/<id>/`)
  const bpEscaped = BASE_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<!${bpEscaped})${escaped}/`, "g"), `${cleanBase}/`);
}

function shouldRewriteRootUrl(urlPath: string, cleanBase: string): boolean {
  if (!urlPath.startsWith("/") || urlPath.startsWith("//")) return false;
  if (urlPath === cleanBase || urlPath.startsWith(`${cleanBase}/`)) return false;
  if (BASE_PATH && (urlPath === BASE_PATH || urlPath.startsWith(`${BASE_PATH}/`))) return false;
  if (urlPath.startsWith("/_next/") || urlPath.startsWith("/api/sandbox/") || urlPath.startsWith("/p/")) return false;
  return true;
}

/**
 * Rewrites `url(...)` references inside standalone CSS files and CSS-in-JS strings
 * so both root-relative (`/fonts/...`) and dot-relative (`./fonts/...`) URLs stay inside `basePath`.
 */
export function rewriteCssUrls(css: string, basePath: string): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  return rewriteLegacyPublishedPrefix(css, cleanBase)
    .replace(/url\(\s*(['"]?)\.\/([^)'"\s]+)\1\s*\)/gi, (_m, q: string, rest: string) => {
      return `url(${q}${cleanBase}/${rest}${q})`;
    })
    .replace(/url\(\s*(['"]?)(\/[^)'"\s]*)\1\s*\)/gi, (full, q: string, p: string) => {
      if (!shouldRewriteRootUrl(p, cleanBase)) return full;
      return `url(${q}${cleanBase}${p}${q})`;
    });
}

/**
 * Tiny client-side shim injected into proxied HTML documents so root-relative and `./` relative
 * API calls & dynamically rendered asset URLs seamlessly route through the mounted base path.
 */
export function buildApiShimScript(basePath: string, includeErrorOverlay = false): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  const overlayCode = includeErrorOverlay
    ? `function showErr(m){if(!m)return;var msg=String(m).slice(0,500);try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"lc-preview-runtime-error",message:msg},"*");}}catch(e){}if(!document.body){window.addEventListener("DOMContentLoaded",function(){showErr(msg);},{once:true});return;}var b=document.getElementById("__lc_err_bar");if(!b){b=document.createElement("div");b.id="__lc_err_bar";b.style.cssText="position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;background:rgba(15,23,42,.95);color:#fecaca;border:1px solid rgba(248,113,113,.45);border-radius:10px;padding:10px 12px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;box-shadow:0 12px 30px rgba(0,0,0,.35);display:flex;align-items:flex-start;gap:10px;";b.innerHTML='<div style="flex:1;min-width:0;word-break:break-word;"><strong style="color:#f87171;display:block;margin-bottom:2px;">页面运行时异常</strong><span id="__lc_err_txt"></span></div><button id="__lc_err_cp" style="border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:11px;flex:none;">复制报错</button><button id="__lc_err_x" style="border:0;background:transparent;color:#94a3b8;cursor:pointer;font-size:14px;line-height:1;padding:2px 4px;flex:none;">×</button>';document.body.appendChild(b);document.getElementById("__lc_err_x").onclick=function(){b.remove();};document.getElementById("__lc_err_cp").onclick=function(){var t=document.getElementById("__lc_err_txt");if(t&&navigator.clipboard)navigator.clipboard.writeText(t.textContent||"");};}var s=document.getElementById("__lc_err_txt");if(s)s.textContent=msg;}window.addEventListener("error",function(ev){showErr((ev&&ev.error&&ev.error.message)||ev.message||"未知脚本错误");});window.addEventListener("unhandledrejection",function(ev){var r=ev&&ev.reason;showErr((r&&r.message)||String(r||"未处理的异步异常"));});window.addEventListener("load",function(){setTimeout(function(){try{var r=document.getElementById("root");if(r&&r.childElementCount===0&&!(r.textContent||"").trim()&&!document.getElementById("__lc_err_bar")){showErr("页面挂载节点 #root 为空，可能存在模块加载失败或渲染异常，请查看浏览器控制台报错。");}}catch(e){}},4500);});`
    : "";
  const legacyPrefix = legacyPublishedPrefix(cleanBase);
  const legacyAssetClause = legacyPrefix
    ? `if(s.indexOf(${JSON.stringify(legacyPrefix + "/")})===0)return B+s.slice(${legacyPrefix.length});`
    : "";
  const bpSkipClause = BASE_PATH
    ? `||s.indexOf(${JSON.stringify(BASE_PATH + "/")})===0`
    : "";
  const assetInterceptCode =
    `function rwAsset(u){` +
    `if(typeof u!=="string")return u;` +
    `var s=u.trim();` +
    `if(!s||s===B||s.indexOf(B+"/")===0)return u;` +
    `if(s.indexOf("http://")===0||s.indexOf("https://")===0||s.indexOf("data:")===0||s.indexOf("blob:")===0||s.indexOf("//")===0||s.charAt(0)==="#"||s.indexOf("mailto:")===0||s.indexOf("tel:")===0||s.indexOf("javascript:")===0)return u;` +
    `if(s.indexOf("./")===0)return B+"/"+s.slice(2);` +
    legacyAssetClause +
    `if(s.charAt(0)==="/"){` +
    `if(s.indexOf("/_next/")===0||s.indexOf("/api/sandbox/")===0||s.indexOf("/p/")===0${bpSkipClause})return u;` +
    `return B+s;` +
    `}` +
    `return u;` +
    `}` +
    `function hookSrc(P){if(!P)return;var d=Object.getOwnPropertyDescriptor(P,"src");if(d&&d.set){Object.defineProperty(P,"src",{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){d.set.call(this,rwAsset(v));}});}}` +
    `if(typeof HTMLImageElement!=="undefined")hookSrc(HTMLImageElement.prototype);` +
    `if(typeof HTMLSourceElement!=="undefined")hookSrc(HTMLSourceElement.prototype);` +
    `if(typeof HTMLMediaElement!=="undefined")hookSrc(HTMLMediaElement.prototype);` +
    `if(typeof Element!=="undefined"&&Element.prototype.setAttribute){var osa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){var kl=typeof k==="string"?k.toLowerCase():"";var tn=this.tagName;if((kl==="src"||kl==="poster")&&(tn==="IMG"||tn==="SOURCE"||tn==="VIDEO"||tn==="AUDIO")){v=rwAsset(v);}return osa.call(this,k,v);};}`;

  const fetchRwCode =
    `function rw(u){` +
    `if(typeof u!=="string")return u;` +
    `if(u===B||u.indexOf(B+"/")===0)return u;` +
    `if(u==="/api"||u.indexOf("/api/")===0||u.indexOf("/api?")===0)return B+u;` +
    `if(u==="./api"||u.indexOf("./api/")===0||u.indexOf("./api?")===0)return B+"/"+u.slice(2);` +
    `if(u==="api"||u.indexOf("api/")===0||u.indexOf("api?")===0)return B+"/"+u;` +
    `if(u.indexOf("./")===0)return B+"/"+u.slice(2);` +
    `return u;` +
    `}`;

  return `<script data-lc-proxy-shim="1">(function(){var B=${JSON.stringify(cleanBase)};${fetchRwCode}var of=window.fetch;if(of){window.fetch=function(i,n){if(typeof i==="string")return of.call(this,rw(i),n);if(i&&typeof URL!=="undefined"&&i instanceof URL&&i.origin===location.origin){var p=rw(i.pathname+i.search);if(p!==i.pathname+i.search)return of.call(this,p,n);}if(i&&typeof Request!=="undefined"&&i instanceof Request){try{var u=new URL(i.url);if(u.origin===location.origin){var np=rw(u.pathname+u.search);if(np!==u.pathname+u.search)return of.call(this,new Request(np,i),n);}}catch(e){}}return of.call(this,i,n);};}var ox=window.XMLHttpRequest&&XMLHttpRequest.prototype.open;if(ox){XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);if(typeof u==="string")a[1]=rw(u);return ox.apply(this,a);};}${assetInterceptCode}${overlayCode}})();</script>`;
}

function rewriteHtml(html: string, basePath: string, rewriteDevAssets: boolean): string {
  const cleanBase = basePath.replace(/\/+$/, "");
  let out = rewriteLegacyPublishedPrefix(html, cleanBase);

  if (rewriteDevAssets) {
    // 1. Rewrite inline <script type="module"> blocks (e.g. Vite React Refresh preamble `/@react-refresh`)
    out = out.replace(
      /(<script\b[^>]*\btype=["']module["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
      (_match, openTag: string, body: string, closeTag: string) =>
        openTag + (body ? rewriteDevJs(body, cleanBase) : body) + closeTag,
    );
    // 2. Rewrite inline <style> blocks
    out = out.replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (_match, openTag: string, body: string, closeTag: string) =>
        openTag + (body ? rewriteCssUrls(body, cleanBase) : body) + closeTag,
    );
    // 3. Rewrite root-relative HTML src/href/poster="/..." attributes (excluding // and already-prefixed paths)
    out = out.replace(
      /(<(?:script|link|img|source|video|audio|a)\b[^>]*?\s(?:src|href|poster)=["'])(\/[^"']*)(["'])/gi,
      (full, prefix: string, pathVal: string, quote: string) =>
        shouldRewriteRootUrl(pathVal, cleanBase) ? `${prefix}${cleanBase}${pathVal}${quote}` : full,
    );
  }

  // Always rewrite `./...` attributes so missing trailing slash on `/proxy` or `/p/<id>` never breaks relative assets
  out = out.replace(
    /(<(?:script|link|img|source|video|audio)\b[^>]*?\s(?:src|href|poster)=["'])\.\/([^"']*)(["'])/gi,
    `$1${cleanBase}/$2$3`,
  );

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
  // 1. Rewrite Vite dev-server root-relative module specifiers (`from "/..."`, `import "/..."`, `import("/...")`)
  let out = code
    .replace(
      /(\b(?:from|import)\s*["'])(\/[^"'\n]+)(["'])/g,
      (full, prefix: string, urlPath: string, quote: string) =>
        shouldRewriteRootUrl(urlPath, cleanBase) ? `${prefix}${cleanBase}${urlPath}${quote}` : full,
    )
    .replace(
      /(\bimport\s*\(\s*["'])(\/[^"'\n]+)(["'])/g,
      (full, prefix: string, urlPath: string, quote: string) =>
        shouldRewriteRootUrl(urlPath, cleanBase) ? `${prefix}${cleanBase}${urlPath}${quote}` : full,
    )
    // 2. Rewrite Vite static asset module exports: `export default "/src/photos/a.jpg"` or `export default "/img.png"`
    .replace(
      /(\bexport\s+default\s+["'])(\/[^"'\n]+)(["'])/g,
      (full, prefix: string, urlPath: string, quote: string) =>
        shouldRewriteRootUrl(urlPath, cleanBase) ? `${prefix}${cleanBase}${urlPath}${quote}` : full,
    )
    // 3. Rewrite Vite HMR / CSS-in-JS / helper asset strings pointing to `/src/...`, `/@fs/...`, or `/@vite/...`
    .replace(
      /(["'])(\/(?:src|@fs|@vite|@id|@react-refresh|node_modules)\/[^"'\n\\]*)\1/g,
      (full, quote: string, urlPath: string) =>
        shouldRewriteRootUrl(urlPath, cleanBase) ? `${quote}${cleanBase}${urlPath}${quote}` : full,
    );

  // 4. Rewrite CSS `url(...)` inside Vite's JS-wrapped CSS modules (`const __vite__css = "...url('/fonts/x.woff2')..."`)
  out = out
    .replace(/url\((['"]?)\\(["'])\/(?!\/)/g, `url($1\\$2${cleanBase}/`)
    .replace(/url\((['"]?)\/(?!(?:\/|_next\/|api\/sandbox\/|p\/))/g, (full) => {
      return `${full.slice(0, full.length - 1)}${cleanBase}/`;
    })
    .replace(/url\((['"]?)\.\/([^)'"\s\\]+)/g, `url($1${cleanBase}/$2`);

  // Deduplicate if `cleanBase` got prefixed twice by overlapping rules
  if (cleanBase) {
    const dbl = `${cleanBase}${cleanBase}/`;
    while (out.includes(dbl)) {
      out = out.replaceAll(dbl, `${cleanBase}/`);
    }
  }

  // Neutralize HMR WebSocket handshake inside `/@vite/client` when served over HTTP proxy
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
  const cleanBase = basePath.replace(/\/+$/, "");

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!STRIP_REQUEST_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });

  const hasBody = !["GET", "HEAD"].includes(request.method.toUpperCase());
  const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

  const fetchUpstream = async (targetPath: string): Promise<Response | null> => {
    const targetUrl = `${targetOrigin}${targetPath}${qs ? "?" + qs : ""}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fetch(targetUrl, {
          method: request.method,
          headers: forwardHeaders,
          body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
          redirect: "manual",
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        }
      }
    }
    return null;
  };

  let upstream = await fetchUpstream(normalizedSub);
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

  // Guard against Next.js trailingSlash:false (308 /proxy/ -> /proxy) colliding with Vite `base` (302 / -> /proxy/).
  // When upstream redirects to `cleanBase` (or inside `cleanBase`), follow it internally against `targetOrigin` instead of looping in the browser.
  if (
    request.method.toUpperCase() === "GET" &&
    (upstream.status === 301 || upstream.status === 302 || upstream.status === 307 || upstream.status === 308)
  ) {
    const loc = upstream.headers.get("location") || "";
    if (
      cleanBase &&
      (loc === cleanBase || loc === `${cleanBase}/` || loc.startsWith(`${cleanBase}/`))
    ) {
      const followed = await fetchUpstream(loc);
      if (followed) {
        upstream = followed;
      }
    }
  }

  // Also handle dev-server requests for sub-assets when Vite was misconfigured with `base: "<cleanBase>/"`:
  // Vite serves `<cleanBase>/src/main.tsx` instead of `/src/main.tsx` (returning 404 or SPA HTML fallback on `/src/main.tsx`).
  if (
    rewriteDevAssets &&
    request.method.toUpperCase() === "GET" &&
    cleanBase &&
    normalizedSub !== "/" &&
    !normalizedSub.startsWith(`${cleanBase}/`) &&
    (upstream.status === 404 ||
      ((normalizedSub.endsWith(".ts") ||
        normalizedSub.endsWith(".tsx") ||
        normalizedSub.endsWith(".js") ||
        normalizedSub.endsWith(".mjs") ||
        normalizedSub.endsWith(".jsx") ||
        normalizedSub.endsWith(".css") ||
        normalizedSub.startsWith("/@")) &&
        (upstream.headers.get("content-type") || "").toLowerCase().includes("text/html")))
  ) {
    const prefixedResp = await fetchUpstream(`${cleanBase}${normalizedSub}`);
    if (prefixedResp && prefixedResp.ok) {
      upstream = prefixedResp;
    }
  }

  const respHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      respHeaders.set(key, value);
    }
  });

  const location = upstream.headers.get("location");
  if (location && location.startsWith("/") && !location.startsWith(cleanBase)) {
    respHeaders.set("location", cleanBase + location);
  }

  const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
  const isJsResponse = contentType.includes("javascript") || contentType.includes("ecmascript");

  if (contentType.includes("text/html")) {
    const html = await upstream.text();
    const rewritten = rewriteHtml(html, basePath, rewriteDevAssets);
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  // IMPORTANT: Check JS responses BEFORE `.css` extension checks!
  // Vite dev server serves `import "./index.css"` with `Content-Type: text/javascript` containing `from "/@vite/client"`.
  if (
    rewriteDevAssets &&
    (isJsResponse || normalizedSub.endsWith(".tsx") || normalizedSub.endsWith(".ts"))
  ) {
    const js = await upstream.text();
    const rewritten = rewriteDevJs(js, basePath, normalizedSub === "/@vite/client");
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  if (!isJsResponse && (contentType.includes("text/css") || normalizedSub.endsWith(".css"))) {
    const css = await upstream.text();
    const rewritten = rewriteCssUrls(css, basePath);
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  if (
    !rewriteDevAssets &&
    legacyPublishedPrefix(cleanBase) &&
    (isJsResponse || normalizedSub.endsWith(".js"))
  ) {
    const js = await upstream.text();
    const rewritten = rewriteLegacyPublishedPrefix(js, cleanBase);
    respHeaders.set("Cache-Control", "no-store");
    return new Response(rewritten, { status: upstream.status, headers: respHeaders });
  }

  const raw = await upstream.arrayBuffer();
  return new Response(raw, { status: upstream.status, headers: respHeaders });
}
