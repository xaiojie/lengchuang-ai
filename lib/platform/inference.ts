import type { PlatformDatabase } from "@/db";
import { setTimeout as delay } from "node:timers/promises";
import { isProvider, validSelection, type Provider, type ReasoningEffort } from "@/lib/models";
import { allowsInference } from "@/lib/runner/project-token";
import { queueStart } from "@/lib/runner/eligibility";
import type { UpstreamInferenceCode } from "@/shared/inference-failure.mjs";
import { ApiError, readObject, reply, withApi } from "./http";
import { emptyUsage, measureJson, meteredStream, type MeasuredUsage } from "./inference-meter";
import { resolveDynamicRateCard, resolveProviderRuntime } from "./commercial-config";
import { applyModelEffort } from "./model-effort";
import { platformKey } from "./model-key";
import { priceUsageBreakdown } from "./usage-cost";
import { isCommercialSchemaMissing, resolveProjectAccountInfo, settleUsageBilling } from "./wallet";

const upstreams: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/anthropic/v1/messages",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const responseHeaders = {
  "Cache-Control": "private, no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
  "X-Accel-Buffering": "no",
};

// Keep HTTP compatibility for deployed SDKs. Only this gateway sees whether a
// rejection came from the provider or from our own request and permission checks.
const upstreamMessages: Record<UpstreamInferenceCode, string> = {
  upstream_context: "本次提交超过了模型供应商的上下文或请求大小上限。",
  upstream_credentials: "模型供应商拒绝了本次调用使用的密钥或权限。",
  upstream_credit: "模型供应商报告账号额度不足。",
  upstream_rate_limit: "模型供应商请求过于频繁，请稍后继续。",
  upstream_unavailable: "模型供应商服务暂时不可用，请稍后重试。",
  upstream_network: "与模型供应商的连接中断，请稍后重试。",
  upstream_response: "模型供应商未返回完整有效的结果。",
};
function upstreamCode(status: number, embedded?: UpstreamInferenceCode): UpstreamInferenceCode {
  if (status === 401 || status === 403) return "upstream_credentials";
  if (status === 402) return "upstream_credit";
  if (status === 413) return "upstream_context";
  if (status === 429) return embedded === "upstream_credit" ? embedded : "upstream_rate_limit";
  if (status >= 500) return "upstream_unavailable";
  return embedded ?? "upstream_response";
}
function platformError(error: ApiError) {
  const status = error.status;
  const inferenceCode = status === 401 || status === 403 ? "platform_auth"
    : status === 409 ? "platform_conflict" : status === 413 ? "platform_context" : status === 499 ? "cancelled"
    : status >= 500 ? "platform_unavailable" : "platform_request";
  return reply({ error: error.message, inferenceCode }, status);
}
function upstreamError(code: UpstreamInferenceCode, upstreamStatus: number | null) {
  const status = upstreamStatus && [400, 401, 402, 403, 413, 429].includes(upstreamStatus) ? upstreamStatus : 502;
  return reply({ error: upstreamMessages[code], inferenceCode: code, upstreamStatus }, status);
}
function usageKind(code: UpstreamInferenceCode, status: number | null) {
  switch (code) {
    case "upstream_credentials": return "credentials";
    case "upstream_credit": return "credit";
    case "upstream_rate_limit": return "rate_limit";
    case "upstream_network": return "network";
    case "upstream_unavailable": return "provider";
    case "upstream_context":
    case "upstream_response": return status !== null && status >= 400 ? "provider" : "response";
  }
}

async function effectiveSelection(db: PlatformDatabase, id: string, includeRunning = true) {
  // A queued preference can change while an earlier turn is still using a model.
  // The latest delivered turn is also the model saved in the native Harness session.
  return db.prepare(`
    WITH source AS (
      SELECT project_id AS projectId,id,provider,model,reasoning_effort FROM project_threads WHERE id=?
      UNION ALL
      SELECT id,id,provider,model,reasoning_effort FROM projects WHERE id=? AND NOT EXISTS (SELECT 1 FROM project_threads WHERE id=?)
    )
    SELECT p.projectId, COALESCE(j.provider, p.provider) AS provider, COALESCE(j.model, p.model) AS model,
           CASE WHEN j.id IS NULL THEN p.reasoning_effort ELSE j.reasoning_effort END AS reasoningEffort,
           j.status, j.id AS jobId, j.message_id AS messageId
      FROM source p
      LEFT JOIN jobs j ON j.id = (
        SELECT t.id FROM jobs t WHERE t.project_id = p.projectId AND COALESCE(t.thread_id,t.project_id)=p.id AND (
          (t.status = 'running' AND ? = 1 AND t.created_at >= ?) OR t.status = 'ready' OR (t.status = 'failed' AND EXISTS (
            SELECT 1 FROM messages receipt WHERE receipt.id = t.id AND receipt.project_id = t.project_id AND receipt.role = 'assistant'
          ))
        )
        ORDER BY (t.status = 'running') DESC, t.seq DESC LIMIT 1
      )

  `).bind(id,id,id,includeRunning ? 1 : 0, queueStart()).first<{ projectId:string; provider: string; model: string; reasoningEffort: ReasoningEffort | null; status: string | null; jobId: string | null; messageId: string | null }>();
}

