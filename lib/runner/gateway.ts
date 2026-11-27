import { queueStart } from "./eligibility";
import type { PlatformDatabase } from "@/db";
import { type ModelSelection } from "@/lib/models";
import { projectHasKey, platformKey, PROVIDER_LABELS } from "@/lib/platform/model-key";
import { ApiError } from "@/lib/platform/http";
import { projectToken } from "./project-token";

const encoder = new TextEncoder();
const sending = "正在向生成服务发送需求";
const accepted = "生成服务已接收需求";
const tracked = "正在生成当前版本";

type Job = ModelSelection & { id: string; messageId: string; content: string; status: string; updatedAt: string };

function instance(projectId: string) {
  const template = process.env.DSH_ORIGIN_TEMPLATE;
  const secret = process.env.DSH_PROJECT_SECRET;
  const local = process.env.DSH_LOCAL_BROKER;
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
  return { origin: new URL(template.replace("{projectId}", projectId)).origin, secret, local: false, managedModel: process.env.DSH_MODEL_GATEWAY === "1" };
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
    signal: AbortSignal.timeout(target.managedModel ? 105_000 : 30_000),
  });
}

async function alreadyOpen(db: PlatformDatabase, projectId: string) {
  const found = await db
    .prepare(
      "SELECT 1 FROM jobs WHERE project_id = ? AND ((status = 'running' AND detail IN (?,?)) OR status = 'ready') LIMIT 1",
    )
    .bind(projectId, accepted, tracked)
    .first();
  return Boolean(found);
}

async function settleRunning(
  db: PlatformDatabase,
  target: NonNullable<ReturnType<typeof instance>>,
  projectId: string,
) {
  const job = await db
    .prepare(
      "SELECT id, message_id AS messageId FROM jobs WHERE project_id=? AND status='running' AND created_at>=? AND detail=? ORDER BY seq LIMIT 1",
    )
    .bind(projectId, queueStart(), tracked)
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
  await db.transaction(async tx => {
    await tx.prepare("SELECT id FROM projects WHERE id=? FOR UPDATE").bind(projectId).first();
    const current = await tx.prepare("SELECT status FROM jobs WHERE id=? FOR UPDATE").bind(job.id).first<string>("status");
    if (current !== "running") return;
    if (ready && typeof result.html === "string" && result.html.trim() && encoder.encode(result.html).length <= 512 * 1024) {
      const latest = await tx.prepare("SELECT html FROM versions WHERE project_id=? ORDER BY seq DESC LIMIT 1")
        .bind(projectId).first<string>("html");
      if (latest !== result.html) await tx.prepare("INSERT INTO versions(id,project_id,label,html,created_at) VALUES(?,?,?,?,?)")
        .bind(job.id, projectId, "对话生成", result.html, timestamp).run();
    }
    await tx.prepare("INSERT INTO messages(id,project_id,role,content,created_at) VALUES(?,?,'assistant',?,?)")
      .bind(job.id, projectId, message, timestamp).run();
    await tx.prepare("UPDATE jobs SET status=?, detail=?, updated_at=? WHERE id=?")
      .bind(ready ? "ready" : "failed", ready ? null : message, timestamp, job.id).run();
  });
  return false;
}

interface DispatchResult { state: string; detail?: string; canLaunch?: boolean; dispatched?: boolean }
type Claim = { job: Job; leaseTime: string } | { response: DispatchResult };

