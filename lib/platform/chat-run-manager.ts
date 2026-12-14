import { getDb } from "@/db";
import type { AutoRouteCandidate, AutoRouteDecision, LcCardPayload } from "@/lib/agent/auto-router";
import { serializeLcCardsMarkdown } from "@/lib/agent/auto-router";
import type { UploadedAttachmentInput } from "@/lib/agent/attachments";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider, ReasoningEffort } from "@/lib/models";
import {
  buildChatLlmMessages,
  generateAiChatTitle,
  type ChatMessageRecord,
} from "@/lib/platform/chat-sessions";
import { resolveDynamicRateCard } from "@/lib/platform/commercial-config";
import { priceUsageBreakdown } from "@/lib/platform/usage-cost";
import { settleUsageBilling } from "@/lib/platform/wallet";
import type { MembershipTier } from "@/components/MembershipBadge";

export interface ActiveChatRunSnapshot {
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  provider: Provider;
  model: string;
  reasoningEffort: ReasoningEffort | null;
  status: "running" | "done" | "error" | "stopped";
  content: string;
  reasoning: string;
  error?: string;
  createdAt: string;
}

export type ChatRunEvent =
  | { event: "meta"; data: { sessionId: string; title: string; isNew: boolean; userMessageId: string; assistantMessageId: string; route?: AutoRouteDecision } }
  | { event: "snapshot"; data: ActiveChatRunSnapshot }
  | { event: "reasoning"; data: { chunk: string } }
  | { event: "delta"; data: { chunk: string } }
  | { event: "title"; data: { sessionId: string; title: string } }
  | { event: "done"; data: { sessionId: string; title: string; assistantMessage: ChatMessageRecord; billedCredits?: number; stopped?: boolean } }
  | { event: "error"; data: { message: string } };

type Listener = (evt: ChatRunEvent) => void;

interface ActiveChatRun {
  snapshot: ActiveChatRunSnapshot;
  title: string;
  isNew: boolean;
  controller: AbortController;
  listeners: Set<Listener>;
  done: boolean;
  finalMessage?: ChatMessageRecord;
  billedCredits?: number;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

export interface StartChatRunParams {
  sessionId: string;
  title: string;
  isNew: boolean;
  userMessageId: string;
  history: ChatMessageRecord[];
  summary: string | null;
  prompt: string;
  attachments: UploadedAttachmentInput[];
  provider: Provider;
  model: string;
  reasoningEffort: ReasoningEffort | null;
  accountId: string | null;
  effectiveTier: MembershipTier;
  shouldAutoName: boolean;
  routeDecision?: AutoRouteDecision;
  systemAddendum?: string;
  cards?: LcCardPayload[];
}

class ChatRunManager {
  private runs = new Map<string, ActiveChatRun>();

  getActiveRun(sessionId: string): ActiveChatRunSnapshot | null {
    const run = this.runs.get(sessionId);
    if (!run || run.done) return null;
    return { ...run.snapshot };
  }

  isRunning(sessionId: string): boolean {
    const run = this.runs.get(sessionId);
    return Boolean(run && !run.done);
  }

  subscribe(sessionId: string, listener: Listener): { attached: boolean; unsubscribe: () => void } {
    const run = this.runs.get(sessionId);
    if (!run) {
      return { attached: false, unsubscribe: () => {} };
    }
    if (run.done) {
      if (run.finalMessage) {
        listener({
          event: "done",
          data: {
            sessionId: run.snapshot.sessionId,
            title: run.title,
            assistantMessage: run.finalMessage,
            billedCredits: run.billedCredits ?? 0,
            stopped: run.snapshot.status === "stopped",
          },
        });
      } else if (run.snapshot.error) {
        listener({ event: "error", data: { message: run.snapshot.error } });
      }
      return { attached: true, unsubscribe: () => {} };
    }
    run.listeners.add(listener);
    listener({ event: "snapshot", data: { ...run.snapshot } });
    return {
      attached: true,
      unsubscribe: () => {
        run.listeners.delete(listener);
      },
    };
  }

