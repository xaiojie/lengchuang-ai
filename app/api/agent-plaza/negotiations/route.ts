import {
  listUserNegotiations,
  runDualAgentNegotiation,
  runSharedMemoryCollaboration,
  sendNegotiationHumanMessage,
  setNegotiationApproval,
  type NegotiationStreamEvent,
} from "@/lib/platform/agent-plaza";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

async function lookupAccountId(
  db: Parameters<typeof ensureVisitor>[0],
  ownerId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
    .bind(ownerId)
    .first<{ accountId: string | null }>();
  return row?.accountId ?? null;
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const items = await listUserNegotiations(db, { ownerId: visitor.ownerId, accountId }, 40);
    return reply({ items }, 200, visitor.cookie);
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 32_000);

    const initiatorCardId = typeof body.initiatorCardId === "string" ? body.initiatorCardId.trim() : "";
    const targetCardId = typeof body.targetCardId === "string" ? body.targetCardId.trim() : "";
    const focusTopic = typeof body.focusTopic === "string" ? body.focusTopic.trim() : "";
    const wantStream = body.stream === true || request.headers.get("accept")?.includes("text/event-stream");

    if (!initiatorCardId || !targetCardId) {
      throw new ApiError(400, "请先选择你的名片与目标合作名片。");
    }

    if (wantStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          let closed = false;
          const send = (ev: NegotiationStreamEvent) => {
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

          void runDualAgentNegotiation(
            db,
            { ownerId: visitor.ownerId, accountId },
            {
              initiatorCardId,
              targetCardId,
              initiatedVia: "lengchuang",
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
                    : "双 AI 谈判失败，请稍后重试。";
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
    }

    const negotiation = await runDualAgentNegotiation(
      db,
      { ownerId: visitor.ownerId, accountId },
      {
        initiatorCardId,
        targetCardId,
        initiatedVia: "lengchuang",
        focusTopic,
      },
    );

    return reply({ item: negotiation }, 201, visitor.cookie);
  });
}

export function PATCH(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 32_000);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少会话记录 ID。");

    const action = typeof body.action === "string" ? body.action.trim() : "approve";
    if (action === "send_message") {
      const message = typeof body.message === "string" ? body.message : "";
      const askAgentReply =
        typeof body.askAgentReply === "boolean" ? body.askAgentReply : undefined;
      const item = await sendNegotiationHumanMessage(
        db,
        { ownerId: visitor.ownerId, accountId },
        { negotiationId: id, message, askAgentReply },
      );
      return reply({ item }, 200, visitor.cookie);
    }

    if (action === "collaborate") {
      const task = typeof body.task === "string" ? body.task : "";
      const item = await runSharedMemoryCollaboration(
        db,
        { ownerId: visitor.ownerId, accountId },
        { negotiationId: id, task },
      );
      return reply({ item }, 200, visitor.cookie);
    }

    const approved = Boolean(body.approved);
    const item = await setNegotiationApproval(db, { ownerId: visitor.ownerId, accountId }, id, approved);
    return reply({ item }, 200, visitor.cookie);
  });
}