export function inference(request: Request, runtimeId: string, provider: string, apiMode?: "responses") {
  return withApi(request, async (db) => {
    const secret = process.env.DSH_PROJECT_SECRET;
    const token = request.headers.get("Authorization")?.replace(/^Bearer /i, "") || request.headers.get("x-api-key") || "";
    if (!secret || secret.length < 32 || !uuid.test(runtimeId) || !(await allowsInference(secret, runtimeId, token)))
      throw new ApiError(403, "项目生成服务凭据无效。");
    if (!isProvider(provider)) throw new ApiError(404, "未找到此模型供应商。");

    const body = await readObject(request, 4 * 1024 * 1024);
    if (apiMode === "responses") throw new ApiError(404, "未找到此模型接口。");
    const protocol: "messages" | "chat" = provider === "deepseek" ? "messages" : "chat";
    const turn = protocol === "messages" ? body.lingchuang_turn : request.headers.get("x-lingchuang-turn");
    delete body.lingchuang_turn;
    if (turn != null && turn !== "native" && (typeof turn !== "string" || !uuid.test(turn)))
      throw new ApiError(400, "无效的生成轮次。");
    if (process.env.LC_REQUIRE_JOB_INFERENCE === "1" && (!turn || turn === "native"))
      throw new ApiError(403, "请从棱创工作台发送需求，以便排队和记录本轮用量。");
    if (body.stream !== undefined && typeof body.stream !== "boolean")
      throw new ApiError(400, "无效的流式请求。");

    const matches = (selection: { provider: string; model: string } | null) => selection !== null &&
      selection.provider === provider && (body.model === undefined || body.model === selection.model) &&
      validSelection(provider, selection.model);
    let choice = await effectiveSelection(db, runtimeId);
    // A platform dispatch can claim a job just as a native turn starts. The
    // Harness refuses to switch a busy agent and the scheduler releases that
    // claim. Let the previous turn's verified model continue once it is again
    // authoritative. An arbitrary third model never qualifies for this wait.
    if (turn === "native" && choice?.status === "running" && !matches(choice) &&
        matches(await effectiveSelection(db, runtimeId, false))) {
      for (const ms of [50, 100, 200, 400, 800, 1000]) {
        if (request.signal.aborted) throw new ApiError(499, "生成请求已取消。");
        await delay(ms);
        choice = await effectiveSelection(db, runtimeId);
        if (choice?.status !== "running" || matches(choice)) break;
      }
    }
    if (!choice) throw new ApiError(404, "找不到此项目。");
    if (!matches(choice)) throw new ApiError(409, "模型与当前生成任务的选择不一致。");
    if (turn && turn !== "native" && (choice.status !== "running" || choice.messageId !== turn))
      throw new ApiError(409, "此生成任务已结束或发生变化。");
    body.model = choice.model;
    applyModelEffort(body, provider, choice.model, choice.reasoningEffort, protocol);
    const projectId = choice.projectId;
    const runtime = await resolveProviderRuntime(db, provider).catch(() => null);
    if (runtime && !runtime.enabled) throw new ApiError(503, "所选模型供应商当前已暂停服务。");
    const key = runtime?.apiKey || platformKey(provider);
    if (!key) throw new ApiError(503, "平台尚未配置所选模型的密钥。");
    if (body.stream === true && protocol === "chat") {
      const opts = body.stream_options;
      if (opts != null && (typeof opts !== "object" || Array.isArray(opts)))
        throw new ApiError(400, "无效的流式请求选项。");
      body.stream_options = { ...opts as Record<string, unknown>, include_usage: true };
    }
    const headers = new Headers({
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Accept: body.stream ? "text/event-stream" : "application/json",
    });
    if (protocol === "messages") {
      headers.set("anthropic-version", "2023-06-01");
      const beta = request.headers.get("anthropic-beta");
      if (beta) headers.set("anthropic-beta", beta);
    }
    const usageId = crypto.randomUUID();
    const started = new Date().toISOString();
    const jobId = choice.status === "running" && turn !== "native" ? choice.jobId : null;
    const accountCtx = await resolveProjectAccountInfo(db, projectId).catch(() => ({
      accountId: null,
      effectiveTier: "free" as const,
    }));
    // Capture the owner, turn, credential source and tariff before forwarding. A late stream cannot switch them.
    const pricing = await resolveDynamicRateCard(db, provider, choice.model, accountCtx.effectiveTier);
    const rates = pricing.card ? { ...pricing.card, protocol } : null;
    await db.prepare(`INSERT INTO model_usage(id,project_id,thread_id,job_id,provider,model,key_source,status,created_at,pricing_state,rate_snapshot)
      VALUES(?,?,?,?,?,?,?,'pending',?,'pending',?)`).bind(usageId, projectId, runtimeId, jobId, provider, choice.model,
      "platform", started, rates ? JSON.stringify(rates) : null).run();
    let upstreamStatus: number | null = null;
    const record = async (success: boolean, usage: MeasuredUsage, finalUsage = success, code?: UpstreamInferenceCode) => {
      const failure = success ? null : request.signal.aborted ? "cancelled" : usageKind(code ?? "upstream_response", upstreamStatus);
      // A completed refusal can still return billable tokens. A failed call with no established charge
      // must never appear as a verified zero-cost call.
      const breakdown = priceUsageBreakdown(rates, usage, finalUsage, pricing.creditsPerYuan);
      const isZeroFailure = !success && breakdown.billedCostCny === "0";
      const state = isZeroFailure ? "incomplete" : breakdown.state;
      const billedCostCny = isZeroFailure ? null : breakdown.billedCostCny;
      const officialCostCny = isZeroFailure ? null : breakdown.officialCostCny;
      const billedCredits = isZeroFailure ? null : breakdown.billedCredits;
      try {
        await db.prepare(`UPDATE model_usage SET status=?,input_tokens=?,output_tokens=?,cache_read_tokens=?,cache_write_tokens=?,
          upstream_status=?,failure_kind=?,pricing_state=?,cost_cny=?,
          official_cost_cny=?,billed_cost_cny=?,billed_credits=?,billing_multiplier=? WHERE id=? AND status='pending'`)
          .bind(success ? "success" : "failure", usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens,
            upstreamStatus, failure, state, billedCostCny,
            officialCostCny, billedCostCny, billedCredits, breakdown.multiplier, usageId).run();
      } catch (err) {
        if (isCommercialSchemaMissing(err)) {
          await db.prepare(`UPDATE model_usage SET status=?,input_tokens=?,output_tokens=?,cache_read_tokens=?,cache_write_tokens=?,
            upstream_status=?,failure_kind=?,pricing_state=?,cost_cny=? WHERE id=? AND status='pending'`)
            .bind(success ? "success" : "failure", usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens,
              upstreamStatus, failure, state, billedCostCny, usageId).run();
        } else {
          throw err;
        }
      }
      if (state === "priced" && billedCredits && billedCredits > 0) {
        await settleUsageBilling(db, {
          usageId,
          accountId: accountCtx.accountId,
          projectId,
          jobId,
          provider,
          model: choice.model,
          officialCostCny,
          billedCostCny,
          billedCredits,
          modelMultiplier: pricing.modelMultiplier,
          memberDiscount: pricing.memberDiscount,
          effectiveMultiplier: pricing.effectiveMultiplier,
          trialFreeMode: pricing.trialFreeMode,
        });
      }
    };
    let upstream: Response;
    try {
      upstream = await fetch(upstreams[provider], {
        method: "POST", body: JSON.stringify(body), headers, redirect: "manual", signal: request.signal,
      });
    } catch {
      await record(false, emptyUsage(), false, "upstream_network");
      if (request.signal.aborted) throw new ApiError(499, "生成请求已取消。");
      return upstreamError("upstream_network", null);
    }
    upstreamStatus = upstream.status;
    const type = upstream.headers.get("Content-Type") || (body.stream ? "text/event-stream" : "application/json");
    const isStream = type.toLowerCase().split(";", 1)[0].trim() === "text/event-stream";
    if (upstream.ok && upstream.body && isStream) {
      return new Response(meteredStream(upstream.body, protocol, request.signal, record), {
        headers: { ...responseHeaders, "Content-Type": type },
      });
    }
    let bytes: ArrayBuffer;
    try { bytes = await upstream.arrayBuffer(); }
    catch {
      const code = upstream.ok ? "upstream_network" : upstreamCode(upstream.status);
      await record(false, emptyUsage(), false, code);
      if (request.signal.aborted) throw new ApiError(499, "生成请求已取消。");
      return upstreamError(code, upstreamStatus);
    }
    const measured = measureJson(bytes, protocol);
    const code = upstreamCode(upstream.status, measured.failureCode);
    await record(upstream.ok && measured.success, measured.usage, upstream.ok && measured.finalUsage, code);
    if (!upstream.ok || !measured.success) {
      if (request.signal.aborted) throw new ApiError(499, "生成请求已取消。");
      console.warn(JSON.stringify({event:"inference.failure",project:projectId,thread:runtimeId,task:jobId,provider,upstreamStatus,code}));
      return upstreamError(code, upstreamStatus);
    }
    return new Response(bytes, { headers: { ...responseHeaders, "Content-Type": type } });
  }, platformError);
}
