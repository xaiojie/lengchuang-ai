import { env, waitUntil } from "cloudflare:workers";
import { projectHasKey } from "@/lib/platform/model-key";
import { ApiError } from "@/lib/platform/http";
import { projectToken } from "./project-token";

const encoder = new TextEncoder();
const sending = "正在向生成服务发送需求";
const accepted = "生成服务已接收需求";
const tracked = "正在生成当前版本";

type Job = { id: string; messageId: string; content: string; status: string; updatedAt: string };

function instance(projectId: string) {
  const template = env.DSH_ORIGIN_TEMPLATE;
  const secret = env.DSH_PROJECT_SECRET;
  const local = env.DSH_LOCAL_BROKER;
  if (local && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(local) && secret && secret.length >= 32) {
    return { origin: local, secret, local: true, managedModel: true };
  }
  if (!template || !secret) return null;
  // Only a project id from the ownership-checked database record can select a host.
  if (
    !/^[a-z0-9-]{1,63}$/.test(projectId) ||
    !/^https:\/\/\{projectId\}(?:\.[a-z0-9-]+)+\/?$/i.test(template) ||
    secret.length < 32
  ) {
    throw new ApiError(503, "项目生成服务的配置暂时不可用。");
  }
  return { origin: new URL(template.replace("{projectId}", projectId)).origin, secret, local: false, managedModel: env.DSH_MODEL_GATEWAY === "1" };
}

async function runnerPost(
  target: NonNullable<ReturnType<typeof instance>>,
  projectId: string,
  action: string,
  data: Record<string, unknown>,
) {
  const token = await projectToken(target.secret, projectId);
  return fetch(target.origin + "/__lingchuang/" + action, {
    method: "POST",
    redirect: "manual",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, ...data }),
    signal: AbortSignal.timeout(30000),
  });
}

async function alreadyOpen(db: D1Database, projectId: string) {
  const found = await db
    .prepare(
      "SELECT 1 FROM jobs WHERE project_id = ? AND ((status = 'running' AND detail IN (?,?)) OR status = 'ready') LIMIT 1",
    )
    .bind(projectId, accepted, tracked)
    .first();
  return Boolean(found);
}

async function settleRunning(
  db: D1Database,
  target: NonNullable<ReturnType<typeof instance>>,
  projectId: string,
) {
  const job = await db
    .prepare(
      "SELECT id, message_id AS messageId FROM jobs WHERE project_id=? AND status='running' AND detail=? ORDER BY rowid LIMIT 1",
    )
    .bind(projectId, tracked)
    .first<{ id: string; messageId: string }>();
  if (!job) return false;
  const response = await runnerPost(target, projectId, "progress", { messageId: job.messageId });
  // Older hosted instances report progress only inside the native Web interface.
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("Progress temporarily unavailable");
  const result = (await response.json()) as { state?: string; html?: string; text?: string };
  if (result.state !== "ready" && result.state !== "failed") return true;
  const ready = result.state === "ready";
  const message = (result.text || (ready ? "这一轮修改已完成。" : "生成未完成，请再试一次。")).slice(
    0,
    16000,
  );
  const timestamp = new Date().toISOString();
  const writes: D1PreparedStatement[] = [];
  if (
    ready &&
    typeof result.html === "string" &&
    result.html.trim() &&
    encoder.encode(result.html).length <= 512 * 1024
  ) {
    writes.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO versions(id,project_id,label,html,created_at) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM (SELECT html FROM versions WHERE project_id=? ORDER BY rowid DESC LIMIT 1) WHERE html=?)",
        )
        .bind(job.id, projectId, "对话生成", result.html, timestamp, projectId, result.html),
    );
  }
  writes.push(
    db
      .prepare(
        "INSERT OR IGNORE INTO messages(id,project_id,role,content,created_at) VALUES(?,?,'assistant',?,?)",
      )
      .bind(job.id, projectId, message, timestamp),
  );
  writes.push(
    db
      .prepare("UPDATE jobs SET status=?, detail=?, updated_at=? WHERE id=? AND status='running'")
      .bind(ready ? "ready" : "failed", ready ? null : message, timestamp, job.id),
  );
  await db.batch(writes);
  return false;
}

