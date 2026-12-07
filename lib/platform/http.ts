import { getDb, type PlatformDatabase } from "@/db";
import { BASE_PATH } from "@/lib/base-path";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly payload?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function reply(data: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    Vary: "Cookie",
  });
  if (cookie) headers.set("Set-Cookie", cookie);
  return Response.json(data, { status, headers });
}

function loopbackHost(host: string): boolean {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?$/.test(host) && URL.canParse("http://" + host);
}

function parseSiteOrigin(raw: string): URL {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const cleanPath = url ? url.pathname.replace(/\/+$/, "") : "";
  const validPath = cleanPath === "" || (Boolean(BASE_PATH) && cleanPath === BASE_PATH);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      !validPath || url.search || url.hash) throw new Error("请正确配置 LC_SITE_ORIGIN。");
  return url;
}

function wwwSiblingOrigin(url: URL): { host: string; origin: string } | null {
  const hostname = url.hostname.toLowerCase();
  if (!hostname.includes(".") || /^\d+(?:\.\d+){3}$/.test(hostname) || hostname.includes(":")) return null;
  const siblingHostname = hostname.startsWith("www.") ? hostname.slice(4) : `www.${hostname}`;
  if (!siblingHostname.includes(".")) return null;
  const sibling = new URL(url.origin);
  sibling.hostname = siblingHostname;
  return { host: sibling.host.toLowerCase(), origin: sibling.origin };
}

// Next.js can reconstruct request.url using the private listener address. Only a configured public
// host or a validated loopback endpoint can change that origin through reverse-proxy headers.
export function browserOrigin(request: Request): string | null {
  const internal = new URL(request.url);
  const host = (request.headers.get("Host") ?? internal.host).toLowerCase();
  const forwarded = (request.headers.get("X-Forwarded-Host") ?? "").toLowerCase();
  const localListener = loopbackHost(internal.host);
  const site = process.env.LC_SITE_ORIGIN;
  if (site) {
    const primary = parseSiteOrigin(site);
    const allowed: Array<{ host: string; origin: string }> = [
      { host: primary.host.toLowerCase(), origin: primary.origin },
    ];
    const sibling = wwwSiblingOrigin(primary);
    if (sibling) allowed.push(sibling);
    const aliases = (process.env.LC_SITE_ORIGIN_ALIASES ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    for (const alias of aliases) {
      const parsed = parseSiteOrigin(alias);
      allowed.push({ host: parsed.host.toLowerCase(), origin: parsed.origin });
    }
    for (const candidate of allowed) {
      if (host === candidate.host || (localListener && loopbackHost(host) && forwarded === candidate.host)) {
        return candidate.origin;
      }
    }
  }
  if (localListener && loopbackHost(host)) {
    const external = loopbackHost(forwarded) ? forwarded : host;
    const proxyProtocol = request.headers.get("X-Forwarded-Proto");
    const protocol = proxyProtocol === "http" || proxyProtocol === "https" ? proxyProtocol + ":" : internal.protocol;
    return new URL(protocol + "//" + external).origin;
  }
  return site ? null : internal.origin;
}

function verifyOrigin(request: Request): void {
  const expected = browserOrigin(request);
  const origin = request.headers.get("Origin");
  const referer = request.headers.get("Referer");
  const site = request.headers.get("Sec-Fetch-Site");
  const refuse = () => new ApiError(403, "请从棱创 AI 的页面提交请求。");
  if (!expected || site === "cross-site" || site === "same-site") throw refuse();
  if (origin !== null) {
    if (origin !== expected) throw refuse();
    return;
  }
  if (referer !== null) {
    if (URL.canParse(referer) && new URL(referer).origin === expected) return;
    throw refuse();
  }
  // Non-browser clients can submit JSON without browser navigation headers.
  // A cross-origin browser form cannot choose this media type.
  if (site !== "same-origin" && mediaType(request) !== "application/json") throw refuse();
}

function mediaType(request: Request): string {
  return request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
}

export async function readText(request: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new ApiError(413, "提交内容过长，请缩短后重试。");
  if (Number(request.headers.get("Content-Length")) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "请填写需要提交的内容。");
  const decoder = new TextDecoder();
  let data = "";
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      data += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return data + decoder.decode();
}

export async function readObject(request: Request, maxBytes = 100_000): Promise<Record<string, unknown>> {
  if (mediaType(request) !== "application/json") throw new ApiError(415, "请使用 JSON 格式提交请求。");
  const text = await readText(request, maxBytes);
  try {
    const payload: unknown = JSON.parse(text);
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      return payload as Record<string, unknown>;
    }
  } catch {
    // Malformed JSON and other top-level values share the same client error.
  }
  throw new ApiError(400, "请求内容格式有误，请重新提交。");
}

export async function withApi(
  request: Request,
  handle: (db: PlatformDatabase) => Promise<Response>,
  errorResponse = (error: ApiError) => reply({ error: error.message, ...(error.payload ?? {}) }, error.status),
): Promise<Response> {
  try {
    if (request.method !== "GET" && request.method !== "HEAD") verifyOrigin(request);
    return await handle(getDb());
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error);
    // Driver errors may carry SQL text and submitted values. Log only the failure class.
    const code = error instanceof Error && "code" in error ? error.code : "UNEXPECTED";
    console.error("Platform API failed", request.method, new URL(request.url).pathname, code);
    return errorResponse(new ApiError(500, "服务暂时无法处理请求，请稍后重试。"));
  }
}
