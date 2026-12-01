import { agentRunManager } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { platformKey, projectHasKey, PROVIDER_LABELS } from "@/lib/platform/model-key";
import type { Provider } from "@/lib/models";
import { queueStart } from "@/lib/runner/eligibility";
import { wakeQueue } from "@/lib/runner/gateway";

type Context = { params: Promise<{ id: string }> };
export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const { action, jobId } = await readObject(request, 2048);
    if (
      (action !== "resume" && action !== "cancel") ||
      typeof jobId !== "string" ||
      !jobId ||
      jobId.length > 128
    )
      throw new ApiError(400, "请选择要继续或取消的任务。");
    let targetThreadId = id;
    let shouldDrainAfterCancel = false;
    await db.transaction(async (tx) => {
      const { thread } = await requireThread(
        tx,
        request,
        id,
        new URL(request.url).searchParams.get("thread") ?? undefined,
        true,
      );
      targetThreadId = thread.id;
      const job = await tx
        .prepare(
          `SELECT status,provider,detail,created_at AS createdAt,started_at AS startedAt FROM jobs
        WHERE id=? AND project_id=? AND COALESCE(thread_id,project_id)=? FOR UPDATE`,
        )
        .bind(jobId, id, thread.id)
        .first<{
          status: string;
          provider: Provider;
          detail: string | null;
          createdAt: string;
          startedAt: string | null;
        }>();
      if (!job) throw new ApiError(404, "没有找到这条对话中的任务。");
      if (job.createdAt < queueStart()) throw new ApiError(409, "旧环境的历史任务已归档。");
      const now = new Date().toISOString();
      const label = PROVIDER_LABELS[job.provider] ?? job.provider;
      const legacy =
        job.status === "failed" &&
        job.startedAt === null &&
        job.detail ===
          `请在个人中心配置 ${label} 密钥，或请管理员配置同一供应商后重新发送。`;
      if (action === "resume") {
        if (["queued", "running", "ready"].includes(job.status)) return;
        if (job.status !== "waiting_key" && !legacy)
          throw new ApiError(409, "这项任务不能从等待密钥状态继续。");
        if (!(await projectHasKey(tx, id, job.provider)) && !platformKey(job.provider))
          throw new ApiError(409, `请先配置 ${label} 的密钥。`);
        await tx
          .prepare("UPDATE jobs SET status='queued',detail=NULL,updated_at=? WHERE id=?")
          .bind(now, jobId)
          .run();
        return;
      }
      if (!legacy && ["cancelled", "cancelling", "ready", "failed"].includes(job.status)) return;
      const isSandbox = process.env.LC_SANDBOX_AGENT === "1";
      const activelyRunningInMemory = isSandbox ? agentRunManager.isRunning(jobId) : job.status === "running";
      const nextStatus = activelyRunningInMemory ? "cancelling" : "cancelled";
      const nextDetail = activelyRunningInMemory
        ? "正在停止本轮生成"
        : job.status === "queued"
          ? "已取消排队，需求保留在此对话中。"
          : "已取消，需求保留在此对话中。";
      await tx
        .prepare("UPDATE jobs SET status=?,detail=?,cancel_requested_at=?,updated_at=? WHERE id=?")
        .bind(nextStatus, nextDetail, now, now, jobId)
        .run();
      if (isSandbox && !activelyRunningInMemory && job.status === "running") {
        shouldDrainAfterCancel = true;
      }
    });
    if (action === "cancel") {
      agentRunManager.cancel(jobId);
      if (shouldDrainAfterCancel) {
        void agentRunManager.drainNextQueued(id, targetThreadId);
      }
    }
    if (process.env.LC_SANDBOX_AGENT !== "1") {
      wakeQueue(db);
    }
    return reply({ ok: true });
  });
}