  stopRun(sessionId: string): boolean {
    const run = this.runs.get(sessionId);
    if (!run || run.done) return false;
    run.controller.abort(new Error("USER_STOPPED"));
    return true;
  }

  private broadcast(run: ActiveChatRun, evt: ChatRunEvent) {
    for (const listener of run.listeners) {
      try {
        listener(evt);
      } catch {
        run.listeners.delete(listener);
      }
    }
  }

  startRun(params: StartChatRunParams, initialListener?: Listener): { run: ActiveChatRun; unsubscribe: () => void } {
    const existing = this.runs.get(params.sessionId);
    if (existing && !existing.done) {
      existing.controller.abort(new Error("SUPERSEDED"));
    }
    if (existing?.cleanupTimer) {
      clearTimeout(existing.cleanupTimer);
    }

    const assistantMessageId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const controller = new AbortController();

    const run: ActiveChatRun = {
      snapshot: {
        sessionId: params.sessionId,
        userMessageId: params.userMessageId,
        assistantMessageId,
        provider: params.provider,
        model: params.model,
        reasoningEffort: params.reasoningEffort,
        status: "running",
        content: "",
        reasoning: "",
        createdAt: nowIso,
      },
      title: params.title,
      isNew: params.isNew,
      controller,
      listeners: new Set(),
      done: false,
    };

    if (initialListener) {
      run.listeners.add(initialListener);
    }
    this.runs.set(params.sessionId, run);

    this.broadcast(run, {
      event: "meta",
      data: {
        sessionId: params.sessionId,
        title: params.title,
        isNew: params.isNew,
        userMessageId: params.userMessageId,
        assistantMessageId,
        route: params.routeDecision,
      },
    });

    void this.executeRun(run, params);

    return {
      run,
      unsubscribe: () => {
        if (initialListener) {
          run.listeners.delete(initialListener);
        }
      },
    };
  }

