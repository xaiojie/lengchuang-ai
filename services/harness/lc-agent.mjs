// Per-conversation Web agent. Only its project gateway and bounded workspace tools
// are reachable by the model. Platform credentials stay in the parent gateway.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { sanitizeActivity } from "../../shared/job-activity.mjs";
import { upstreamFailures } from "../../shared/inference-failure.mjs";
import { configuration, prepareProjectVolumes, ProjectInbox, projectHttp, reject } from "./project.mjs";
import { buildCompletionResult, completionResult, sourceDigest } from "./source.mjs";
import { callModel, compactMessages, safeModelReason, toolResultMessages } from "./lc-llm.mjs";
import { executeTool, toolDefinitions } from "./lc-tools.mjs";
import { buildSystemPrompt } from "./lc-prompt.mjs";

const maxSteps = 48;
const maxConsecutiveInvalid = 4;
const checkLabels = { source: "源码", api: "后端接口", desktop: "桌面浏览器", mobile: "手机浏览器" };

// Each reason comes from a closed vocabulary. Provider and model are catalog-validated at admission.
function logTurn(turn, event, reason, status = null) {
  console.error(JSON.stringify({ event, turn:turn.id, provider:turn.provider, model:turn.model,
    status:Number.isInteger(status) ? status : null, reason, step:turn.step ?? 0 }));
}

function failureText(reason) {
  if (Object.hasOwn(upstreamFailures, reason)) return upstreamFailures[reason].text;
  switch (reason) {
    case "gateway_rate_limit": return "模型请求持续受到限流，可以稍后在本对话继续。";
    case "gateway_credit": return "推理网关拒绝了本次请求（HTTP 402），请核对供应商记录。";
    case "platform_context":
    case "parse_context_limit": return "这次请求超过可用的上下文长度。已写入的草稿可以在本对话继续修改。";
    case "parse_refusal": return "所选模型未能回答本次请求，请调整需求后继续。";
    case "transport_error":
    case "stream_interrupted": return "生成器和模型网关之间的连接中断，可以在本对话继续。";
    case "platform_auth":
    case "platform_conflict":
    case "platform_request":
    case "platform_unavailable":
    case "gateway_http": return "平台推理网关未能完成本轮请求，请在本对话继续或联系管理员。";
    case "cancelled": return "本次模型请求已中止。";
    default: return reason?.startsWith("parse_")
      ? "模型连续返回了无法使用的答复。请在本对话继续，已写入的草稿可接着修改。"
      : "生成器遇到内部错误，本轮未交付新版本。请在本对话继续或联系管理员。";
  }
}

const formatHint = "上一条模型答复为空、被截断或格式不完整，本次答复没有执行。继续原任务，先核对已写入的文件，再用已列出的工具拆分修改，每次只提交一个小文件或一段精确编辑，并完整闭合工具参数。";

// Never manufacture an assistant reply or separate a tool result from its call.
// The hint exists only on the next request, not in the journal or future turns.
function withRepairHint(messages, hint) {
  if (!hint) return messages;
  const tail = messages.at(-1);
  const content = Array.isArray(tail.content)
    ? [...tail.content, {type:"text",text:hint}]
    : tail.content + "\n\n" + hint;
  return [...messages.slice(0,-1), {...tail, content}];
}

function userMessage(prompt, goal) {
  const content = goal ? JSON.stringify({ 对话目标: goal.objective, 验收条件: goal.criteria, 本轮需求: prompt }) : prompt;
  return { role: "user", content };
}

