import type { PlatformDatabase } from "@/db";
import type { ModelSelection } from "@/lib/models";
import { platformKey, projectHasKey } from "@/lib/platform/model-key";
import { readThread } from "@/lib/platform/threads";
import { queueStart } from "./eligibility";

export const sending = "正在向生成服务发送需求";
export const checking = "正在核对生成服务的接收回执";
export const accepted = "生成服务已接收需求";
export const tracked = "正在生成当前版本";
export const capacity = "正在等待可用的运行名额";
export const expired = "本轮已达到执行时限，正在停止生成";

export interface Job extends ModelSelection {
  id: string;
  projectId: string;
  threadId: string;
  messageId: string;
  baseVersionId: string | null;
  startedAt: string | null;
  updatedAt: string;
  activityRevision: number;
  status: string;
  detail: string | null;
}
export const jobFields = `j.id,j.project_id AS projectId,COALESCE(j.thread_id,j.project_id) AS threadId,
  j.message_id AS messageId,j.base_version_id AS baseVersionId,j.started_at AS startedAt,
  j.updated_at AS updatedAt,j.activity_revision AS activityRevision,j.provider,j.model,j.status,j.detail`;

function positiveSetting(name: string, fallback: number, maximum: number) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error("Invalid " + name);
  return value;
}
export const totalSlots = () => positiveSetting("LC_QUEUE_SLOTS", 2, 128);
export const taskTimeout = () => positiveSetting("LC_JOB_TIMEOUT_MS", 15 * 60_000, 86_400_000);

export async function queuePositions(db: PlatformDatabase, threadId: string) {
  const rows = await db
    .prepare(
      `WITH candidates AS (
      SELECT j.id,COALESCE(j.thread_id,j.project_id) AS threadId,j.seq,
             COALESCE(q.last_started_at,'') AS lastStart,
             ROW_NUMBER() OVER (PARTITION BY COALESCE(o.account_id,o.id) ORDER BY j.seq) AS ownerPosition
      FROM jobs j JOIN projects p ON p.id=j.project_id JOIN owners o ON o.id=p.owner_id
      LEFT JOIN queue_tenants q ON q.tenant_key=COALESCE(o.account_id,o.id)
      WHERE j.status='queued' AND j.created_at>=?
    ), numbered AS (
      SELECT id,threadId, ROW_NUMBER() OVER(ORDER BY ownerPosition,lastStart,seq) AS place FROM candidates
    ) SELECT id,place FROM numbered WHERE threadId=?`,
    )
    .bind(queueStart(), threadId)
    .all<{ id: string; place: number }>();
  return new Map(rows.results.map((row) => [row.id, Number(row.place)]));
}

type Admission = { kind: "start"; job: Job } | { kind: "skip" } | null;

// All web processes and browser-triggered wakeups share one short database lock.
// No network operation takes place while a slot or a branch head is being reserved.
export async function claimNext(db: PlatformDatabase, managed: boolean): Promise<Admission> {
  const limit = totalSlots();
  const tenantLimit = Math.min(limit, positiveSetting("LC_QUEUE_USER_SLOTS", limit, 128));
  return db.transaction(async (tx) => {
    const lock = await tx.prepare("SELECT id FROM queue_lock WHERE id=1 FOR UPDATE").first();
    if (!lock) throw Error("Queue lock is missing");
    const job = await tx
      .prepare(
        `WITH active_queue AS (
        SELECT ${jobFields},j.seq,COALESCE(o.account_id,o.id) AS tenant,
          ROW_NUMBER() OVER (PARTITION BY COALESCE(j.thread_id,j.project_id) ORDER BY j.seq) AS turnOrder
        FROM jobs j JOIN projects p ON p.id=j.project_id JOIN owners o ON o.id=p.owner_id
        WHERE j.created_at>=? AND (j.status IN ('queued','waiting_key','cancelling') OR
          (j.status='running' AND COALESCE(j.detail,'')<>?))
      ), occupied AS (
        SELECT tenant,COUNT(*) AS slots FROM active_queue WHERE status IN ('running','cancelling') GROUP BY tenant
      )
      SELECT a.* FROM active_queue a LEFT JOIN occupied u ON u.tenant=a.tenant
      LEFT JOIN queue_tenants q ON q.tenant_key=a.tenant
      WHERE a.turnOrder=1 AND a.status='queued'
        AND (COALESCE(a.detail,'')<>? OR a.updatedAt<=?)
        AND (SELECT COALESCE(SUM(slots),0) FROM occupied) < ?
        AND COALESCE(u.slots,0) < ?
      ORDER BY COALESCE(u.slots,0),COALESCE(q.last_started_at,''),a.seq LIMIT 1`,
      )
      .bind(queueStart(), accepted, capacity, new Date(Date.now() - 4000).toISOString(), limit, tenantLimit)
      .first<Job & { tenant: string }>();
    if (!job) return null;
    await tx.prepare("SELECT id FROM projects WHERE id=? FOR UPDATE").bind(job.projectId).first();
    const thread = await readThread(tx, job.projectId, job.threadId, true);
    const current = await tx
      .prepare("SELECT status FROM jobs WHERE id=? FOR UPDATE")
      .bind(job.id)
      .first<string>("status");
    if (current !== "queued") return { kind: "skip" };
    const now = new Date().toISOString();
    const personal = await projectHasKey(tx, job.projectId, job.provider);
    if (managed && !personal && !platformKey(job.provider)) {
      await tx
        .prepare("UPDATE jobs SET status='waiting_key',detail=?,updated_at=? WHERE id=?")
        .bind("需求已保存，配置所选供应商的密钥后可继续本轮。", now, job.id)
        .run();
      return { kind: "skip" };
    }
    if (!managed && (personal || job.provider !== "deepseek")) {
      await tx
        .prepare("UPDATE jobs SET status='failed',detail=?,updated_at=? WHERE id=?")
        .bind("此生成实例需要接入平台模型网关。", now, job.id)
        .run();
      return { kind: "skip" };
    }
    // When a handoff is retried after a confirmed non-admission, reuse its exact base.
    const baseVersionId = job.startedAt ? job.baseVersionId : thread.headVersionId;
    await tx
      .prepare(
        "UPDATE jobs SET status='running', detail=?,base_version_id=?,started_at=COALESCE(started_at,?),updated_at=? WHERE id=?",
      )
      .bind(sending, baseVersionId, now, now, job.id)
      .run();
    await tx
      .prepare(
        `INSERT INTO queue_tenants(tenant_key,last_started_at) VALUES (?,?)
      ON DUPLICATE KEY UPDATE last_started_at=?`,
      )
      .bind(job.tenant, now, now)
      .run();
    return {
      kind: "start",
      job: {
        ...job,
        startedAt: job.startedAt ?? now,
        updatedAt: now,
        baseVersionId,
        status: "running",
        detail: sending,
      },
    };
  });
}

export function logTask(event: string, job: Job, fields: Record<string, string | number | null> = {}) {
  console.info(
    JSON.stringify({ event, project: job.projectId, thread: job.threadId, task: job.id, ...fields }),
  );
}
