import { withBasePath } from "@/lib/base-path";
import { sandboxManager } from "./docker-sandbox";
import { proxyToContainer } from "./proxy";

export interface PreviewVerifyParams {
  projectId: string;
  threadId: string;
  wsKey: string;
  targetOrigin: string;
  apiRoutes?: string[];
}

export interface PreviewVerifyReport {
  ok: boolean;
  previewUrl: string;
  proxyBasePath: string;
  htmlStatus: number;
  checkedModules: number;
  checkedApis: number;
  errors: string[];
  warnings: string[];
  summary: string;
}

function resolvePublicSiteOrigin(): string {
  const raw = (process.env.LC_SITE_ORIGIN || "").trim();
  if (raw) {
    try {
      return new URL(raw).origin;
    } catch {
      // fall through
    }
  }
  const port = process.env.PORT || "18753";
  return `http://127.0.0.1:${port}`;
}

function stripSourceMapAndStrings(js: string): string {
  const mapIdx = js.indexOf("//# sourceMappingURL=");
  return mapIdx >= 0 ? js.slice(0, mapIdx) : js;
}

function extractModuleSpecifiers(js: string): string[] {
  const clean = stripSourceMapAndStrings(js);
  const found = new Set<string>();
  // Match real ES module import/export statements at statement boundaries (avoids matching text inside JSX/strings/CSS)
  const fromRe = /(?:^|[;}\n])\s*(?:import|export)\s+(?:type\s+)?[\s\S]{0,240}?\bfrom\s*["']([^"'\n]+)["']/g;
  const sideEffectRe = /(?:^|[;}\n])\s*import\s*["']([^"'\n]+)["']/g;
  const dynamicRe = /\bimport\s*\(\s*["']((?:\/|\.\.?\/)[^"'\n]+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(clean)) !== null) {
    found.add(m[1]);
  }
  while ((m = sideEffectRe.exec(clean)) !== null) {
    found.add(m[1]);
  }
  while ((m = dynamicRe.exec(clean)) !== null) {
    found.add(m[1]);
  }
  return [...found];
}

function extractHtmlResources(html: string): {
  modules: string[];
  styles: string[];
  inlineModuleSpecifiers: string[];
} {
  const modules: string[] = [];
  const styles: string[] = [];
  const inlineModuleSpecifiers: string[] = [];

  const scriptSrcRe = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  const scriptSrcAltRe = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*\btype=["']module["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptSrcRe.exec(html)) !== null) modules.push(m[1]);
  while ((m = scriptSrcAltRe.exec(html)) !== null) modules.push(m[1]);

  const inlineScriptRe = /<script\b[^>]*\btype=["']module["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = inlineScriptRe.exec(html)) !== null) {
    const body = m[1].trim();
    if (body) {
      for (const spec of extractModuleSpecifiers(body)) {
        inlineModuleSpecifiers.push(spec);
      }
    }
  }

  const linkCssRe = /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  const linkCssAltRe = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']stylesheet["'][^>]*>/gi;
  while ((m = linkCssRe.exec(html)) !== null) styles.push(m[1]);
  while ((m = linkCssAltRe.exec(html)) !== null) styles.push(m[1]);

  return {
    modules: [...new Set(modules)],
    styles: [...new Set(styles)],
    inlineModuleSpecifiers: [...new Set(inlineModuleSpecifiers)],
  };
}

function resolveRelativeUrl(ref: string, parentPath: string, proxyBasePath: string): string {
  if (ref.startsWith("/") || /^https?:\/\//i.test(ref) || ref.startsWith("data:") || ref.startsWith("blob:")) {
    return ref;
  }
  if (ref.startsWith("./") || ref.startsWith("../")) {
    try {
      const parentDir = parentPath.endsWith("/")
        ? parentPath
        : parentPath.slice(0, parentPath.lastIndexOf("/") + 1);
      const u = new URL(ref, `http://lc.local${parentDir || `${proxyBasePath}/`}`);
      return u.pathname + u.search;
    } catch {
      return `${proxyBasePath}/${ref.replace(/^\.\//, "")}`;
    }
  }
  return ref;
}

function snippetError(body: string): string {
  const plain = body
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.slice(0, 260);
}

/**
 * Verifies the live sandbox preview through the EXACT `proxyToContainer` rewrite pipeline
 * used by real browsers: checks HTTP 200, redirect loops, HTML mount node, recursive ES module
 * graph & strict MIME types, Vite transform errors, vite.config base safety, and backend `/api/*`.
 */
