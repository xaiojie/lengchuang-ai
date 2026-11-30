import type { PlatformDatabase } from "@/db";
import { queueStart } from "@/lib/runner/eligibility";
import { allowsInference } from "@/lib/runner/project-token";
import { MAX_HANDOFF_BYTES } from "@/shared/web-bundle.mjs";
import { parseAppRequest } from "./app-backend";
import { executeApp, withRuntimeSlot } from "./app-executor";
import { checkBrowser } from "./browser-check";
import { ApiError, readObject, reply } from "./http";
import { submittedBundle } from "./version-source";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Assertion = { at: (string | number)[]; equals: string | number | boolean | null };

function parseCase(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "验收步骤无效。");
  const raw = value as Record<string, unknown>;
  const { method, path, body } = parseAppRequest(raw);
  const status = raw.expectStatus;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599)
    throw new ApiError(400, "每一步都需要指定预期响应状态。");
  let expect: Assertion | undefined;
  if (raw.expect !== undefined) {
    const item = raw.expect as Partial<Assertion> | null;
    if (!item || !Array.isArray(item.at) || item.at.length > 12 || item.at.some(key =>
        !(typeof key === "string" && key.length <= 128 && !["__proto__", "prototype", "constructor"].includes(key)) &&
        !(Number.isSafeInteger(key) && Number(key) >= 0)) ||
        !(item.equals === null || ["string", "number", "boolean"].includes(typeof item.equals)))
      throw new ApiError(400, "请指定要核对的响应字段和预期值。");
    expect = item as Assertion;
  }
  return { method, path, body, status, expect };
}

function readAt(body: unknown, at: (string | number)[]): { found: boolean; value: unknown } {
  let value = body;
  for (const key of at) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return { found: false, value: undefined };
    value = (value as Record<string | number, unknown>)[key];
  }
  return { found: true, value };
}

function boundedDiagnostic(text: string) {
  return text.replace(/\p{Cc}+/gu, " ").slice(0, 600).toWellFormed();
}

function previewJson(value: unknown, limit = 300) {
  try {
    const text = JSON.stringify(value);
    if (typeof text !== "string") return "undefined";
    const clean = text.replace(/\p{Cc}+/gu, " ");
    return clean.length > limit ? clean.slice(0, limit - 1) + "…" : clean;
  } catch { return "<unserializable>"; }
}

function matches(body: unknown, assertion: Assertion) {
  const actual = readAt(body, assertion.at);
  return actual.found && actual.value === assertion.equals;
}

export async function checkApp(db: PlatformDatabase, req: Request, thread: string) {
  const secret = process.env.DSH_PROJECT_SECRET;
  const token = req.headers.get("Authorization")?.replace(/^Bearer /i, "") || req.headers.get("x-api-key") || "";
  const turn = req.headers.get("x-lingchuang-turn");
  const diagnostics = req.headers.get("x-lingchuang-diagnostics") === "1";
  if (!secret || secret.length < 32 || !uuid.test(thread) || !turn || !uuid.test(turn) ||
      !await allowsInference(secret, thread, token)) throw new ApiError(403, "生成任务凭据无效。");
  const activeJob = () => db.prepare(`SELECT j.id,j.project_id AS project,COALESCE(o.account_id,o.id) AS tenant
    FROM jobs j JOIN projects p ON p.id=j.project_id JOIN owners o ON o.id=p.owner_id
    WHERE j.message_id=? AND COALESCE(j.thread_id,j.project_id)=? AND j.status='running' AND j.created_at>=?`)
    .bind(turn, thread, queueStart()).first<{id: string; project: string; tenant: string}>();
  const job = await activeJob();
  if (!job || req.signal.aborted) throw new ApiError(409, "这个生成任务已经停止。");
  const raw = await readObject(req, MAX_HANDOFF_BYTES);
  if (raw.mode === "browser") return checkBrowser(raw, job.tenant, req.signal, async () => {
    const current = await activeJob();
    return current?.id === job.id && current.tenant === job.tenant && current.project === job.project;
  }, diagnostics);
  if (raw.mode !== undefined && raw.mode !== "api") throw new ApiError(400, "检查模式无效。");
  const bundle = submittedBundle(raw.bundle);
  if (bundle.runtime === "static") throw new ApiError(400, "静态作品没有后端接口。");
  if (!Array.isArray(raw.cases) || !raw.cases.length || raw.cases.length > 4) throw new ApiError(400, "一次可验收一至四个接口步骤。");
  const cases = raw.cases.map(parseCase);

  // Only this request carries the test state. Each step uses the ordinary offline
  // execution boundary, with no lookup or write to draft or published app data.
  let state: unknown = {};
  const viewer = "generation-check";
  for (const [passed, step] of cases.entries()) {
    if (req.signal.aborted || (passed > 0 && !await activeJob())) throw new ApiError(409, "这个生成任务已经停止。");
    const { method, path, body } = step;
    let result;
    try {
      result = await withRuntimeSlot(job.project, viewer, () => executeApp(bundle, { method, path, body, viewer }, state));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 502) throw error;
      return reply({
        ok: false, code: "execution", passed, total: cases.length,
        ...(diagnostics && { diagnostic: boundedDiagnostic(`${method} ${path} 执行失败：后端可能抛出未捕获异常或未返回合法的 {status, body} 对象。`) }),
      });
    }
    if (result.status !== step.status) {
      return reply({
        ok: false, code: "status", passed, total: cases.length, actualStatus: result.status,
        ...(diagnostics && { diagnostic: boundedDiagnostic(`${method} ${path} 预期状态 ${step.status}，实际返回 ${result.status}，响应体: ${previewJson(result.body)}`) }),
      });
    }
    if (step.expect && !matches(result.body, step.expect)) {
      const actual = readAt(result.body, step.expect.at);
      return reply({
        ok: false, code: "assertion", passed, total: cases.length,
        ...(diagnostics && {
          diagnostic: boundedDiagnostic(`${method} ${path} 断言字段 ${previewJson(step.expect.at, 100)} 预期 ${previewJson(step.expect.equals, 80)}，实际 ${actual.found ? previewJson(actual.value, 120) : "<字段缺失>"}；响应体: ${previewJson(result.body, 260)}`),
        }),
      });
    }
    if (result.status < 300 && result.state !== undefined && method !== "GET" && method !== "HEAD") state = result.state;
  }
  return reply({ ok:true, code:"ok", passed:cases.length, total:cases.length });
}
