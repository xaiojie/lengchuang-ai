import { agentRunManager } from "@/lib/agent/run-manager";
import { isV2Snapshot } from "@/lib/agent/types";
import { isLaunchProvider, type Provider, type ReasoningEffort } from "@/lib/models";
import { requireThread } from "@/lib/platform/access";
import { ApiError, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const jobId = url.searchParams.get("jobId")?.trim() || "";
    if (!jobId) throw new ApiError(400, "缺少任务标识 jobId。");

    const { thread } = await requireThread(db, request, id, threadParam);

    // Ensure the requested job belongs to this project & thread
    const row = await db
      .prepare(
        `SELECT j.id, j.message_id AS messageId, j.status, j.provider, j.model,
                j.reasoning_effort AS reasoningEffort, j.activity_snapshot AS snapshot,
                j.preview_url AS previewUrl, m.content AS prompt
           FROM jobs j
           JOIN messages m ON m.id = j.message_id AND m.project_id = j.project_id
          WHERE j.id = ? AND j.project_id = ? AND COALESCE(j.thread_id, j.project_id) = ?`,
      )
      .bind(jobId, id, thread.id)
      .first<{
        id: string;
        messageId: string;
        status: string;
        provider: string;
        model: string;
        reasoningEffort: ReasoningEffort | null;
        snapshot: string | null;
        previewUrl: string | null;
        prompt: string;
      }>();

    if (!row) throw new ApiError(404, "未找到该生成任务。");

    // If queued and sandbox agent is enabled, start execution immediately
    if (process.env.LC_SANDBOX_AGENT === "1" && row.status === "queued" && !agentRunManager.isRunning(jobId)) {
      const provider: Provider = isLaunchProvider(row.provider) ? row.provider : "deepseek";
      agentRunManager.startJob({
        jobId: row.id,
        projectId: id,
        threadId: thread.id,
        messageId: row.messageId,
        prompt: row.prompt,
        provider,
        model: row.model,
        reasoningEffort: row.reasoningEffort,
      });
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            closed = true;
          }
        };
        const close = () => {
          if (closed) return;
          closed = true;
          clearInterval(ping);
          unsubscribe();
          try {
            controller.close();
          } catch {
            // ignore
          }
        };

        let unsubscribe = () => {};
        const ping = setInterval(() => {
          if (!closed) {
            try {
              controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
            } catch {
              close();
            }
          }
        }, 12_000);

        request.signal.addEventListener("abort", close, { once: true });

        if (agentRunManager.getSnapshot(jobId)) {
          unsubscribe = agentRunManager.subscribe(jobId, (snapshot) => {
            send("snapshot", snapshot);
            if (["ready", "failed", "cancelled"].includes(snapshot.status)) {
              send("done", { status: snapshot.status });
              close();
            }
          });
        } else {
          // Replay persisted v2 snapshot from MySQL if available
          if (row.snapshot) {
            try {
              const parsed = JSON.parse(row.snapshot);
              if (isV2Snapshot(parsed)) {
                send("snapshot", parsed);
              }
            } catch {
              // ignore
            }
          }
          send("done", { status: row.status });
          close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "private, no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });
}
