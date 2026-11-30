import { queueStart } from "./eligibility";
import type { PlatformDatabase } from "@/db";
import type { ModelSelection } from "@/lib/models";
import { readThread, writeGeneratedVersion } from "@/lib/platform/threads";
import {
  accepted,
  capacity,
  checking,
  claimNext,
  expired,
  jobFields,
  logTask,
  sending,
  taskTimeout,
  totalSlots,
  tracked,
  type Job,
} from "./scheduler";
import { projectHasKey } from "@/lib/platform/model-key";
import { ApiError } from "@/lib/platform/http";
import { projectToken } from "./project-token";
import { submittedBundle, readBundle, renderBundle } from "@/lib/platform/version-source";
import type { WebBundle } from "@/shared/web-bundle.mjs";
import { sanitizeActivity } from "@/shared/job-activity.mjs";

const encoder = new TextEncoder();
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
  return {
    origin: new URL(template.replace("{projectId}", projectId)).origin,
    secret,
    local: false,
    managedModel: process.env.DSH_MODEL_GATEWAY === "1",
  };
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

interface Receipt {
  state?: "missing" | "pending" | "running" | "ready" | "failed" | "cancelled";
  accepted?: boolean;
  html?: string;
  bundle?: unknown;
  activity?: unknown;
  text?: string;
}
type Target = NonNullable<ReturnType<typeof instance>>;

async function alreadyOpen(db: PlatformDatabase, projectId: string, threadId: string) {
  const row = await db
    .prepare(
      `
    SELECT 1 FROM jobs WHERE project_id=? AND COALESCE(thread_id,project_id)=?
      AND (status='ready' OR (status='running' AND detail IN (?,?))) LIMIT 1`,
    )
    .bind(projectId, threadId, accepted, tracked)
    .first();
  return Boolean(row);
}

async function setDeliveryState(db: PlatformDatabase, job: Job, status: string, detail: string) {
  await db
    .prepare("UPDATE jobs SET status=?,detail=?,updated_at=? WHERE id=? AND status='running' AND updated_at=?")
    .bind(status, detail, new Date().toISOString(), job.id, job.updatedAt)
    .run();
}