export class WebAgentInbox extends ProjectInbox {
  constructor(config) {
    super(null, config);
    this.pending = [];
    this.db.exec(`CREATE TABLE IF NOT EXISTS lc_messages(
      seq INTEGER PRIMARY KEY, turn_id TEXT NOT NULL, role TEXT NOT NULL, message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS lc_messages_turn ON lc_messages(turn_id,seq)`);
    this.append = this.db.prepare("INSERT INTO lc_messages(turn_id,role,message) VALUES(?,?,?)");
    // A cold engine switch cannot resume an old SDK model call. Its frozen
    // completions remain readable, and an admitted call must never be replayed.
    this.freezeInterrupted("dsh");
    this.recoveredDraftBase = this.draftBase();
  }
  store(id, message) {
    this.append.run(id, message.role, JSON.stringify(message));
  }
  deliver(id, prompt, base, provider, model, goal) {
    const { hash, baseHash, previous, receipt } = this.deliveryIdentity(id, prompt, base, provider, model, goal);
    if (previous && (previous.accepted || this.conclusion(id))) return receipt;
    if (this.closing || !process.env.LC_PLATFORM_ORIGIN || !process.env.LC_INFERENCE_TOKEN) reject(503, "unconfigured_gateway");
    // The platform requeues explicitly based or model-selected turns until the
    // current worker releases the workspace. Legacy queue-only messages keep FIFO.
    if (this.current && (base !== undefined || provider !== undefined)) reject(409, "turn_busy");
    const turn = { id, base, baseHash, provider: provider ?? "deepseek", model: model ?? "deepseek-flash",
      message: userMessage(prompt, goal), controller: new AbortController(), checks: new Map(), sources: {}, activity: null };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`INSERT INTO handoffs(id,hash,accepted,provider,model,base_hash,engine)
        VALUES(?,?,1,?,?,?,'lc-agent') ON CONFLICT(id) DO UPDATE SET
        accepted=1,provider=excluded.provider,model=excluded.model,base_hash=excluded.base_hash,engine=excluded.engine`)
        .run(id, hash, turn.provider, turn.model, baseHash);
      this.store(id, turn.message);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    this.pending.push(turn);
    this.next();
    return receipt;
  }
  next() {
    if (this.current || this.closing) return;
    const turn = this.pending.shift();
    if (!turn) return;
    this.current = turn;
    // Keep the admission durable before opening a single supplier connection.
    this.running = this.drive(turn).catch((error) => {
      if (turn.controller.signal.aborted) return;
      const reason = safeModelReason(error) ?? "internal";
      logTurn(turn, "lc_agent.turn_error", reason, error?.upstreamStatus ?? error?.status);
      this.finish(turn, "failed", failureText(reason));
    }).finally(() => {
      clearTimeout(turn.timer);
      this.current = null;
      this.next();
    });
  }
  turnActive() { return Boolean(this.current || this.pending.length); }
  async progress(id) {
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id || "")) reject(400, "invalid_message");
    const end = this.conclusion(id);
    if (end) return end;
    if (this.current?.id === id) return { state: "running", ...(this.current.activity && {activity: this.current.activity}) };
    return { state: "pending" };
  }
  cancelExecution(id) {
    this.pending = this.pending.filter(turn => turn.id !== id);
    this.db.prepare("DELETE FROM lc_draft WHERE owner=?").run(id);
    if (this.current?.id === id) {
      logTurn(this.current, "lc_agent.turn_cancelled", "cancelled");
      this.current.controller.abort();
    }
  }
  finish(turn, state, text, html = null, bundle = null) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.record(turn.id, state, text.slice(0, 16000), html, bundle);
      // Only the active work disk can be inherited, and only against the exact same base.
      if (state !== "failed") this.db.prepare("DELETE FROM lc_draft WHERE owner=?").run(turn.id);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    this.recoveredDraftBase = this.draftBase();
  }
  history(turn) {
    // Past user intent and the actual frozen delivery survive restarts and a
    // protocol/model change. Never present old source reads as the restored tree.
    const rows = this.db.prepare(`SELECT m.message,c.state,c.text FROM lc_messages m JOIN conclusions c ON c.id=m.turn_id
      WHERE m.role='user' AND m.seq=(SELECT MIN(seq) FROM lc_messages WHERE turn_id=m.turn_id)
      ORDER BY m.seq DESC LIMIT 8`).all().reverse();
    return rows.flatMap(row => {
      // A malformed legacy entry must not poison every later call in this conversation.
      let message;
      try { message = JSON.parse(row.message); } catch { /* Treat this pair as unavailable. */ }
      if (message?.role !== "user" || typeof message.content !== "string" || !message.content.trim() || !row.text) {
        logTurn(turn, "lc_agent.history_skipped", "invalid_history");
        return [];
      }
      return [{ role:"user", content:message.content }, { role:"assistant",
        content:row.state === "ready" ? row.text : "上一轮未交付可用版本。" + row.text }];
    });
  }
  activity(turn, change) {
    turn.controller.signal.throwIfAborted();
    const before = turn.activity ?? { revision: 0, plan: [], events: [] };
    const id = before.revision + 1;
    const next = sanitizeActivity({ ...before, ...change(before, id), revision: id });
    turn.sources = Object.fromEntries((next.checks ?? []).filter(check => turn.sources[check.id])
      .map(check => [check.id, turn.sources[check.id]]));
    this.saveActivity.run(JSON.stringify(next), JSON.stringify(turn.sources), turn.id, id);
    turn.activity = next;
  }
  toolContext(turn) {
    return { workspace: this.config.workspace, origin: process.env.LC_PLATFORM_ORIGIN,
      projectId: this.config.projectId, token: process.env.LC_INFERENCE_TOKEN,
      messageId: turn.id, signal: turn.controller.signal,
      onPlan: plan => this.activity(turn, () => ({ plan })),
      onChanged: () => {
        turn.changes = (turn.changes ?? 0) + 1;
        if (!turn.activity?.checks?.length) return;
        const snapshot = completionResult(this.config.workspace, "");
        const digest = snapshot.html != null ? sourceDigest(snapshot.html, snapshot.bundle) : null;
        this.activity(turn, previous => ({ checks: previous.checks.map(check => turn.sources[check.id]
          ? { ...check, current: turn.sources[check.id] === digest } : check) }));
      },
      onFile: file => this.activity(turn, (previous, id) => ({ events: [...previous.events, { ...file, id }] })),
      onCheck: (check, digest, invalidScenario = false) => this.activity(turn, (previous, id) => {
        const key = check.kind === "browser" ? check.viewport : check.kind;
        if (key in checkLabels) {
          const prior = turn.checks.get(key);
          // Unavailability cannot erase a real defect on these bytes. A fresh check on
          // a changed source may instead report that verification is temporarily pending.
          let failedDigest = prior?.failedDigest;
          if (check.status === "done") failedDigest = undefined;
          else if (!invalidScenario && check.code !== "unavailable") failedDigest = digest;
          turn.checks.set(key, { check, digest, failedDigest, invalidScenario });
        }
        if (digest) turn.sources[id] = digest;
        return { checks: [...(previous.checks ?? []), { ...check, id, ...(digest && { current: true }) }] };
      }),
    };
  }
  async reviewDelivery(turn, text) {
    const raw = completionResult(this.config.workspace, "");
    const digest = raw.html ? sourceDigest(raw.html, raw.bundle) : null;
    let source = turn.checks.get("source"), detail;
    if (!source || !digest || source.digest !== digest || source.check.code === "unavailable") {
      // A final answer is not source evidence. Run the same checker that a model
      // tool call uses so syntax errors receive the same private repair details.
      const result = await executeTool("check_app", {mode:"source"}, this.toolContext(turn));
      turn.controller.signal.throwIfAborted();
      if (result.isError) detail = result.content.slice(0, 1600);
      if (turn.checks.get("source") === source) {
        // A bad workspace tree may be rejected before check_app captures a digest.
        this.toolContext(turn).onCheck({kind:"source", status:"failed", code:"structure"}, undefined);
      }
      source = turn.checks.get("source");
    }
    if (!digest || source?.check.status !== "done" || source.digest !== digest) {
      return { digest, failures:["源码"], pending:[], missing:[], detail };
    }
    const expected = ["desktop", "mobile"];
    if (["node","python"].includes(raw.bundle?.runtime)) expected.unshift("api");
    const failures = [], pending = [], missing = [];
    for (const key of expected) {
      const check = turn.checks.get(key);
      if (check?.digest === digest && check.check.status === "done") continue;
      pending.push(checkLabels[key]);
      if (check?.failedDigest === digest || (check?.digest === digest && check.invalidScenario)) failures.push(checkLabels[key]);
      else if (turn.baseline !== digest && (!check || check.digest !== digest)) missing.push(checkLabels[key]);
    }
    if (failures.length || missing.length) return { digest, failures, pending, missing };
    const snapshot = await buildCompletionResult(this.config.workspace, text);
    turn.controller.signal.throwIfAborted();
    if (snapshot.state !== "ready" || !snapshot.html?.trim())
      return { digest, failures:["交付构建"], pending, missing:[], detail:snapshot.text };
    return { digest, failures, pending, missing, snapshot };
  }
  async drive(turn) {
    const signal = turn.controller.signal;
    this.prepareBase(turn.base, turn.baseHash);
    this.db.prepare("INSERT OR REPLACE INTO lc_draft(slot,owner) VALUES(1,?)").run(turn.id);
    this.recoveredDraftBase = undefined;
    const baseline = turn.base === undefined ? completionResult(this.config.workspace, "") : turn.base;
    turn.baseline = baseline?.html ? sourceDigest(baseline.html, baseline.bundle) : null;
    turn.timer = setTimeout(() => {
      logTurn(turn, "lc_agent.turn_limit", "deadline");
      this.finish(turn, "failed", "本轮生成达到执行时间上限，已停止。");
      turn.controller.abort();
    }, this.turnLimit).unref();
    const history = this.history(turn);
    let messages = [turn.message], invalidStreak = 0, hint = "", lastReview, reviewInstruction = "";
    let contextBytes = 180_000, maxTokens = 16_384;
    for (turn.step = 0; turn.step < maxSteps;) {
      turn.step++;
      signal.throwIfAborted();
      // Keep the original active goal at position zero even after private review reminders.
      // Bound retained memory between calls as well as the provider's wire context.
      if (Buffer.byteLength(JSON.stringify(messages)) > 360_000) messages = compactMessages(messages, 180_000, 0);
      let model;
      try {
        model = await callModel({ origin: process.env.LC_PLATFORM_ORIGIN, projectId: this.config.projectId,
          token: process.env.LC_INFERENCE_TOKEN, messageId: turn.id, provider: turn.provider, model: turn.model,
          system: buildSystemPrompt() + (hint ? "\n\n" + hint : ""),
          messages: [...history, ...(turn.provider === "deepseek" ? withRepairHint(messages, hint) : messages)],
          goalIndex:history.length, contextBytes, maxTokens, stream:invalidStreak < 2, tools: toolDefinitions, signal });
      } catch (error) {
        signal.throwIfAborted();
        const reason = safeModelReason(error);
        const tooLong = reason === "upstream_context" || reason === "platform_context" ||
          reason === "parse_context_limit" || (reason === "gateway_http" && error.status === 413);
        if (!error?.recoverable && !tooLong) throw error;
        if (tooLong) {
          const previousBytes = Number.isSafeInteger(error.historyBytes) ? Math.min(contextBytes, error.historyBytes) : contextBytes;
          contextBytes = Math.max(2048, Math.floor(previousBytes / 2));
          maxTokens = Math.max(1024, Math.floor(maxTokens / 2));
        }
        logTurn(turn, "lc_agent.parse_recover", reason ?? "parse_protocol", error.status);
        if (++invalidStreak >= maxConsecutiveInvalid) {
          await this.finishAtLimit(turn, failureText(reason));
          return;
        }
        if (reason === "upstream_response" && error.upstreamStatus === 400) {
          // A compatible endpoint can accept the first request but reject its own
          // previous tool/reasoning envelope. Resume from the actual files.
          messages = [turn.message];
          maxTokens = Math.max(1024, Math.floor(maxTokens / 2));
          const paths = new Set(turn.activity?.events.filter(e => e.status === "done" && e.kind !== "read").map(e => e.path));
          hint = ["模型供应商未接受上一组消息。请先核对工作区并继续本轮原始需求。",
            paths.size ? "近期修改的文件：" + [...paths].join("、") : "",
            reviewInstruction].filter(Boolean).join("\n");
        } else {
          hint = tooLong ? "本次推理请求过长，系统已缩短上下文。继续本轮原始目标，按需分段读取文件，只提交剩余的小步修改。" : formatHint;
        }
        continue;
      }
      signal.throwIfAborted();
      invalidStreak = 0;
      hint = "";
      messages.push(model.assistant);
      if (model.toolCalls.length) {
        const results = [];
        for (const call of model.toolCalls) {
          signal.throwIfAborted();
          const result = await executeTool(call.name, call.input, this.toolContext(turn));
          signal.throwIfAborted();
          if (result.isError) logTurn(turn, "lc_agent.tool_feedback", "tool_error");
          results.push({ id: call.id, ...result });
        }
        const replies = toolResultMessages(turn.provider, results);
        messages.push(...replies);
        // A rejected operation still gets its exact tool response for this model turn.
        // Never journal the malformed call or leave behind an unmatched result.
        if (results.every(result => !result.isError)) {
          this.store(turn.id, model.assistant);
          for (const reply of replies) this.store(turn.id, reply);
        }
        continue;
      }
      this.store(turn.id, model.assistant);
      const review = await this.reviewDelivery(turn, model.text);
      signal.throwIfAborted();
      if (review.failures.length || review.missing.length) {
        const failed = review.failures.join("、");
        const missing = review.missing.join("、");
        // A new source revision or a resolved subset of checks earns its own repair attempt.
        const key = JSON.stringify([review.digest ?? turn.changes ?? 0, failed, missing]);
        if (lastReview === key) {
          logTurn(turn, "lc_agent.review_incomplete", failed ? "check_failed" : "check_missing");
          this.finish(turn, "failed", (failed ? "以下检查仍需要修复并复测：" + failed :
            "以下检查尚未在修改后的源码上执行：" + missing) + "。可在本对话继续修改草稿。");
          return;
        }
        lastReview = key;
        let instruction = "";
        if (failed) {
          instruction += "实际检查尚未通过。请修复后在最终源码上重跑：" + failed + "。";
          if (review.detail) instruction += "\n检查工具返回的诊断数据：" + JSON.stringify(review.detail);
        }
        if (missing) {
          instruction += "\n请用 check_app 补测当前改动：" + missing + "。后端接口请用目标相关的 /api/ 请求和字段断言，浏览器请在指定宽度执行实际操作并断言结果和布局。";
        }
        reviewInstruction = instruction.trim();
        const reminder = { role:"user", content:reviewInstruction };
        messages.push(reminder);
        continue;
      }
      const source = review.snapshot;
      const note = review.pending.length ? "\n\n本轮在当前源码上尚无通过回执的检查：" + review.pending.join("、") + "。" : "";
      this.finish(turn, "ready", (source.text || "本轮修改已完成。").slice(0, 16000 - note.length) + note, source.html, source.bundle);
      return;
    }
    logTurn(turn, "lc_agent.turn_limit", "step_limit");
    await this.finishAtLimit(turn, "本轮达到模型调用次数上限，工作副本已保留。");
  }
  async finishAtLimit(turn, message) {
    // If only the final model summary is missing, deliver the checked change with an explicit caveat.
    // An unchanged baseline, unfinished plan, or a failing/missing check cannot qualify.
    if (turn.changes && !turn.activity?.plan?.some(item => item.status !== "done")) {
      const review = await this.reviewDelivery(turn, "");
      turn.controller.signal.throwIfAborted();
      if (review.snapshot && review.digest !== turn.baseline) {
        const verification = review.pending.length ? "当前修改已构建，尚无通过回执的检查：" + review.pending.join("、") + "。" :
          "当前修改已构建并通过检查。";
        this.finish(turn, "ready", verification + "模型未完成本轮总结，请在预览中核对需求。",
          review.snapshot.html, review.snapshot.bundle);
        return;
      }
    }
    this.finish(turn, "failed", message);
  }
  async close() {
    this.closing = true;
    await this.tail;
    this.current?.controller.abort();
    await this.running;
    await super.close();
  }
}

