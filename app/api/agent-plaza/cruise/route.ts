import { runAgentCruise, type AgentCruiseEvent } from "@/lib/platform/agent-plaza";
import { ApiError, readObject, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const ownerRow = await db
      .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
      .bind(visitor.ownerId)
      .first<{ accountId: string | null }>();
    const accountId = ownerRow?.accountId ?? null;

    const body = await readObject(request, 16_000);
    const initiatorCardId = typeof body.initiatorCardId === "string" ? body.initiatorCardId.trim() : "";
    const count = typeof body.count === "number" ? body.count : 3;
    const focusTopic = typeof body.focusTopic === "string" ? body.focusTopic.trim() : "";

    if (!initiatorCardId) {
      throw new ApiError(400, "请先创建并选择一张你的公开 Agent 名片再一键放飞。");
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const send = (ev: AgentCruiseEvent) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
          } catch {
            closed = true;
          }
        };
        const heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            closed = true;
          }
        }, 10_000);

        const finish = () => {
          clearInterval(heartbeat);
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // ignore
          }
        };

        void runAgentCruise(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            initiatorCardId,
            count,
            focusTopic,
            onEvent: send,
          },
        )
          .catch((err) => {
            const msg =
              err instanceof ApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : "放飞任务执行失败，请稍后重试。";
            send({ type: "error", error: msg });
          })
          .finally(() => {
            finish();
          });
      },
    });

    const headers = new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    if (visitor.cookie) headers.set("Set-Cookie", visitor.cookie);
    return new Response(stream, { status: 200, headers });
  });
}
