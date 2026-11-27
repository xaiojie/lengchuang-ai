export class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: data === undefined ? "GET" : "POST",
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
    throw new RequestError(message, response.status);
  }
  return result as T;
}

export function errorText(error: unknown) {
  if (error instanceof RequestError) return error.message;
  return "网络连接中断，请重新尝试。";
}

export function validDestination(value: string | null): string {
  if (value === "/" || value === "/workspace") return value;
  if (value && /^\/workspace\/[A-Za-z0-9_-]{1,80}$/.test(value)) return value;
  return "";
}
