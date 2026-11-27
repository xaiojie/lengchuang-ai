import { request as socketRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import type { WebBundle } from "@/shared/web-bundle.mjs";
import { ApiError } from "./http";

export const MAX_APP_RESULT = 256 * 1024;
export type AppRequest = {method: string; path: string; body: unknown; viewer: string};
export type AppResult = {status: number; body: unknown; state?: unknown};

const slots = new Map<string, number>();
const windows = new Map<string, {count: number; until: number}>();
let active = 0;
let nextSweep = 0;

export async function withRuntimeSlot<T>(project: string, viewer: string, run: () => Promise<T>): Promise<T> {
  const now = Date.now();
  if (now >= nextSweep) {
    for (const [key, value] of windows) if (value.until <= now) windows.delete(key);
    nextSweep = now + 60_000;
  }
  if (active >= 3 || (slots.get(project) ?? 0) >= 2)
    throw new ApiError(429, "作品运行名额正在使用，请稍后重试。");
  for (const [key, limit] of [[project, 120], [project + "/" + viewer, 40]] as const) {
    let window = windows.get(key);
    if (!window || window.until <= now) {
      window = {count: 0, until: now + 60_000};
      windows.set(key, window);
    }
    if (++window.count > limit) throw new ApiError(429, "作品请求过于频繁，请稍后重试。");
  }
  active++;
  slots.set(project, (slots.get(project) ?? 0) + 1);
  try { return await run(); }
  finally {
    active--;
    const left = (slots.get(project) ?? 1) - 1;
    if (left) slots.set(project, left); else slots.delete(project);
  }
}

function validResult(raw: Buffer): AppResult {
  let result;
  try { result = JSON.parse(raw.toString("utf8")); } catch { /* handled below */ }
  if (!result || !Number.isInteger(result.status) || result.status < 200 || result.status > 599 ||
      !Object.hasOwn(result, "body") || Buffer.byteLength(JSON.stringify(result.body)) > MAX_APP_RESULT ||
      (Object.hasOwn(result, "state") && (!result.state || typeof result.state !== "object" ||
        Array.isArray(result.state) || Buffer.byteLength(JSON.stringify(result.state)) > MAX_APP_RESULT)))
    throw new ApiError(502, "作品后端返回了无效或过大的响应。");
  return {status: result.status, body: result.body, ...(Object.hasOwn(result, "state") && {state: result.state})};
}

class ExecutorBusy extends ApiError {
  constructor() { super(429, "作品运行环境繁忙，请稍后重试。"); }
}

function submit(socketPath: string, input: Buffer, timeout: AbortSignal): Promise<AppResult> {
  return new Promise((resolve, reject) => {
    const req = socketRequest({socketPath, path: "/execute", method: "POST", agent: false, signal: timeout,
      headers: {"Content-Type": "application/json", "Content-Length": input.length}}, response => {
      const status = response.statusCode ?? 502;
      if (status !== 200) {
        response.destroy();
        if (status === 429) return reject(new ExecutorBusy());
        if (status === 503) return reject(new ApiError(503, "作品运行环境暂不可用。"));
        if (status === 504 || status === 408) return reject(new ApiError(504, "作品后端运行超时。"));
        return reject(new ApiError(502, "作品后端未能完成请求，请在工作台检查后端代码。"));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("error", () => reject(new ApiError(502, "作品后端的响应已中断。")));
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) {
          reject(new ApiError(502, "作品后端的响应超出限制。"));
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on("end", () => {
        try { resolve(validResult(Buffer.concat(chunks))); } catch (error) { reject(error); }
      });
    });
    req.on("error", () => reject(timeout.aborted ? new ApiError(504, "作品后端运行超时。") :
      new ApiError(503, "作品的独立运行服务暂时无法连接。")));
    req.end(input);
  });
}

export async function executeApp(bundle: WebBundle, request: AppRequest, state: unknown): Promise<AppResult> {
  const socketPath = process.env.LC_APP_EXECUTOR_SOCKET;
  if (!socketPath?.startsWith("/")) throw new ApiError(503, "作品的独立运行服务尚未就绪。");
  const input = Buffer.from(JSON.stringify({bundle, request, state}));
  const deadline = AbortSignal.timeout(19_000);
  for (let attempt = 0; ; attempt++) {
    try { return await submit(socketPath, input, deadline); }
    catch (error) {
      // Only an explicit rejection before VM admission may be retried. A lost reply is ambiguous.
      if (!(error instanceof ExecutorBusy) || attempt >= 2 || deadline.aborted) throw error;
      await delay(300 * (attempt + 1));
    }
  }
}

export function checkBackendForPublish(project: string, bundle: WebBundle) {
  return withRuntimeSlot(project, "publish", async () => {
    const result = await executeApp(bundle, {method: "GET", path: "/api/health", body: null, viewer: "release-check"}, {});
    if (result.status >= 500) throw new ApiError(422, "候选版本试运行失败，公开版本已保留。");
  });
}
