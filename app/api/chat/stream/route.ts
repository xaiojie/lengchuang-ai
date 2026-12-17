import { encodeChatMessageWithDocs, validateAttachments } from "@/lib/agent/attachments";
import { prepareChatOrchestration } from "@/lib/agent/auto-router";
import { isValidProviderId, type Provider, type ReasoningEffort } from "@/lib/models";
import { chatRunManager, type ChatRunEvent } from "@/lib/platform/chat-run-manager";
import {
  createChatSession,
  getChatMessages,
  getChatSession,
} from "@/lib/platform/chat-sessions";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { deriveInitialTitle } from "@/lib/platform/project-title";
import { ensureVisitor } from "@/lib/platform/sessions";
import { assertCanStartGeneration } from "@/lib/platform/wallet";

export const dynamic = "force-dynamic";

const MAX_CHAT_BODY_BYTES = 60 * 1024 * 1024;

function createSseStream(
  request: Request,
  setup: (send: (evt: ChatRunEvent) => void, finish: () => void) => () => void,
  cookie?: string,
): Response {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = () => {
        if (closed) return;
        closed = true;
        try {
          unsubscribe?.();
        } catch {
          // ignore
        }
        unsubscribe = null;
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      const send = (evt: ChatRunEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${evt.event}\ndata: ${JSON.stringify(evt.data)}\n\n`));
        } catch {
          finish();
          return;
        }
        if (evt.event === "done" || evt.event === "error") {
          finish();
        }
      };

      // When the browser switches tabs/views or navigates away, ONLY detach the SSE listener.
      // NEVER abort the background chat generation run!
      request.signal.addEventListener("abort", finish, { once: true });

      unsubscribe = setup(send, finish);
    },
    cancel() {
      closed = true;
      try {
        unsubscribe?.();
      } catch {
        // ignore
      }
      unsubscribe = null;
    },
  });

  const headers = new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(stream, { status: 200, headers });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, MAX_CHAT_BODY_BYTES);
    const rawPrompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const validatedAtt = validateAttachments(body.attachments);
    if (!validatedAtt.ok) throw new ApiError(400, validatedAtt.error);
    const attachments = validatedAtt.items;
    if (!rawPrompt && attachments.length === 0) {
      throw new ApiError(400, "请输入对话内容或上传图片/文件。");
    }
    const prompt = rawPrompt || "请帮我分析上传的图片或文件内容。";
    if (prompt.length > 8000) throw new ApiError(400, "单条消息最多 8000 个字符。");

    const requestedProvider: Provider = isValidProviderId(body.provider) ? body.provider : "deepseek";
    const requestedModel = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "deepseek-flash";
    const requestedEffort =
      typeof body.reasoningEffort === "string" ? (body.reasoningEffort as ReasoningEffort) : null;
    const autoRoute = body.autoRoute !== false;
    const requestedSessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const orchestration = await prepareChatOrchestration(db, {
      prompt,
      attachments,
      autoRoute,
      requestedProvider,
      requestedModel,
      requestedEffort,
    });
    const provider = orchestration.decision.provider;
    const model = orchestration.decision.model;
    const reasoningEffort = orchestration.decision.reasoningEffort;
    const gate = await assertCanStartGeneration(db, visitor.ownerId, provider, model);

    let session = requestedSessionId
      ? await getChatSession(db, requestedSessionId, visitor.ownerId, account?.id ?? null)
      : null;
    let isNewSession = false;

    if (requestedSessionId && !session) {
      throw new ApiError(404, "未找到该对话会话。");
    }

    const initialTitle = deriveInitialTitle(prompt);
    if (!session) {
      const created = await createChatSession(db, {
        ownerId: visitor.ownerId,
        accountId: account?.id ?? null,
        title: initialTitle,
        provider,
        model,
        reasoningEffort,
      });
      session = { ...created, summary: null };
      isNewSession = true;
    }

    const history = isNewSession ? [] : await getChatMessages(db, session.id);
    const shouldAutoName = isNewSession || history.length === 0;

    const userDisplayContent =
      attachments.length > 0
        ? `${prompt}\n\n${attachments.map((a) => `[已附带${a.kind === "image" ? "图片" : "文件"}: ${a.name}]`).join(" ")}`
        : prompt;
    const textDocs = attachments
      .filter((a) => a.kind === "text" && a.data.trim().length > 0)
      .map((a) => ({ name: a.name, data: a.data }));
    const storedUserContent = encodeChatMessageWithDocs(userDisplayContent, textDocs);
    const userMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO chat_messages (id, session_id, role, content, reasoning, provider, model, created_at)
         VALUES (?, ?, 'user', ?, NULL, ?, ?, ?)`,
      )
      .bind(userMsgId, session.id, storedUserContent, provider, model, nowIso)
      .run();
    await db
      .prepare("UPDATE chat_sessions SET provider = ?, model = ?, reasoning_effort = ?, updated_at = ? WHERE id = ?")
      .bind(provider, model, reasoningEffort, nowIso, session.id)
      .run();

    const activeSession = session;

    return createSseStream(
      request,
      (send) => {
        const { unsubscribe } = chatRunManager.startRun(
          {
            sessionId: activeSession.id,
            title: activeSession.title,
            isNew: isNewSession,
            userMessageId: userMsgId,
            history,
            summary: activeSession.summary,
            prompt,
            attachments,
            provider,
            model,
            reasoningEffort,
            accountId: account?.id ?? null,
            effectiveTier: gate.effectiveTier,
            shouldAutoName,
            routeDecision: orchestration.decision,
            systemAddendum: orchestration.systemAddendum,
            cards: orchestration.cards,
          },
          send,
        );
        return unsubscribe;
      },
      visitor.cookie,
    );
  });
}

/** Re-attach to an in-progress background chat generation stream (e.g. after switching chats/projects). */
export function GET(request: Request) {
  return withApi(request, async (db) => {
    const url = new URL(request.url);
    const sessionId = (url.searchParams.get("sessionId") || "").trim();
    if (!sessionId) throw new ApiError(400, "缺少 sessionId。");

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const session = await getChatSession(db, sessionId, visitor.ownerId, account?.id ?? null);
    if (!session) throw new ApiError(404, "未找到该对话会话。");

    return createSseStream(
      request,
      (send, finish) => {
        const sub = chatRunManager.subscribe(sessionId, send);
        if (!sub.attached) {
          void getChatMessages(db, sessionId)
            .then((msgs) => {
              const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant");
              if (lastAssistant) {
                send({
                  event: "done",
                  data: {
                    sessionId,
                    title: session.title,
                    assistantMessage: lastAssistant,
                  },
                });
              } else {
                finish();
              }
            })
            .catch(() => finish());
          return () => {};
        }
        return sub.unsubscribe;
      },
      visitor.cookie,
    );
  });
}

/** Explicitly stop an in-progress chat generation when the user clicks "停止回复". */
export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const url = new URL(request.url);
    const sessionId = (url.searchParams.get("sessionId") || "").trim();
    if (!sessionId) throw new ApiError(400, "缺少 sessionId。");

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const session = await getChatSession(db, sessionId, visitor.ownerId, account?.id ?? null);
    if (!session) throw new ApiError(404, "未找到该对话会话。");

    const stopped = chatRunManager.stopRun(sessionId);
    return reply({ ok: true, stopped }, 200, visitor.cookie);
  });
}
