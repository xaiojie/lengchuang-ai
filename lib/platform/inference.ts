import type { PlatformDatabase } from "@/db";
import { setTimeout as delay } from "node:timers/promises";
import { isProvider, validSelection, type Provider } from "@/lib/models";
import { allowsInference } from "@/lib/runner/project-token";
import { queueStart } from "@/lib/runner/eligibility";
import { ApiError, readObject, withApi } from "./http";
import { emptyUsage, measureJson, meteredStream, type MeasuredUsage } from "./inference-meter";
import { platformKey, projectModelKey } from "./model-key";
import { priceUsage, readRateCard } from "./usage-cost";

const upstreams: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/anthropic/v1/messages",
  openai: "https://api.openai.com/v1/chat/completions",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
  zai: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const responseHeaders = {
  "Cache-Control": "private, no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
  "X-Accel-Buffering": "no",
};

async function effectiveSelection(db: PlatformDatabase, id: string, includeRunning = true) {
  // A queued preference can change while an earlier turn is still using a model.
  // The latest delivered turn is also the model saved in the native Harness session.
  return db.prepare(`
    WITH source AS (
      SELECT project_id AS projectId,id,provider,model FROM project_threads WHERE id=?
      UNION ALL
      SELECT id,id,provider,model FROM projects WHERE id=? AND NOT EXISTS (SELECT 1 FROM project_threads WHERE id=?)
    )
    SELECT p.projectId, COALESCE(j.provider, p.provider) AS provider, COALESCE(j.model, p.model) AS model,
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

  `).bind(id,id,id,includeRunning ? 1 : 0, queueStart()).first<{ projectId:string; provider: string; model: string; status: string | null; jobId: string | null; messageId: string | null }>();
}

export function inference(request: Request, runtimeId: string, provider: string) {
  return withApi(request, async (db) => {
    const secret = process.env.DSH_PROJECT_SECRET;
    const token = request.headers.get("Authorization")?.replace(/^Bearer /i, "") || request.headers.get("x-api-key") || "";
    if (!secret || secret.length < 32 || !uuid.test(runtimeId) || !(await allowsInference(secret, runtimeId, token)))
      throw new ApiError(403, "项目生成服务凭据无效。");
    if (!isProvider(provider)) throw new ApiError(404, "未找到此模型供应商。");

    const body = await readObject(request, 4 * 1024 * 1024);
    const protocol = provider === "deepseek" ? "messages" : "chat";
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
    const projectId = choice.projectId;
    const personal = await projectModelKey(db, projectId, provider);
    const key = personal?.key ?? platformKey(provider);
    if (!key) throw new ApiError(503, "请先配置所选模型的密钥。");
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
    // Capture the owner, turn, credential source and tariff before forwarding. A late stream cannot switch them.
    const rates = readRateCard(provider, choice.model);
    await db.prepare(`INSERT INTO model_usage(id,project_id,thread_id,job_id,provider,model,key_source,status,created_at,pricing_state,rate_snapshot)
      VALUES(?,?,?,?,?,?,?,'pending',?,'pending',?)`).bind(usageId, projectId, runtimeId, jobId, provider, choice.model,
      personal ? "personal" : "platform", started, rates ? JSON.stringify(rates) : null).run();
    let upstreamStatus: number|null = null;
    const record = async (success: boolean, usage: MeasuredUsage, finalUsage = success) => {
      const failure = success ? null : request.signal.aborted ? "cancelled" : upstreamStatus===429 ? "rate_limit"
        : upstreamStatus===401 || upstreamStatus===403 ? "credentials" : upstreamStatus===402 ? "credit"
        : upstreamStatus===null ? "network" : upstreamStatus>=400 ? "provider" : "response";
      // A completed refusal can still return billable tokens. A failed call with no established charge
      // must never appear as a verified zero-cost call.
      const quote = priceUsage(rates, usage, finalUsage);
      const cost = !success && quote.costCny === "0" ? {state: "incomplete", costCny: null} : quote;
      await db.prepare(`UPDATE model_usage SET status=?,input_tokens=?,output_tokens=?,cache_read_tokens=?,cache_write_tokens=?,
        upstream_status=?,failure_kind=?,pricing_state=?,cost_cny=? WHERE id=? AND status='pending'`)
        .bind(success ? "success" : "failure", usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens,
          upstreamStatus, failure, cost.state, cost.costCny, usageId).run();
    };
    let upstream: Response;
    try {
      upstream = await fetch(upstreams[provider], {
        method: "POST", body: JSON.stringify(body), headers, redirect: "manual", signal: request.signal,
      });
    } catch {
      await record(false, emptyUsage());
      throw new ApiError(502, "暂时无法连接模型供应商。");
    }
    upstreamStatus=upstream.status;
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
      await record(false, emptyUsage());
      throw new ApiError(502, "模型供应商的响应中断。");
    }
    const measured = measureJson(bytes, protocol);
    await record(upstream.ok && measured.success, measured.usage, upstream.ok && measured.finalUsage);
    if (!upstream.ok || !measured.success) {
      const status = [400, 401, 402, 403, 413, 429].includes(upstream.status) ? upstream.status : 502;
      console.warn(JSON.stringify({event:"inference.failure",project:projectId,thread:runtimeId,task:jobId,provider,status}));
      if (status===429) throw new ApiError(429,"模型供应商请求过于频繁，请稍后继续。");
      throw new ApiError(status, "模型供应商未完成请求，请检查密钥、额度或稍后重试。");
    }
    return new Response(bytes, { headers: { ...responseHeaders, "Content-Type": type } });
  });
}