async function deliver(db: PlatformDatabase, job: Job) {
  const target = instance(job.threadId);
  if (!target) return;
  // Only an explicit pre-admission rejection permits an immediate requeue. An
  // interrupted connection may mean the runtime has already admitted the message.
  try {
    const material = await db
      .prepare(
        `SELECT m.content,j.created_at AS createdAt,j.goal_snapshot AS goalSnapshot,v.html FROM jobs j
      JOIN messages m ON m.id=j.message_id AND m.project_id=j.project_id
      LEFT JOIN versions v ON v.project_id=j.project_id AND v.id=j.base_version_id
      WHERE j.id=? AND j.status='running'`,
      )
      .bind(job.id)
      .first<{ content: string; createdAt: string; html: string | null; goalSnapshot: string | null }>();
    if (!material) return;
    logTask("generation.start", job, {
      waitMs: Math.max(0, Date.parse(job.updatedAt) - Date.parse(material.createdAt)),
    });
    const baseBundle = job.baseVersionId && material.html !== null ? await readBundle(db, job.projectId, job.baseVersionId) : null;
    const res = await runnerPost(target, job.threadId, target.managedModel ? "managed-handoff" : "handoff", {
      messageId: job.messageId,
      prompt: material.content,
      ...(material.goalSnapshot && {goal: JSON.parse(material.goalSnapshot)}),
      provider: job.provider,
      model: job.model,
      wantProgress: true,
      ...(job.baseVersionId && material.html !== null ? { base: {
        id: job.baseVersionId, html: baseBundle?.files["index.html"] ?? material.html,
        bundle: baseBundle,
      }} : target.managedModel ? {base: null} : {}),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      status?: string;
      sessionId?: string;
      progress?: boolean;
    };
    if (
      (res.status === 429 && body.error === "capacity") ||
      (res.status === 409 &&
        [body.error, body.status].some((code) => code === "turn_busy" || code === "session_busy"))
    ) {
      await setDeliveryState(db, job, "queued", capacity);
      return;
    }
    if (!res.ok || body.status !== "accepted" || !body.sessionId) throw Error("Handoff not acknowledged");
    await setDeliveryState(db, job, "running", target.local || body.progress ? tracked : accepted);
  } catch {
    await setDeliveryState(db, job, "running", checking);
  }
}

async function saveActivity(db: PlatformDatabase, job: Job, receipt: Receipt) {
  const activity = sanitizeActivity(receipt.activity);
  if (!activity || activity.revision <= job.activityRevision) return;
  // A delayed progress reply must not replace a newer revision, reopen a terminal
  // job or refresh the dispatch lease (updated_at).
  await db.prepare(`UPDATE jobs SET activity_revision=?,activity_snapshot=?
    WHERE id=? AND project_id=? AND message_id=? AND COALESCE(thread_id,project_id)=?
      AND activity_revision<? AND status IN ('running','cancelling')`)
    .bind(activity.revision, JSON.stringify(activity), job.id, job.projectId, job.messageId, job.threadId, activity.revision).run();
}

async function finish(db: PlatformDatabase, job: Job, receipt: Receipt) {
  const at = new Date().toISOString();
  const finished = await db.transaction(async (tx) => {
    await tx.prepare("SELECT id FROM projects WHERE id=? FOR UPDATE").bind(job.projectId).first();
    await readThread(tx, job.projectId, job.threadId, true);
    const row = await tx
      .prepare("SELECT status,detail FROM jobs WHERE id=? FOR UPDATE")
      .bind(job.id)
      .first<{ status: string; detail: string | null }>();
    if (!row || !["running", "cancelling"].includes(row.status)) return null;
    await saveActivity(tx, job, receipt);
    const cancelled = receipt.state === "cancelled";
    const timeout = cancelled && row.detail === expired;
    let status = receipt.state === "ready" ? "ready" : cancelled && !timeout ? "cancelled" : "failed";
    let detail = timeout ? "本轮生成超时，已停止。" : cancelled ? "本轮已取消。" : receipt.text;
    let cause = timeout ? "timeout" : cancelled ? "cancelled" : null;
    if (status === "failed" && !timeout) {
      const usage = await tx
        .prepare(
          `SELECT failure_kind AS kind FROM model_usage
        WHERE job_id=? AND project_id=? AND thread_id=? ORDER BY created_at DESC,id DESC LIMIT 1`,
        )
        .bind(job.id, job.projectId, job.threadId)
        .first<{ kind: string | null }>();
      cause = usage?.kind ?? "runtime";
      if (cause === "rate_limit") detail = "模型供应商正在限流，本轮已停止。稍后可以重新发送。";
      if (cause === "credentials") detail = "模型供应商拒绝了密钥，请检查个人中心的配置。";
      if (cause === "credit") detail = "模型供应商余额不足，请检查使用的供应商账号。";
    }
    if (
      status === "ready" &&
      receipt.html != null &&
      (typeof receipt.html !== "string" ||
        !receipt.html.trim() ||
        encoder.encode(receipt.html).length > 512 * 1024)
    ) {
      status = "failed";
      cause = "invalid_preview";
      detail = "生成的网页为空或超过 512 KB，请在本对话中调整后重试。";
    }
    let bundle: WebBundle | null = null;
    if (status === "ready") {
      try {
        if (receipt.bundle != null) {
          bundle = submittedBundle(receipt.bundle);
          if (receipt.html !== await renderBundle(bundle)) throw Error("Rendered artifact differs from source");
        } else if (typeof receipt.html === "string" && job.baseVersionId && await readBundle(tx, job.projectId, job.baseVersionId)) {
          throw new Error("Incomplete full-stack receipt");
        }
      } catch {
        status = "failed";
        cause = "invalid_bundle";
        detail = "生成器未返回完整、有效的项目源码。先前的版本已保留。";
      }
    }
    const html = receipt.html;
    if (status === "ready" && typeof html === "string") {
      const result = await writeGeneratedVersion(tx, {
        projectId: job.projectId,
        threadId: job.threadId,
        jobId: job.id,
        baseVersionId: job.baseVersionId,
        html, bundle,
        at,
      });
      if (result === "conflict") detail = "草稿基线已更新。本轮结果已单独保存在版本历史中。";
    }
    const message = (
      detail || (status === "ready" ? "这一轮修改已完成。" : "生成未完成，请检查运行状态。")
    ).slice(0, 16000);
    await tx
      .prepare(
        "INSERT INTO messages(id,project_id,thread_id,role,content,created_at) VALUES(?,?,?,'assistant',?,?)",
      )
      .bind(job.id, job.projectId, job.threadId, message, at)
      .run();
    await tx
      .prepare("UPDATE jobs SET status=?,detail=?,updated_at=? WHERE id=?")
      .bind(status, status === "ready" ? null : message, at, job.id)
      .run();
    return { status, cause };
  });
  if (finished)
    logTask("generation.finish", job, {
      ...finished,
      durationMs: job.startedAt ? Math.max(0, Date.parse(at) - Date.parse(job.startedAt)) : null,
    });
}

async function receiptFor(target: Target, job: Job, action: string): Promise<Receipt | null> {
  const res = await runnerPost(target, job.threadId, action, { messageId: job.messageId });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return res.json();
}
async function reconcileJob(db: PlatformDatabase, job: Job) {
  const target = instance(job.threadId);
  if (!target || (job.detail === accepted && job.status === "running")) return;
  const time = Date.now();
  if (job.status === "running" && job.startedAt && time - Date.parse(job.startedAt) > taskTimeout()) {
    const at = new Date(time).toISOString();
    await db
      .prepare(
        "UPDATE jobs SET status='cancelling',detail=?,cancel_requested_at=?,updated_at=? WHERE id=? AND status='running'",
      )
      .bind(expired, at, at, job.id)
      .run();
    job = { ...job, status: "cancelling", detail: expired };
  }
  let receipt: Receipt | null;
  if (job.status === "cancelling") {
    receipt = await receiptFor(target, job, "cancel");
  } else if (job.detail === tracked) {
    receipt = await receiptFor(target, job, "progress");
  } else {
    const lease = job.detail === checking ? 4000 : target.managedModel ? 125000 : 45000;
    // A replacement web process can read an accepted receipt immediately. Give
    // the original handoff its full lease only before treating absence as final.
    const age = time - Date.parse(job.updatedAt);
    if (age < 4000 || (job.detail === sending && dispatching.has(job.id))) return;
    receipt = await receiptFor(target, job, "receipt");
    if (receipt?.state === "missing" && receipt.accepted === false && age >= lease) {
      await setDeliveryState(db, job, "queued", capacity);
      return;
    }
    if (receipt?.accepted && (receipt.state === "running" || receipt.state === "pending")) {
      await saveActivity(db, job, receipt);
      await setDeliveryState(db, job, "running", tracked);
      return;
    }
  }
  if (receipt && ["ready", "failed", "cancelled"].includes(receipt.state || "")) await finish(db, job, receipt);
  else if (receipt?.state === "running" || receipt?.state === "pending") await saveActivity(db, job, receipt);
}

export async function synchronizeJobs(db: PlatformDatabase, threadId?: string) {
  const active = await db
    .prepare(
      `SELECT ${jobFields} FROM jobs j WHERE j.created_at>=?
    AND (j.status='cancelling' OR (j.status='running' AND COALESCE(j.detail,'')<>?))
    ${threadId ? "AND COALESCE(j.thread_id,j.project_id)=?" : ""}
    ORDER BY j.updated_at,j.seq LIMIT 256`,
    )
    .bind(queueStart(), accepted, ...(threadId ? [threadId] : []))
    .all<Job>();
  // A slow or unavailable runtime must not hold the other tenants' slots hostage.
  for (const job of active.results) {
    if (inProgress.has(job.id)) continue;
    inProgress.add(job.id);
    void reconcileJob(db, job)
      .catch(() => {})
      .finally(() => inProgress.delete(job.id));
  }
}
const inProgress = new Set<string>();
const dispatching = new Set<string>();
const pumps = new WeakMap<PlatformDatabase, { again: boolean }>();
export function wakeQueue(db: PlatformDatabase) {
  const config = instance("00000000-0000-4000-8000-000000000000");
  if (!config) return;
  const existing = pumps.get(db);
  if (existing) {
    existing.again = true;
    return;
  }
  const state = { again: true };
  pumps.set(db, state);
  void (async () => {
    try {
      do {
        state.again = false;
        for (let count = 0; count < totalSlots() + 8; count++) {
          const outcome = await claimNext(db, config.managedModel);
          if (!outcome) break;
          if (outcome.kind === "start") {
            const { job } = outcome;
            dispatching.add(job.id);
            void deliver(db, job)
              .catch(() => {
                /* The next tick checks the durable receipt. */
              })
              .finally(() => dispatching.delete(job.id));
          }
        }
      } while (state.again);
    } catch (error) {
      console.error(
        "Queue admission failed",
        error instanceof Error && "code" in error ? error.code : "UNAVAILABLE",
      );
    } finally {
      pumps.delete(db);
    }
  })();
}

export async function dispatchNext(db: PlatformDatabase, projectId: string, threadId = projectId) {
  if (!instance(threadId)) return { state: "unconfigured", canLaunch: false };
  wakeQueue(db);
  if (!process.env.LC_QUEUE_SINCE) await synchronizeJobs(db, threadId);
  const canLaunch = await alreadyOpen(db, projectId, threadId);
  const active = await db
    .prepare(
      `SELECT 1 FROM jobs WHERE project_id=? AND COALESCE(thread_id,project_id)=?
    AND created_at>=? AND status IN ('queued','running','cancelling') LIMIT 1`,
    )
    .bind(projectId, threadId, queueStart())
    .first();
  return { state: active ? "active" : "idle", canLaunch };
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

export async function issueWorkspaceUrl(db: PlatformDatabase, projectId: string, threadId = projectId) {
  const target = instance(threadId);
  if (!target || !(await alreadyOpen(db, projectId, threadId))) throw new ApiError(409, "生成工作台尚未就绪。");
  try {
    if (!target.managedModel) {
      const provider = await db
        .prepare("SELECT provider FROM projects WHERE id=?")
        .bind(projectId)
        .first<ModelSelection["provider"]>("provider");
      if (!provider || provider !== "deepseek" || (await projectHasKey(db, projectId, provider)))
        throw new Error("Project needs a managed model");
    }
    const res = await runnerPost(target, threadId, target.managedModel ? "managed-launch" : "launch", {});
    const body = (await res.json()) as { url?: string };
    if (!res.ok || !body.url) throw new Error("Launch unavailable");
    if (target.local && body.url.startsWith("/")) {
      const url = new URL(body.url, "http://runtime.invalid");
      if (
        url.origin !== "http://runtime.invalid" ||
        url.pathname !== "/runtime/" + threadId + "/__lingchuang/open" ||
        url.search ||
        !/^#[A-Za-z0-9_-]{43}$/.test(url.hash)
      )
        throw new Error("Invalid project editor path");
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
