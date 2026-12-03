import { withBasePath } from "./base-path";

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retainedVersionId?: string) { super(message); }
}

export async function api<T>(path: string, data?: unknown, signal?: AbortSignal, method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"): Promise<T> {
  const response = await fetch(withBasePath(path), {
    method: method ?? (data === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    cache: "no-store",
    ...(data === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
    signal,
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string"
      ? result.error : "暂时无法连接工作台，请稍后重试。";
    const code = result && typeof result === "object" && "code" in result && typeof result.code === "string" ? result.code : undefined;
    const retained = result && typeof result === "object" && "retainedVersionId" in result && typeof result.retainedVersionId === "string" ? result.retainedVersionId : undefined;
    throw new RequestError(message, response.status, code, retained);
  }
  return result as T;
}

export function errorText(error: unknown) {
  if (error instanceof RequestError) return error.message;
  return "网络连接中断，请重新尝试。";
}
