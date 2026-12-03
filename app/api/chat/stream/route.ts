import { validateAttachments } from "@/lib/agent/attachments";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import { isValidProviderId, type Provider, type ReasoningEffort } from "@/lib/models";
import {
  buildChatLlmMessages,
  createChatSession,
  generateAiChatTitle,
  getChatMessages,
  getChatSession,
} from "@/lib/platform/chat-sessions";
import { resolveDynamicRateCard } from "@/lib/platform/commercial-config";
import { ApiError, readObject, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { deriveInitialTitle } from "@/lib/platform/project-title";
import { ensureVisitor } from "@/lib/platform/sessions";
import { priceUsageBreakdown } from "@/lib/platform/usage-cost";
import { assertCanStartGeneration, settleUsageBilling } from "@/lib/platform/wallet";

export const dynamic = "force-dynamic";

const MAX_CHAT_BODY_BYTES = 14 * 1024 * 1024;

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

    const provider: Provider = isValidProviderId(body.provider) ? body.provider : "deepseek";
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "deepseek-flash";
    const reasoningEffort =
      typeof body.reasoningEffort === "string" ? (body.reasoningEffort as ReasoningEffort) : null;
    const requestedSessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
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

    // Persist user message immediately (append simple attachment label if files were attached)
    const userDisplayContent =
      attachments.length > 0
        ? `${prompt}\n\n${attachments.map((a) => `[已附带${a.kind === "image" ? "图片" : "文件"}: ${a.name}]`).join(" ")}`
        : prompt;
    const userMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO chat_messages (id, session_id, role, content, reasoning, provider, model, created_at)
         VALUES (?, ?, 'user', ?, NULL, ?, ?, ?)`,
      )
      .bind(userMsgId, session.id, userDisplayContent, provider, model, nowIso)
      .run();
    await db
      .prepare("UPDATE chat_sessions SET provider = ?, model = ?, reasoning_effort = ?, updated_at = ? WHERE id = ?")
      .bind(provider, model, reasoningEffort, nowIso, session.id)
      .run();

    const activeSession = session;
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            closed = true;
          }
        };
        const finish = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // ignore
          }
        };

        send("meta", {
          sessionId: activeSession.id,
          title: activeSession.title,
          isNew: isNewSession,
          userMessageId: userMsgId,
        });

        try {
          const llmMessages = await buildChatLlmMessages({
            history,
            summary: activeSession.summary,
            currentPrompt: prompt,
            attachments,
            provider,
            model,
            signal: request.signal,
          });

          const turn = await streamChatCompletion({
            provider,
            model,
            reasoningEffort,
            messages: llmMessages,
            signal: request.signal,
            onReasoningDelta: (chunk) => send("reasoning", { chunk }),
            onContentDelta: (chunk) => send("delta", { chunk }),
          });

          const assistantMsgId = crypto.randomUUID();
          const doneIso = new Date().toISOString();
          const replyContent = turn.content.trim() || "（模型未返回正文内容）";
          const reasoningText = turn.reasoning.trim() || null;

          await db
            .prepare(
              `INSERT INTO chat_messages
                (id, session_id, role, content, reasoning, provider, model, input_tokens, output_tokens, created_at)
               VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              assistantMsgId,
              activeSession.id,
              replyContent,
              reasoningText,
              provider,
              model,
              turn.usage.inputTokens ?? null,
              turn.usage.outputTokens ?? null,
              doneIso,
            )
            .run();

          await db
            .prepare("UPDATE chat_sessions SET updated_at = ? WHERE id = ?")
            .bind(doneIso, activeSession.id)
            .run();

          // Settle token usage billing for logged-in accounts (respects trialFreeMode)
          if (account?.id && (turn.usage.inputTokens || turn.usage.outputTokens)) {
            try {
              const rateInfo = await resolveDynamicRateCard(db, provider, model, gate.effectiveTier);
              const pricing = priceUsageBreakdown(
                rateInfo.card,
                {
                  inputTokens: turn.usage.inputTokens ?? 0,
                  outputTokens: turn.usage.outputTokens ?? 0,
                  cacheReadTokens: turn.usage.cacheReadTokens ?? 0,
                  cacheWriteTokens: turn.usage.cacheWriteTokens ?? 0,
                },
                true,
                rateInfo.creditsPerYuan,
              );
              await settleUsageBilling(db, {
                usageId: `chat:${assistantMsgId}`,
                accountId: account.id,
                projectId: activeSession.id,
                jobId: `chat:${assistantMsgId}`,
                provider,
                model,
                officialCostCny: pricing.officialCostCny,
                billedCostCny: pricing.billedCostCny,
                billedCredits: pricing.billedCredits,
                modelMultiplier: rateInfo.modelMultiplier,
                memberDiscount: rateInfo.memberDiscount,
                effectiveMultiplier: rateInfo.effectiveMultiplier,
                trialFreeMode: rateInfo.trialFreeMode,
              });
            } catch {
              // Do not fail chat reply if billing ledger write encounters transient error
            }
          }

          // Generate concise AI session title on first turn and push live to client
          let finalTitle = activeSession.title;
          if (shouldAutoName) {
            finalTitle = await generateAiChatTitle(db, {
              userPrompt: prompt,
              assistantReply: replyContent,
              provider,
              model,
            });
            if (finalTitle && finalTitle !== activeSession.title) {
              await db
                .prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?")
                .bind(finalTitle, new Date().toISOString(), activeSession.id)
                .run();
              send("title", { sessionId: activeSession.id, title: finalTitle });
            }
          }

          send("done", {
            sessionId: activeSession.id,
            title: finalTitle,
            assistantMessage: {
              id: assistantMsgId,
              role: "assistant",
              content: replyContent,
              reasoning: reasoningText,
              provider,
              model,
              inputTokens: turn.usage.inputTokens,
              outputTokens: turn.usage.outputTokens,
              createdAt: doneIso,
            },
          });
        } catch (err) {
          if (!request.signal.aborted) {
            send("error", { message: err instanceof Error ? err.message : "对话生成失败，请重试。" });
          }
        } finally {
          finish();
        }
      },
    });

    const headers = new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    if (visitor.cookie) headers.set("Set-Cookie", visitor.cookie);
    return new Response(stream, { status: 200, headers });
  });
}
