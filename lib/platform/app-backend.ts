import { createHash } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { bundleDataAccess } from "@/shared/web-bundle.mjs";
import { requireThread } from "./access";
import { executeApp, withRuntimeSlot, type AppRequest, type AppResult } from "./app-executor";
import { appVisitor } from "./app-visitor";
import { ApiError, readObject, reply } from "./http";
import { readBundle } from "./version-source";

const digest = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const budget = 16 * 1024 * 1024;
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
type SavedResponse = Pick<AppResult, "status" | "body">;
type Target = {version: string; space: string; owner?: string; head: string | null};
type Scope = "published" | "preview";

export function parseAppRequest(data: Record<string, unknown>) {
  const {method, path} = data;
  if (typeof method !== "string" || !methods.has(method) || typeof path !== "string" ||
      path.length > 2048 || !path.startsWith("/api/") || /[\\#\x00-\x1f\x7f]/.test(path) ||
      !new URL(path, "http://app.invalid").pathname.startsWith("/api/"))
    throw new ApiError(400, "作品接口地址或请求方法无效。");
  const body = data.body ?? null;
  const mutation = method !== "GET" && method !== "HEAD";
  if (!mutation && body !== null) throw new ApiError(400, "读取请求不能附带数据。");
  if (Buffer.byteLength(JSON.stringify(body)) > 64 * 1024) throw new ApiError(413, "作品请求数据超过 64 KiB。");
  return { method, path, body, mutation };
}

function parseCall(data: Record<string, unknown>) {
  const call = parseAppRequest(data);
  const requestId = data.requestId;
  if (call.mutation && (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId)))
    throw new ApiError(400, "写入作品数据需要有效的请求标识。");
  return {...call, requestId: call.mutation ? requestId as string : null};
}

async function targetFor(db: PlatformDatabase, request: Request, id: string, scope: Scope, lock = false): Promise<Target> {
  const params = new URL(request.url).searchParams;
  const versions = params.getAll("version");
  if (versions.length > 1 || versions.some(v => !v || v.length > 128)) throw new ApiError(400, "版本标识无效。");
  const selected = versions[0];
  if (scope === "published") {
    if (lock) await db.prepare("SELECT id FROM projects WHERE id=? FOR SHARE").bind(id).first();
    const version = await db.prepare("SELECT version_id FROM publications WHERE project_id=?").bind(id).first<string>("version_id");
    if (!version) throw new ApiError(404, "作品尚未发布。");
    if (selected && selected !== version) throw new ApiError(409, "作品已更新，请刷新页面后重试。");
    return {version, space: "published", head: version};
  }
  const {project, thread} = await requireThread(db, request, id, undefined, lock);
  const version = selected ?? thread.headVersionId;
  if (!version) throw new ApiError(404, "这条对话还没有可运行的版本。");
  if (version !== thread.headVersionId && version !== thread.baseVersionId) {
    const allowed = await db.prepare(`SELECT v.id FROM versions v LEFT JOIN publications p ON p.project_id=v.project_id
      WHERE v.project_id=? AND v.id=? AND (COALESCE(v.thread_id,v.project_id)=? OR p.version_id=v.id)`)
      .bind(id, version, thread.id).first();
    if (!allowed) throw new ApiError(404, "找不到这个对话中的版本。");
  }
  const space = version === thread.headVersionId ? "draft/" + thread.id : "history/" + thread.id + "/" + version;
  return {version, space, owner: project.ownerId, head: thread.headVersionId};
}

function getState(db: PlatformDatabase, project: string, scopeId: string) {
  return db.prepare("SELECT revision,state_json AS json,size_bytes AS bytes FROM app_states WHERE project_id=? AND scope_id=?")
    .bind(project, scopeId).first<{revision: number; json: string; bytes: number}>();
}

async function replay(db: PlatformDatabase, project: string, id: string, fingerprint: string): Promise<SavedResponse | null> {
  const saved = await db.prepare("SELECT fingerprint,result_json AS result FROM app_requests WHERE project_id=? AND id=? AND expires_at>?")
    .bind(project, id, Date.now()).first<{fingerprint: string; result: string}>();
  if (!saved) return null;
  if (saved.fingerprint !== fingerprint) throw new ApiError(409, "该请求标识已用于另一次操作。");
  return JSON.parse(saved.result) as SavedResponse;
}