export async function dispatchNext(db: D1Database, projectId: string) {
  const target = instance(projectId);
  if (!target) return { state: "unconfigured" };
  try {
    if (await settleRunning(db, target, projectId)) return { state: "active", canLaunch: true };
  } catch {
    return { state: "unavailable", canLaunch: await alreadyOpen(db, projectId) };
  }
  // Always pick the earliest unsent turn. A short lease serializes tabs and survives restarts.
  const job = await db
    .prepare(
      "SELECT j.id, j.message_id AS messageId, j.status, j.updated_at AS updatedAt, m.content FROM jobs j " +
        "JOIN messages m ON m.id = j.message_id WHERE j.project_id = ? AND (j.status = 'queued' OR (j.status = 'running' AND j.detail = ?)) ORDER BY j.rowid LIMIT 1",
    )
    .bind(projectId, sending)
    .first<Job>();
  if (!job) {
    const canLaunch = await alreadyOpen(db, projectId);
    return { state: "idle", canLaunch };
  }
  if (target.managedModel && !env.DEEPSEEK_API_KEY && !(await projectHasKey(db, projectId)))
    return { state: "unconfigured" };
  if (!target.managedModel && await projectHasKey(db, projectId))
    return { state: "unconfigured" };
  const leaseTime = new Date().toISOString();
  const stale = new Date(Date.now() - 45000).toISOString();
  const claim = await db
    .prepare(
      "UPDATE jobs SET status = 'running', detail = ?, updated_at = ? WHERE id = ? AND " +
        "(status = 'queued' OR (status = 'running' AND detail = ? AND updated_at < ?))",
    )
    .bind(sending, leaseTime, job.id, sending, stale)
    .run();
  if (claim.meta.changes === 0) return { state: "active", canLaunch: await alreadyOpen(db, projectId) };
  let progressSupported = target.local;
  try {
    const saved = await db
      .prepare("SELECT id,html,label FROM versions WHERE project_id=? ORDER BY rowid DESC LIMIT 1")
      .bind(projectId)
      .first<{ id: string; html: string; label: string }>();
    const response = await runnerPost(target, projectId, target.managedModel ? "managed-handoff" : "handoff", {
      messageId: job.messageId,
      prompt: job.content,
      wantProgress: true,
      ...(saved && saved.label !== "对话生成" && { base: { id: saved.id, html: saved.html } }),
    });
    const body = (await response.json()) as { status?: string; sessionId?: string; progress?: boolean };
    if (!response.ok || body.status !== "accepted" || !body.sessionId)
      throw new Error("Handoff not acknowledged");
    progressSupported ||= body.progress === true;
  } catch {
    await db
      .prepare(
        "UPDATE jobs SET status = 'queued', detail = NULL, updated_at = ? WHERE id = ? AND updated_at = ?",
      )
      .bind(new Date().toISOString(), job.id, leaseTime)
      .run();
    return { state: "unavailable", canLaunch: await alreadyOpen(db, projectId) };
  }
  await db
    .prepare("UPDATE jobs SET status = 'running', detail = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
    .bind(progressSupported ? tracked : accepted, new Date().toISOString(), job.id, leaseTime)
    .run();
  return { state: "active", canLaunch: true, dispatched: true };
}

export function scheduleTurn(db: D1Database, projectId: string) {
  if ((!env.DSH_ORIGIN_TEMPLATE && !env.DSH_LOCAL_BROKER) || !env.DSH_PROJECT_SECRET) return;
  waitUntil(
    (async () => {
      // Pick up concurrent follow-ups after the current request releases the lease.
      for (let i = 0; i < 4; i++) {
        const result = await dispatchNext(db, projectId);
        if (!result.dispatched) break;
      }
    })().catch(() => {
      /* The durable queue is retried on the next visit. */
    }),
  );
}

export async function readPreview(projectId: string) {
  const target = instance(projectId);
  if (!target) return null;
  try {
    const res = await runnerPost(target, projectId, "preview", {});
    if (!res.ok) throw new Error("Preview unavailable");
    const value = (await res.json()) as { html?: unknown };
    if (value.html === null) return null;
    if (typeof value.html !== "string" || encoder.encode(value.html).length > 512 * 1024)
      throw new Error("Invalid preview");
    return value.html;
  } catch {
    throw new ApiError(503, "暂时无法读取预览，请稍后再试。");
  }
}

export async function issueWorkspaceUrl(db: D1Database, projectId: string) {
  const target = instance(projectId);
  if (!target || !(await alreadyOpen(db, projectId))) throw new ApiError(409, "生成工作台尚未就绪。");
  try {
    if (!target.managedModel && await projectHasKey(db, projectId)) throw new Error("Project needs a managed model");
    const res = await runnerPost(target, projectId, target.managedModel ? "managed-launch" : "launch", {});
    const body = (await res.json()) as { url?: string };
    if (!res.ok || !body.url) throw new Error("Launch unavailable");
    const url = new URL(body.url);
    const correctOrigin = target.local
      ? url.protocol === "http:" && url.hostname === "127.0.0.1" && Boolean(url.port)
      : url.origin === target.origin;
    if (
      !correctOrigin ||
      url.username ||
      url.password ||
      url.pathname !== "/__lingchuang/open" ||
      url.search ||
      !url.hash
    )
      throw new Error("Invalid launch URL");
    return url.href;
  } catch {
    throw new ApiError(503, "暂时无法打开生成工作台，请稍后重试。");
  }
}