export async function verifySandboxPreview(params: PreviewVerifyParams): Promise<PreviewVerifyReport> {
  const proxyBasePath = withBasePath(`/api/sandbox/${encodeURIComponent(params.projectId)}/proxy`);
  const siteOrigin = resolvePublicSiteOrigin();
  const previewUrl = `${siteOrigin}${proxyBasePath}?__lc_thread=${encodeURIComponent(params.threadId)}`;
  const errors: string[] = [];
  const warnings: string[] = [];
  let htmlStatus = 0;
  let checkedModules = 0;
  let checkedApis = 0;

  const fetchViaProxy = async (subPathWithQuery: string, accept = "*/*"): Promise<Response> => {
    const qIdx = subPathWithQuery.indexOf("?");
    const subPath = qIdx >= 0 ? subPathWithQuery.slice(0, qIdx) : subPathWithQuery;
    const search = qIdx >= 0 ? subPathWithQuery.slice(qIdx) : "";
    const reqUrl = `${siteOrigin}${proxyBasePath}${subPath === "/" ? "" : subPath}${search}`;
    const req = new Request(reqUrl, {
      method: "GET",
      headers: { Accept: accept },
    });
    return proxyToContainer({
      request: req,
      targetOrigin: params.targetOrigin,
      subPath: subPath || "/",
      basePath: proxyBasePath,
      rewriteDevAssets: true,
    });
  };

  // 1. Audit vite.config.ts for hardcoded proxy base paths that cause redirect loops or break publish
  try {
    const viteCfg = await sandboxManager.readRawFile(params.wsKey, "vite.config.ts");
    if (/\bbase\s*:\s*[`'"][^`'"]*\/api\/sandbox\//i.test(viteCfg)) {
      errors.push(
        "vite.config.ts 中硬编码了沙箱代理路径作为 base，会导致预览重定向循环且发布后路径失效；请删除 base 配置保持默认值。",
      );
    }
  } catch {
    // ignore if vite.config.ts doesn't exist
  }

  // 2. Fetch root HTML through proxy pipeline (retry briefly in case Vite just restarted)
  let htmlResp: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    htmlResp = await fetchViaProxy(`/?__lc_thread=${encodeURIComponent(params.threadId)}`, "text/html,*/*");
    if (htmlResp.status === 200) break;
    if (attempt < 2 && (htmlResp.status === 502 || htmlResp.status === 503)) {
      await new Promise((r) => setTimeout(r, 900));
    } else {
      break;
    }
  }

  let htmlBody = "";
  if (!htmlResp) {
    errors.push("无法连接到沙箱预览服务（无响应）。");
  } else {
    htmlStatus = htmlResp.status;
    const ct = (htmlResp.headers.get("content-type") || "").toLowerCase();
    if (htmlStatus >= 300 && htmlStatus < 400) {
      const loc = htmlResp.headers.get("location") || "(无 Location)";
      errors.push(
        `预览入口返回了重定向 HTTP ${htmlStatus} -> ${loc}，浏览器访问会触发 ERR_TOO_MANY_REDIRECTS！请检查 vite.config.ts 是否误设了 base。`,
      );
    } else if (htmlStatus !== 200) {
      const text = await htmlResp.text().catch(() => "");
      errors.push(`预览入口返回 HTTP ${htmlStatus}：${snippetError(text) || "(空响应)"}`);
    } else if (!ct.includes("text/html")) {
      errors.push(`预览入口返回的 Content-Type 异常（期望 text/html，实际为 ${ct || "空"}）。`);
    } else {
      htmlBody = await htmlResp.text();
      if (!htmlBody.trim()) {
        errors.push("预览入口返回了空白 HTML 文档。");
      } else {
        if (!/<div\b[^>]*\bid=["'](?:root|app)["']/i.test(htmlBody) && !/<body\b[^>]*>[\s\S]{20,}<\/body>/i.test(htmlBody)) {
          warnings.push("HTML 中未检测到 #root / #app 挂载节点，请确认入口挂载正常。");
        }
        if (/Internal server error|vite-error-overlay/i.test(htmlBody)) {
          errors.push(`预览 HTML 包含 Vite 编译报错：${snippetError(htmlBody)}`);
        }
      }
    }
  }

  // 3. Recursively verify browser ES module & stylesheet loading graph with strict MIME check
  if (htmlBody) {
    const res = extractHtmlResources(htmlBody);
    const queue: Array<{ url: string; kind: "module" | "style"; from: string }> = [];
    for (const u of res.modules) queue.push({ url: u, kind: "module", from: "index.html" });
    for (const u of res.inlineModuleSpecifiers) queue.push({ url: u, kind: "module", from: "index.html (inline module)" });
    for (const u of res.styles) queue.push({ url: u, kind: "style", from: "index.html" });

    const visited = new Set<string>();
    let depsChecked = 0;
    const MAX_TOTAL_MODULES = 40;
    const MAX_DEPS_MODULES = 10;

    while (queue.length > 0 && checkedModules < MAX_TOTAL_MODULES) {
      const item = queue.shift()!;
      const rawUrl = item.url.trim();
      if (
        !rawUrl ||
        rawUrl.startsWith("http://") ||
        rawUrl.startsWith("https://") ||
        rawUrl.startsWith("//") ||
        rawUrl.startsWith("data:") ||
        rawUrl.startsWith("blob:")
      ) {
        continue;
      }

      const resolved = resolveRelativeUrl(rawUrl, item.from === "index.html" ? `${proxyBasePath}/` : item.from, proxyBasePath);
      if (visited.has(resolved)) continue;
      visited.add(resolved);

      // Bare npm specifier that Vite failed to resolve
      if (!resolved.startsWith("/")) {
        errors.push(`控制台模块解析错误：${item.from} 中存在未被 Vite 解析的裸模块引用 "${rawUrl}"。`);
        continue;
      }

      // Escaped proxyBasePath -> browser will hit root domain and get HTML (Strict MIME error!)
      if (!resolved.startsWith(`${proxyBasePath}/`)) {
        errors.push(
          `控制台白屏报错（Strict MIME）：${item.from} 引用了未带代理前缀的路径 "${resolved}"，浏览器会请求站点根目录拿到 text/html 导致脚本加载失败！`,
        );
        continue;
      }

      const subPathWithQuery = resolved.slice(proxyBasePath.length) || "/";
      const isVendorDep = subPathWithQuery.startsWith("/node_modules/.vite/deps/") || subPathWithQuery.startsWith("/@fs/");
      if (isVendorDep) {
        if (depsChecked >= MAX_DEPS_MODULES) continue;
        depsChecked++;
      }

      checkedModules++;
      const modResp = await fetchViaProxy(subPathWithQuery, item.kind === "style" ? "text/css,*/*" : "*/*");
      const modCt = (modResp.headers.get("content-type") || "").toLowerCase();

      if (modResp.status !== 200) {
        const errBody = await modResp.text().catch(() => "");
        errors.push(
          `资源加载失败（HTTP ${modResp.status}）：${subPathWithQuery}（来自 ${item.from}）— ${snippetError(errBody) || "无响应体"}`,
        );
        continue;
      }

      if (item.kind === "module") {
        if (!modCt.includes("javascript") && !modCt.includes("ecmascript")) {
          errors.push(
            `控制台报错（Strict MIME）：模块脚本 "${subPathWithQuery}"（来自 ${item.from}）返回了错误的 MIME 类型 "${modCt || "空"}"（浏览器会报 Expected a JavaScript-or-Wasm module script 并白屏）。`,
          );
          continue;
        }
        // Only walk imports of project source & Vite runtime entrypoints (skip deep vendor chunks)
        if (!isVendorDep) {
          const jsText = await modResp.text();
          if (/__vite_ssr_error__|throw new Error\("Failed to resolve import/i.test(jsText)) {
            errors.push(`Vite 模块编译报错（${subPathWithQuery}）：${snippetError(jsText)}`);
            continue;
          }
          for (const nextSpec of extractModuleSpecifiers(jsText)) {
            queue.push({ url: nextSpec, kind: "module", from: resolved });
          }
        }
      } else if (item.kind === "style") {
        if (!modCt.includes("text/css")) {
          errors.push(`样式表 MIME 异常：${subPathWithQuery} 返回了 "${modCt || "空"}"（期望 text/css）。`);
        }
      }
    }
  }

  // 4. Verify backend API routes through Vite proxy (/api/* -> Express 3001)
  const uniqueApis = [...new Set(["/api/health", ...(params.apiRoutes || [])])].slice(0, 5);
  for (const route of uniqueApis) {
    if (!route.startsWith("/api")) continue;
    checkedApis++;
    const apiResp = await fetchViaProxy(route, "application/json");
    const apiCt = (apiResp.headers.get("content-type") || "").toLowerCase();
    if (apiResp.status >= 400) {
      const errBody = await apiResp.text().catch(() => "");
      errors.push(`后端接口异常：GET ${route} 返回 HTTP ${apiResp.status} — ${snippetError(errBody) || "(无输出)"}`);
    } else if (apiCt.includes("text/html")) {
      errors.push(`后端接口路由异常：GET ${route} 返回了 text/html（可能未正确代理到 Express 3001 后端或接口未注册）。`);
    }
  }

  // Attach tail of dev logs only when errors were found to aid root-cause fixing
  let logTail = "";
  if (errors.length > 0) {
    try {
      const logs = await sandboxManager.getPreviewLogs(params.wsKey, 35);
      if (logs.trim()) {
        logTail = logs.trim().slice(-2000);
      }
    } catch {
      // ignore
    }
  }

  const ok = errors.length === 0;
  const lines: string[] = [
    `预览地址：${previewUrl}`,
    `检查结果：${ok ? "✅ 通过（页面可正常访问，首屏模块与接口均正常）" : `❌ 发现 ${errors.length} 个阻塞问题`}`,
    `检查概览：HTML HTTP ${htmlStatus || "N/A"} ｜ 已校验前端模块 ${checkedModules} 个 ｜ 已校验后端接口 ${checkedApis} 个`,
  ];
  if (errors.length > 0) {
    lines.push("错误明细：");
    for (const [idx, err] of errors.slice(0, 12).entries()) {
      lines.push(`${idx + 1}. ${err}`);
    }
  }
  if (warnings.length > 0) {
    lines.push("提示：");
    for (const w of warnings) lines.push(`- ${w}`);
  }
  if (logTail) {
    lines.push(`开发服务器最近日志：\n${logTail}`);
  }

  return {
    ok,
    previewUrl,
    proxyBasePath,
    htmlStatus,
    checkedModules,
    checkedApis,
    errors,
    warnings,
    summary: lines.join("\n"),
  };
}
