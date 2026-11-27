import { ApiError, readText } from "./http";

export async function nativeForm(request: Request, limit: number) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
    throw new ApiError(415, "表单格式有误。");
  }
  return new URLSearchParams(await readText(request, limit));
}

export function jsonRequest(request: Request, body: Record<string, unknown>) {
  const headers = new Headers(request.headers);
  headers.delete("Content-Length");
  headers.set("Content-Type", "application/json");
  return new Request(request.url, {method: "POST", headers, body: JSON.stringify(body)});
}

export function afterForm(location: string, apiResponse?: Response) {
  const headers = new Headers({Location: location, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"});
  const session = apiResponse?.headers.get("Set-Cookie");
  if (session) headers.set("Set-Cookie", session);
  return new Response(null, {status: 303, headers});
}