async function saveResult(tx: PlatformDatabase, project: string, scopeId: string, requestKey: string,
    fingerprint: string, revision: number, result: AppResult): Promise<SavedResponse | null> {
  await tx.prepare(`INSERT INTO app_write_locks(project_id) VALUES(?)
    ON DUPLICATE KEY UPDATE project_id=app_write_locks.project_id`).bind(project).run();
  const seen = await replay(tx, project, requestKey, fingerprint);
  if (seen) return seen;
  const current = await getState(tx, project, scopeId);
  if ((Number(current?.revision) || 0) !== revision) return null;
  const response = {status: result.status, body: result.body};
  if (result.status < 200 || result.status >= 300) return response;
  const now = Date.now();
  await tx.prepare("DELETE FROM app_requests WHERE project_id=? AND expires_at<=?").bind(project, now).run();
  const output = JSON.stringify(response);
  const bytes = Buffer.byteLength(output);
  const usage = await tx.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes),0) AS bytes FROM app_requests WHERE project_id=?")
    .bind(project).first<{n: number; bytes: number}>();
  if (Number(usage?.n) >= 4096 || Number(usage?.bytes) + bytes > budget)
    throw new ApiError(429, "作品当天的写入额度已用完，请稍后重试。");
  if (Object.hasOwn(result, "state")) {
    const json = JSON.stringify(result.state);
    const size = Buffer.byteLength(json);
    const used = await tx.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes),0) AS bytes FROM app_states WHERE project_id=?")
      .bind(project).first<{n: number; bytes: number}>();
    if ((!current && Number(used?.n) >= 2048) || Number(used?.bytes) - Number(current?.bytes ?? 0) + size > budget)
      throw new ApiError(507, "作品的数据空间已满。");
    await tx.prepare(`INSERT INTO app_states(scope_id,project_id,revision,state_json,size_bytes) VALUES(?,?,1,?,?)
      ON DUPLICATE KEY UPDATE revision=revision+1,state_json=?,size_bytes=?`).bind(scopeId, project, json, size, json, size).run();
  }
  await tx.prepare("INSERT INTO app_requests(id,project_id,fingerprint,result_json,size_bytes,expires_at) VALUES(?,?,?,?,?,?)")
    .bind(requestKey, project, fingerprint, output, bytes, now + 86_400_000).run();
  return response;
}

export async function serveApp(db: PlatformDatabase, request: Request, project: string, scope: Scope) {
  const call = parseCall(await readObject(request, 132_000));
  const target = await targetFor(db, request, project, scope);
  const bundle = await readBundle(db, project, target.version);
  if (!bundle || bundle.runtime === "static") throw new ApiError(404, "这个版本没有后端接口。");
  const visitor = scope === "published" ? appVisitor(request) : null;
  const viewer = digest("viewer", project, target.space, target.owner ?? visitor!.token);
  const access = bundleDataAccess(bundle);
  const scopeId = digest("data", project, target.space, access, access === "visitor" ? viewer : null);
  const input: AppRequest = {method: call.method, path: call.path, body: call.body, viewer};
  const key = call.requestId && digest("request", project, target.space, viewer, call.requestId);
  const fingerprint = digest(target.version, input);
  const respond = (result: SavedResponse) => reply(result, 200, visitor?.cookie);
  return withRuntimeSlot(project, viewer, async () => {
    if (key) {
      const known = await replay(db, project, key, fingerprint);
      if (known) return respond(known);
    }
    // A competing write can require a fresh offline execution. No database lock is held while a VM runs.
    for (let attempt = 0; attempt < 2; attempt++) {
      const state = await getState(db, project, scopeId);
      const result = await executeApp(bundle, input, state ? JSON.parse(state.json) : {});
      const completed = await db.transaction(async tx => {
        const current = await targetFor(tx, request, project, scope, !!key);
        if (current.head !== target.head || current.space !== target.space || current.version !== target.version)
          throw new ApiError(409, "运行期间版本发生变化，请刷新后重试。");
        if (key) return saveResult(tx, project, scopeId, key, fingerprint, Number(state?.revision) || 0, result);
        return {status: result.status, body: result.body};
      });
      if (completed) return respond(completed);
    }
    throw new ApiError(409, "作品数据正在被其他人修改，请重试。");
  });
}