  private async executeRun(run: ActiveChatRun, params: StartChatRunParams) {
    const db = getDb();
    try {
      const llmMessages = await buildChatLlmMessages({
        history: params.history,
        summary: params.summary,
        currentPrompt: params.prompt,
        attachments: params.attachments,
        provider: params.provider,
        model: params.model,
        signal: run.controller.signal,
      });

      if (params.systemAddendum && llmMessages.length > 0 && llmMessages[0].role === "system") {
        llmMessages[0] = {
          ...llmMessages[0],
          content: `${typeof llmMessages[0].content === "string" ? llmMessages[0].content : ""}\n\n${params.systemAddendum}`,
        };
      }

      const cardsMarkdown = params.cards?.length ? serializeLcCardsMarkdown(params.cards) : "";

      const attemptCandidates: AutoRouteCandidate[] = [
        { provider: params.provider, model: params.model, reasoningEffort: params.reasoningEffort },
        ...(params.routeDecision?.fallbackCandidates ?? []),
      ];

      let activeProvider: Provider = params.provider;
      let activeModel = params.model;
      let turn: Awaited<ReturnType<typeof streamChatCompletion>> | null = null;
      let lastError: unknown = null;

      for (let i = 0; i < attemptCandidates.length; i += 1) {
        const cand = attemptCandidates[i];
        const hasMoreFallbacks = i < attemptCandidates.length - 1;
        const attemptController = new AbortController();
        const onUserAbort = () => attemptController.abort(run.controller.signal.reason);
        if (run.controller.signal.aborted) {
          throw run.controller.signal.reason || new Error("USER_STOPPED");
        }
        run.controller.signal.addEventListener("abort", onUserAbort, { once: true });

        let receivedAnyToken = false;
        let ttftTimer: ReturnType<typeof setTimeout> | null = null;
        if (hasMoreFallbacks) {
          // If primary model produces zero tokens within 18s, fail over immediately to next healthy candidate
          ttftTimer = setTimeout(() => {
            if (!receivedAnyToken) {
              attemptController.abort(new Error("TTFT_TIMEOUT_FAILOVER"));
            }
          }, 18_000);
        }

        try {
          activeProvider = cand.provider;
          activeModel = cand.model;
          run.snapshot.provider = cand.provider;
          run.snapshot.model = cand.model;
          turn = await streamChatCompletion({
            provider: cand.provider,
            model: cand.model,
            reasoningEffort: cand.reasoningEffort,
            maxRetries: hasMoreFallbacks ? 0 : 1,
            messages: llmMessages,
            signal: attemptController.signal,
            onReasoningDelta: (chunk) => {
              receivedAnyToken = true;
              if (ttftTimer) {
                clearTimeout(ttftTimer);
                ttftTimer = null;
              }
              run.snapshot.reasoning += chunk;
              this.broadcast(run, { event: "reasoning", data: { chunk } });
            },
            onContentDelta: (chunk) => {
              receivedAnyToken = true;
              if (ttftTimer) {
                clearTimeout(ttftTimer);
                ttftTimer = null;
              }
              run.snapshot.content += chunk;
              this.broadcast(run, { event: "delta", data: { chunk } });
            },
          });
          if (ttftTimer) clearTimeout(ttftTimer);
          run.controller.signal.removeEventListener("abort", onUserAbort);
          break;
        } catch (err) {
          if (ttftTimer) clearTimeout(ttftTimer);
          run.controller.signal.removeEventListener("abort", onUserAbort);
          lastError = err;
          if (run.controller.signal.aborted || receivedAnyToken || !hasMoreFallbacks) {
            throw err;
          }
          // Continue to next healthy candidate seamlessly
        }
      }

      if (!turn) {
        throw lastError || new Error("上游模型暂时不可用，请稍后重试。");
      }

      if (cardsMarkdown) {
        run.snapshot.content += cardsMarkdown;
        this.broadcast(run, { event: "delta", data: { chunk: cardsMarkdown } });
      }

      const doneIso = new Date().toISOString();
      const baseContent = turn.content.trim() || run.snapshot.content.trim() || "（模型未返回正文内容）";
      const replyContent =
        cardsMarkdown && !baseContent.includes("```lc-card")
          ? `${baseContent}${cardsMarkdown}`
          : baseContent;
      const reasoningText = turn.reasoning.trim() || run.snapshot.reasoning.trim() || null;

      await db
        .prepare(
          `INSERT INTO chat_messages
            (id, session_id, role, content, reasoning, provider, model, input_tokens, output_tokens, created_at)
           VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          run.snapshot.assistantMessageId,
          params.sessionId,
          replyContent,
          reasoningText,
          activeProvider,
          activeModel,
          turn.usage.inputTokens ?? null,
          turn.usage.outputTokens ?? null,
          doneIso,
        )
        .run();

      await db
        .prepare("UPDATE chat_sessions SET updated_at = ? WHERE id = ?")
        .bind(doneIso, params.sessionId)
        .run();

      let deductedCredits = 0;
      if (params.accountId && (turn.usage.inputTokens || turn.usage.outputTokens)) {
        try {
          const rateInfo = await resolveDynamicRateCard(db, params.provider, params.model, params.effectiveTier);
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
          const settled = await settleUsageBilling(db, {
            usageId: `chat:${run.snapshot.assistantMessageId}`,
            accountId: params.accountId,
            projectId: params.sessionId,
            jobId: `chat:${run.snapshot.assistantMessageId}`,
            provider: params.provider,
            model: params.model,
            officialCostCny: pricing.officialCostCny,
            billedCostCny: pricing.billedCostCny,
            billedCredits: pricing.billedCredits,
            modelMultiplier: rateInfo.modelMultiplier,
            memberDiscount: rateInfo.memberDiscount,
            effectiveMultiplier: rateInfo.effectiveMultiplier,
            trialFreeMode: rateInfo.trialFreeMode,
          });
          deductedCredits = settled.creditsDeducted || 0;
        } catch {
          // Do not fail chat reply if billing ledger write encounters transient error
        }
      }

      let finalTitle = run.title;
      if (params.shouldAutoName) {
        finalTitle = await generateAiChatTitle(db, {
          userPrompt: params.prompt,
          assistantReply: replyContent,
          provider: params.provider,
          model: params.model,
        });
        if (finalTitle && finalTitle !== run.title) {
          run.title = finalTitle;
          await db
            .prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ?")
            .bind(finalTitle, new Date().toISOString(), params.sessionId)
            .run();
          this.broadcast(run, { event: "title", data: { sessionId: params.sessionId, title: finalTitle } });
        }
      }

      const finalMessage: ChatMessageRecord = {
        id: run.snapshot.assistantMessageId,
        role: "assistant",
        content: replyContent,
        reasoning: reasoningText,
        provider: params.provider,
        model: params.model,
        inputTokens: turn.usage.inputTokens ?? null,
        outputTokens: turn.usage.outputTokens ?? null,
        createdAt: doneIso,
      };
      run.snapshot.status = "done";
      run.snapshot.content = replyContent;
      run.snapshot.reasoning = reasoningText || "";
      run.finalMessage = finalMessage;
      run.billedCredits = deductedCredits;
      run.done = true;

      this.broadcast(run, {
        event: "done",
        data: {
          sessionId: params.sessionId,
          title: finalTitle,
          assistantMessage: finalMessage,
          billedCredits: deductedCredits,
        },
      });
    } catch (err) {
      const stoppedByUser = run.controller.signal.aborted;
      const partialContent = run.snapshot.content.trim();
      const partialReasoning = run.snapshot.reasoning.trim() || null;

      if (stoppedByUser) {
        const doneIso = new Date().toISOString();
        const savedContent = partialContent || "（已停止生成）";
        try {
          await db
            .prepare(
              `INSERT INTO chat_messages
                (id, session_id, role, content, reasoning, provider, model, created_at)
               VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)`,
            )
            .bind(
              run.snapshot.assistantMessageId,
              params.sessionId,
              savedContent,
              partialReasoning,
              params.provider,
              params.model,
              doneIso,
            )
            .run();
          await db
            .prepare("UPDATE chat_sessions SET updated_at = ? WHERE id = ?")
            .bind(doneIso, params.sessionId)
            .run();
        } catch {
          // ignore
        }
        const finalMessage: ChatMessageRecord = {
          id: run.snapshot.assistantMessageId,
          role: "assistant",
          content: savedContent,
          reasoning: partialReasoning,
          provider: params.provider,
          model: params.model,
          createdAt: doneIso,
        };
        run.snapshot.status = "stopped";
        run.snapshot.content = savedContent;
        run.finalMessage = finalMessage;
        run.done = true;
        this.broadcast(run, {
          event: "done",
          data: {
            sessionId: params.sessionId,
            title: run.title,
            assistantMessage: finalMessage,
            stopped: true,
          },
        });
      } else {
        const msg = err instanceof Error ? err.message : "对话请求失败，请稍后重试。";
        run.snapshot.status = "error";
        run.snapshot.error = msg;
        run.done = true;
        // Persist partial output if some tokens already streamed so nothing vanishes
        if (partialContent) {
          const doneIso = new Date().toISOString();
          try {
            await db
              .prepare(
                `INSERT INTO chat_messages
                  (id, session_id, role, content, reasoning, provider, model, created_at)
                 VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)`,
              )
              .bind(
                run.snapshot.assistantMessageId,
                params.sessionId,
                `${partialContent}\n\n（连接中断：${msg}）`,
                partialReasoning,
                params.provider,
                params.model,
                doneIso,
              )
              .run();
          } catch {
            // ignore
          }
        }
        this.broadcast(run, { event: "error", data: { message: msg } });
      }
    } finally {
      run.listeners.clear();
      // Keep finished run briefly (30s) so clients re-attaching right as it finishes still get `done`
      run.cleanupTimer = setTimeout(() => {
        if (this.runs.get(params.sessionId) === run) {
          this.runs.delete(params.sessionId);
        }
      }, 30_000);
    }
  }
}

const globalChatRunManager = globalThis as unknown as { __lcChatRunManager?: ChatRunManager };
export const chatRunManager = (globalChatRunManager.__lcChatRunManager ??= new ChatRunManager());
