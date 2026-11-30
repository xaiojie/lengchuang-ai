import { request as socketRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { publishedDocument } from "@/components/studio/preview";
import { BROWSER_GATEWAY_TIMEOUT_MS, MAX_PRIVATE_BROWSER_RECEIPT_BYTES, parseBrowserResult, parseBrowserScenario,
  type BrowserResult, type BrowserScenario } from "@/shared/browser-check.mjs";
import { MAX_SOURCE_BYTES } from "@/shared/web-bundle.mjs";
import { ApiError, reply } from "./http";
import { submittedBundle, renderBundle } from "./version-source";

const busy = () => new ApiError(429, "浏览器检查名额正在使用，请稍后重试。");
const unavailable = () => new ApiError(503, "浏览器检查服务未能提供完整回执，本次结果未知。");
const timedOut = () => new ApiError(504, "浏览器检查等待超时，本次结果未知。");
const stopped = () => new ApiError(409, "这个生成任务已经停止。");

// These slots are independent of published app traffic. Projects belonging to
// the same account share one slot even if they were created by different visitors.
const activeTenants = new Set<string>();
const callsByTenant = new Map<string, number>();
let windowEnd = 0;
let callsInWindow = 0;

async function withBrowserSlot<T>(tenant: string, run: () => Promise<T>) {
  if (activeTenants.has(tenant) || activeTenants.size >= 2) throw busy();
  const now = Date.now();
  if (now >= windowEnd) {
    callsByTenant.clear();
    callsInWindow = 0;
    windowEnd = now + 60_000;
  }
  const used = callsByTenant.get(tenant) ?? 0;
  if (used >= 12 || callsInWindow >= 48) throw new ApiError(429, "浏览器检查过于频繁，请稍后重试。");
  callsByTenant.set(tenant, used + 1);
  callsInWindow++;
  activeTenants.add(tenant);
  try { return await run(); }
  finally { activeTenants.delete(tenant); }
}

function submit(socketPath: string, input: Buffer, scenario: BrowserScenario, signal: AbortSignal, diagnostics: boolean): Promise<BrowserResult> {
  const maxReplyBytes = diagnostics ? MAX_PRIVATE_BROWSER_RECEIPT_BYTES : 2048;
  // A lost reply is ambiguous. Each admitted scenario gets exactly one request.
  return new Promise((resolve, reject) => {
    const request = socketRequest({ socketPath, path: "/check", method: "POST", agent: false, signal,
      maxHeaderSize: 4096, headers: {
        "Content-Type": "application/json", "Content-Length": input.length,
        ...(diagnostics && { "X-LC-Diagnostics": "1" }),
      } }, response => {
      const status = response.statusCode;
      response.on("error", () => reject(signal.aborted ? signal.reason : unavailable()));
      if (status !== 200 || Number(response.headers["content-length"]) > maxReplyBytes) {
        reject(status === 429 ? busy() : status === 504 || status === 408 ? timedOut() : unavailable());
        response.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxReplyBytes) {
          reject(unavailable());
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on("end", () => {
        let result: BrowserResult | null = null;
        try {
          const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
          result = parseBrowserResult(JSON.parse(json), scenario, { allowDiagnostic: diagnostics });
        } catch { /* A malformed or truncated receipt cannot attest to a browser run. */ }
        if (response.complete && result) resolve(result); else reject(unavailable());
      });
    });
    request.on("error", () => reject(signal.aborted ? signal.reason : unavailable()));
    request.end(input);
  });
}

async function whileJobRuns<T>(requestSignal: AbortSignal, isRunning: () => Promise<boolean>,
                               run: (signal: AbortSignal) => Promise<T>) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const onDisconnect = () => lifetime.abort(stopped());
  const timer = setTimeout(() => lifetime.abort(timedOut()), BROWSER_GATEWAY_TIMEOUT_MS);
  const interrupted = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  requestSignal.addEventListener("abort", onDisconnect, { once: true });
  if (requestSignal.aborted) onDisconnect();

  async function requireActive() {
    signal.throwIfAborted();
    let active: boolean;
    try { active = await isRunning(); } catch { throw unavailable(); }
    signal.throwIfAborted();
    if (!active) throw stopped();
  }
  async function watch(): Promise<never> {
    for (;;) {
      await delay(750, undefined, { signal });
      await requireActive();
    }
  }
  async function execute() {
    await requireActive();
    const result = await run(signal);
    await requireActive();
    return result;
  }
  try { return await Promise.race([interrupted, execute(), watch()]); }
  finally {
    clearTimeout(timer);
    requestSignal.removeEventListener("abort", onDisconnect);
    lifetime.abort();
  }
}

export async function checkBrowser(raw: Record<string, unknown>, tenant: string, signal: AbortSignal, isRunning: () => Promise<boolean>, diagnostics = false) {
  const scenario = parseBrowserScenario(raw);
  if (!scenario || Object.keys(raw).some(key => !["mode", "viewport", "steps", "html", "bundle"].includes(key)))
    throw new ApiError(400, "请指定桌面或手机和一至二十个浏览器步骤，至少包含一项页面断言。");
  const fullStack = Object.hasOwn(raw, "bundle");
  if (fullStack === Object.hasOwn(raw, "html")) throw new ApiError(400, "请提交当前网页或完整源码包。");
  const bundle = fullStack ? submittedBundle(raw.bundle) : null;
  const html = bundle ? await renderBundle(bundle) : raw.html;
  const backend = bundle?.runtime === "static" ? null : bundle;
  if (typeof html !== "string" || !html.trim() || !html.isWellFormed())
    throw new ApiError(400, "请提交有效且非空的网页源码。");
  if (Buffer.byteLength(html) > MAX_SOURCE_BYTES) throw new ApiError(413, "网页超过 512 KiB 预览上限。");
  const socketPath = process.env.LC_BROWSER_EXECUTOR_SOCKET;
  if (!socketPath?.startsWith("/") || socketPath.includes("\0")) throw unavailable();
  const result = await withBrowserSlot(tenant, () => whileJobRuns(signal, isRunning, jobSignal => {
    const document = publishedDocument("browser-check", html, backend ? "candidate" : undefined);
    const input = Buffer.from(JSON.stringify({ document, bundle: backend, ...scenario }));
    return submit(socketPath, input, scenario, jobSignal, diagnostics);
  }));
  const status = result.code === "unavailable" ? (result.reason === "timeout" ? 504 : 503) : 200;
  return reply(result, status);
}