// Render as escaped text under a scriptless policy. Visiting the inspector must
// never execute a workspace file, including an unfinished index.html.
const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function inspector(inbox) {
  const snapshot = completionResult(inbox.config.workspace, "");
  const files = snapshot.bundle?.files ?? (snapshot.html == null ? {} : { "index.html": snapshot.html });
  const receipts = inbox.db.prepare(`SELECT c.state,c.text FROM conclusions c JOIN handoffs h ON h.id=c.id
    ORDER BY h.rowid DESC LIMIT 12`).all();
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>项目检视 · 棱创AI</title><main><h1>项目检视</h1><h2>最近生成记录</h2>'
    + (receipts.map(row => '<details><summary>' + escape(({ ready:"已完成", failed:"未完成", cancelled:"已取消" })[row.state] || "生成记录") + '</summary><pre>' + escape(row.text) + '</pre></details>').join("") || '<p>暂无完成的记录。</p>')
    + '<h2>当前源码</h2>' + (Object.entries(files).map(([name, value]) => '<details><summary>' + escape(name) + '</summary><pre>' + escape(value) + '</pre></details>').join("") || '<p>暂无可读取的源码。</p>') + '</main></html>';
}
async function main() {
  const config = prepareProjectVolumes(configuration(process.env));
  if (process.env.LC_PLATFORM_ORIGIN)
    process.env.LC_INFERENCE_TOKEN = createHmac("sha256", config.token).update("lingchuang-inference/v1").digest("hex");
  const inbox = new WebAgentInbox(config);
  const http = projectHttp(inbox);
  const server = createServer((req, res) => {
    if (req.headers.host !== config.origin.host) return res.writeHead(403).end();
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/__lingchuang/open" && req.method === "GET") return http.open(res);
    const action = path.slice("/__lingchuang/".length);
    if (path.startsWith("/__lingchuang/") && http.actions.includes(action)) return void http.handle(action, req, res);
    if (!["GET","HEAD"].includes(req.method) || !["/", "/index.html"].includes(path)) return res.writeHead(403).end();
    if (!http.editorFor(req)) return res.writeHead(401, { "Cache-Control": "no-store" }).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'", "X-Content-Type-Options": "nosniff" });
    res.end(req.method === "HEAD" ? undefined : inspector(inbox));
  });
  const shutdown = async () => {
    server.close();
    server.closeAllConnections();
    await inbox.close();
    await http.close();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  server.listen(Number(process.env.LC_PORT || 3080), process.env.LC_BIND_HOST || "127.0.0.1");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