async function claimJob(db: PlatformDatabase, projectId: string, managed: boolean): Promise<Claim> {
  return db.transaction(async tx => {
    await tx.prepare("SELECT id FROM projects WHERE id=? FOR UPDATE").bind(projectId).first();
    // Checking the preceding turn and claiming its successor share the same project lock.
    const active = await tx.prepare("SELECT 1 FROM jobs WHERE project_id=? AND status='running' AND created_at>=? AND detail=? LIMIT 1")
      .bind(projectId, queueStart(), tracked).first();
    if (active) return { response: { state: "active", canLaunch: true } };
    const job = await tx.prepare(
      "SELECT j.id,j.message_id AS messageId,j.status,j.updated_at AS updatedAt,j.provider,j.model,m.content " +
      "FROM jobs j JOIN messages m ON m.id=j.message_id WHERE j.project_id=? AND j.created_at>=? AND " +
      "(j.status='queued' OR (j.status='running' AND j.detail=?)) ORDER BY j.seq LIMIT 1",
    ).bind(projectId, queueStart(), sending).first<Job>();
    if (!job) return { response: { state: "idle", canLaunch: await alreadyOpen(tx, projectId) } };
    const now = Date.now();
    if (job.status === "running" && Date.parse(job.updatedAt) + (managed ? 125_000 : 45_000) > now)
      return { response: { state: "active", canLaunch: await alreadyOpen(tx, projectId) } };
    const leaseTime = new Date(now).toISOString();
    const personal = await projectHasKey(tx, projectId, job.provider);
    if (managed ? (!personal && !platformKey(job.provider)) : (personal || job.provider !== "deepseek")) {
      const detail = `请在个人中心配置 ${PROVIDER_LABELS[job.provider]} 密钥，或请管理员配置同一供应商后重新发送。`;
      await tx.prepare("UPDATE jobs SET status='failed',detail=?,updated_at=? WHERE id=?").bind(detail,leaseTime,job.id).run();
      return { response: { state: "unconfigured", detail } };
    }
    await tx.prepare("UPDATE jobs SET status='running',detail=?,updated_at=? WHERE id=?")
      .bind(sending,leaseTime,job.id).run();
    return {job,leaseTime};
  });
}

export async function dispatchNext(db: PlatformDatabase, projectId: string): Promise<DispatchResult> {
  const target = instance(projectId);
  if (!target) return { state: "unconfigured" };
  try {
    if (await settleRunning(db, target, projectId)) return { state: "active", canLaunch: true };
  } catch {
    return { state: "unavailable", canLaunch: await alreadyOpen(db, projectId) };
  }
  const claim = await claimJob(db, projectId, target.managedModel);
  if ("response" in claim) return claim.response;
  const {job,leaseTime} = claim;
  let progressSupported = target.local;
  try {
    const saved = await db
      .prepare("SELECT id,html,label FROM versions WHERE project_id=? ORDER BY seq DESC LIMIT 1")
      .bind(projectId)
      .first<{ id: string; html: string; label: string }>();
    const response = await runnerPost(target, projectId, target.managedModel ? "managed-handoff" : "handoff", {
      messageId: job.messageId,
      prompt: job.content,
      provider: job.provider, model: job.model,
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

export function scheduleTurn(db: PlatformDatabase, projectId: string) {
  if ((!process.env.DSH_ORIGIN_TEMPLATE && !process.env.DSH_LOCAL_BROKER) || !process.env.DSH_PROJECT_SECRET) return;
  void dispatchNext(db, projectId).catch(() => { /* The server poller retries durable jobs. */ });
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

export async function issueWorkspaceUrl(db: PlatformDatabase, projectId: string) {
  const target = instance(projectId);
  if (!target || !(await alreadyOpen(db, projectId))) throw new ApiError(409, "生成工作台尚未就绪。");
  try {
    if (!target.managedModel) {
      const provider = await db.prepare("SELECT provider FROM projects WHERE id=?").bind(projectId).first<ModelSelection["provider"]>("provider");
      if (!provider || provider !== "deepseek" || await projectHasKey(db, projectId, provider)) throw new Error("Project needs a managed model");
    }
    const res = await runnerPost(target, projectId, target.managedModel ? "managed-launch" : "launch", {});
    const body = (await res.json()) as { url?: string };
    if (!res.ok || !body.url) throw new Error("Launch unavailable");
    if (target.local && body.url.startsWith("/")) {
      const url = new URL(body.url, "http://runtime.invalid");
      if (url.origin !== "http://runtime.invalid" || url.pathname !== "/runtime/" + projectId + "/__lingchuang/open" ||
          url.search || !/^#[A-Za-z0-9_-]{43}$/.test(url.hash)) throw new Error("Invalid project editor path");
      return url.pathname + url.hash;
    }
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
