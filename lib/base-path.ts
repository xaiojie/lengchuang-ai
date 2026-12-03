/**
 * Optional subpath mount prefix (e.g. "/ai" when served at https://www.prism-ai.cn/ai).
 * Empty string when mounted at the domain root (e.g. https://lengchuang.papaclaoud.top).
 */
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");

/** Prepend BASE_PATH to an internal root-relative path ("/api/models" -> "/ai/api/models"). Idempotent. */
export function withBasePath(path: string): string {
  if (!path || !BASE_PATH) return path;
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}

/** Strip BASE_PATH from a browser pathname ("/ai/workspace" -> "/workspace") for route matching. */
export function stripBasePath(path: string): string {
  if (!path || !BASE_PATH) return path;
  if (path === BASE_PATH) return "/";
  if (path.startsWith(`${BASE_PATH}/`)) return path.slice(BASE_PATH.length);
  return path;
}
