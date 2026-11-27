import { env, waitUntil } from "cloudflare:workers";
import { ApiError } from "@/lib/platform/http";

const encoder = new TextEncoder();
const sending = "正在向生成服务发送需求";
const accepted = "生成服务已接收需求";

type Job = { id: string; messageId: string; content: string; status: string; updatedAt: string };

function instance(projectId: string) {
  const template = env.DSH_ORIGIN_TEMPLATE;
  const secret = env.DSH_PROJECT_SECRET;
  if (!template || !secret) return null;
  // Only a project id from the ownership-checked database record can select a host.
  if (!/^[a-z0-9-]{1,63}$/.test(projectId) || !/^https:\/\/\{projectId\}(?:\.[a-z0-9-]+)+\/?$/i.test(template) || secret.length < 32) {
    throw new ApiError(503, "项目生成服务的配置暂时不可用。");
  }
  return { origin: new URL(template.replace("{projectId}", projectId)).origin, secret };
}

async function runnerPost(target: NonNullable<ReturnType<typeof instance>>, projectId: string, action: string, data: Record<string, string>) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(target.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode("lingchuang-harness:" + projectId));
  const token = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  return fetch(target.origin + "/__lingchuang/" + action, {
    method: "POST",
    redirect: "manual",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, ...data }),
    signal: AbortSignal.timeout(15000),
  });
}

async function alreadyOpen(db: D1Database, projectId: string) {
  const found = await db.prepare("SELECT 1 FROM jobs WHERE project_id = ? AND ((status = 'running' AND detail = ?) OR status = 'ready') LIMIT 1")
    .bind(projectId, accepted).first();
  return Boolean(found);
}

export async function dispatchNext(db: D1Database, projectId: string) {
  const target = instance(projectId);
  if (!target) return { state: "unconfigured" };
  // Always pick the earliest unsent turn. A short lease serializes tabs and survives restarts.
  const job = await db.prepare(
    "SELECT j.id, j.message_id AS messageId, j.status, j.updated_at AS updatedAt, m.content FROM jobs j " +
    "JOIN messages m ON m.id = j.message_id WHERE j.project_id = ? AND (j.status = 'queued' OR (j.status = 'running' AND j.detail = ?)) ORDER BY j.rowid LIMIT 1"
  ).bind(projectId, sending).first<Job>();
  if (!job) {
    const canLaunch = await alreadyOpen(db, projectId);
    return { state: canLaunch ? "active" : "idle", canLaunch };
  }
  const leaseTime = new Date().toISOString();
  const stale = new Date(Date.now() - 45000).toISOString();
  const claim = await db.prepare(
    "UPDATE jobs SET status = 'running', detail = ?, updated_at = ? WHERE id = ? AND " +
    "(status = 'queued' OR (status = 'running' AND detail = ? AND updated_at < ?))"
  ).bind(sending, leaseTime, job.id, sending, stale).run();
  if (claim.meta.changes === 0) return { state: "active", canLaunch: await alreadyOpen(db, projectId) };
  try {
    const response = await runnerPost(target, projectId, "handoff", { messageId: job.messageId, prompt: job.content });
    const body = await response.json() as { status?: string; sessionId?: string };
    if (!response.ok || body.status !== "accepted" || !body.sessionId) throw new Error("Handoff not acknowledged");
  } catch {
    await db.prepare("UPDATE jobs SET status = 'queued', detail = NULL, updated_at = ? WHERE id = ? AND updated_at = ?")
      .bind(new Date().toISOString(), job.id, leaseTime).run();
    return { state: "unavailable", canLaunch: await alreadyOpen(db, projectId) };
  }
  await db.prepare("UPDATE jobs SET status = 'running', detail = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
    .bind(accepted, new Date().toISOString(), job.id, leaseTime).run();
  return { state: "active", canLaunch: true, dispatched: true };
}

export function scheduleTurn(db: D1Database, projectId: string) {
  if (!env.DSH_ORIGIN_TEMPLATE || !env.DSH_PROJECT_SECRET) return;
  waitUntil((async () => {
    // Pick up concurrent follow-ups after the current request releases the lease.
    for (let i = 0; i < 4; i++) {
      const result = await dispatchNext(db, projectId);
      if (!result.dispatched) break;
    }
  })().catch(() => { /* The durable queue is retried on the next visit. */ }));
}

export async function readPreview(projectId: string) {
  const target = instance(projectId);
  if (!target) return null;
  try {
    const res = await runnerPost(target, projectId, "preview", {});
    if (!res.ok) throw new Error("Preview unavailable");
    const value = await res.json() as { html?: unknown };
    if (value.html === null) return null;
    if (typeof value.html !== "string" || encoder.encode(value.html).length > 512 * 1024) throw new Error("Invalid preview");
    return value.html;
  } catch {
    throw new ApiError(503, "暂时无法读取预览，请稍后再试。");
  }
}

export async function issueWorkspaceUrl(db: D1Database, projectId: string) {
  const target = instance(projectId);
  if (!target || !(await alreadyOpen(db, projectId))) throw new ApiError(409, "生成工作台尚未就绪。");
  try {
    const res = await runnerPost(target, projectId, "launch", {});
    const body = await res.json() as { url?: string };
    if (!res.ok || !body.url) throw new Error("Launch unavailable");
    const url = new URL(body.url);
    if (url.origin !== target.origin || url.username || url.password || url.pathname !== "/__lingchuang/open" || url.search || !url.hash) throw new Error("Invalid launch URL");
    return url.href;
  } catch {
    throw new ApiError(503, "暂时无法打开生成工作台，请稍后重试。");
  }
}
