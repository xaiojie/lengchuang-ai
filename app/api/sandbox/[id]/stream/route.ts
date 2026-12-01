import { agentRunManager } from "@/lib/agent/run-manager";
import { isTerminalRun, isV2Snapshot, reconcileSnapshot, type AgentRunSnapshot } from "@/lib/agent/types";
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
        `SELECT j.status, j.activity_snapshot AS snapshot FROM jobs j
          WHERE j.id = ? AND j.project_id = ? AND COALESCE(j.thread_id, j.project_id) = ?`,
      )
      .bind(jobId, id, thread.id)
      .first<{
        status: string;
        snapshot: string | null;
      }>();

    if (!row) throw new ApiError(404, "未找到该生成任务。");

    // If queued and sandbox agent is enabled, start immediately ONLY when the thread is idle
    // (never hijack or abort another active turn on the same thread).
    if (
      process.env.LC_SANDBOX_AGENT === "1" &&
      row.status === "queued" &&
      !agentRunManager.isRunning(jobId) &&
      !agentRunManager.isThreadBusy(id, thread.id, jobId)
    ) {
      await agentRunManager.drainNextQueued(id, thread.id);
    }

    const encoder = new TextEncoder();
    let dispose = () => {};
    const stream = new ReadableStream<Uint8Array>({
      cancel() { dispose(); },
      start(controller) {
        let closed = false;
        let unsubscribe = () => {};
        const close = () => {
          if (closed) return;
          closed = true;
          clearInterval(ping);
          unsubscribe();
          request.signal.removeEventListener("abort", close);
          try { controller.close(); } catch { /* already cancelled */ }
        };
        const write = (text: string) => {
          if (closed) return;
          try { controller.enqueue(encoder.encode(text)); } catch { close(); }
        };
        const sendSnapshot = (snapshot: AgentRunSnapshot) => {
          // A slow client needs the latest frame, not a backlog of token-by-token snapshots.
          if (!isTerminalRun(snapshot.status) && (controller.desiredSize ?? 0) <= 0) return;
          write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
        };
        const finish = (status: string) => {
          if (isTerminalRun(status)) write(`event: done\ndata: ${JSON.stringify({ status })}\n\n`);
          close();
        };
        const ping = setInterval(() => {
          if ((controller.desiredSize ?? 0) > 0) write(": keepalive\n\n");
        }, 12_000);
        dispose = close;
        if (request.signal.aborted) return close();
        request.signal.addEventListener("abort", close, { once: true });

        if (!isTerminalRun(row.status) && agentRunManager.isRunning(jobId)) {
          const off = agentRunManager.subscribe(jobId, snapshot => {
            if (!snapshot) return close();
            sendSnapshot(snapshot);
            if (isTerminalRun(snapshot.status)) finish(snapshot.status);
          });
          unsubscribe = off;
          if (closed) off(); // subscribe may synchronously deliver the terminal snapshot
          return;
        }
        if (row.snapshot) {
          try {
            const snapshot = JSON.parse(row.snapshot);
            if (isV2Snapshot(snapshot)) sendSnapshot(reconcileSnapshot(snapshot, row.status));
          } catch { /* pre-existing incomplete progress frame */ }
        }
        // EventSource reconnects for queued or remote-owned runs. Only committed terminal
        // states get a done event; opening a progress stream never declares delivery.
        finish(row.status);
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
