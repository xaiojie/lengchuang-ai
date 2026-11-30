// Per-conversation Web agent. Only its project gateway and bounded workspace tools
// are reachable by the model. Platform credentials stay in the parent gateway.
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";
import { sanitizeActivity } from "../../shared/job-activity.mjs";
import { configuration, prepareProjectVolumes, ProjectInbox, projectHttp, reject } from "./project.mjs";
import { buildCompletionResult, completionResult, sourceDigest } from "./source.mjs";
import { callModel, compactMessages, toolResultMessages } from "./lc-llm.mjs";
import { executeTool, toolDefinitions } from "./lc-tools.mjs";
import { buildSystemPrompt } from "./lc-prompt.mjs";

const maxSteps = 48;
const stopped = "本轮生成未完成，请检查模型额度或稍后重试。";
const checkLabels = { source: "源码", api: "后端接口", desktop: "桌面浏览器", mobile: "手机浏览器" };

function failureText(error) {
  if (error?.status === 401 || error?.status === 403) return "模型密钥无效或无权限，请检查所选供应商密钥。";
  if (error?.status === 402) return "模型供应商余额不足，请检查额度后重试。";
  if (error?.status === 429) return "模型供应商请求过于频繁，请稍后重试。";
  if (typeof error?.reason === "string" && error.reason.startsWith("parse_"))
    return "模型单次返回内容过长或工具参数不完整，已保留当前工作副本，请再发送一次继续完成。";
  return stopped;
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
      console.error(JSON.stringify({
        event: "lc_agent.turn_error",
        turn: turn.id,
        provider: turn.provider,
        model: turn.model,
        code: error?.code ?? error?.name ?? "Error",
        status: error?.status ?? null,
        reason: error?.reason ?? null,
      }));
      this.finish(turn, "failed", failureText(error));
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
    if (this.current?.id === id) this.current.controller.abort();
  }
  finish(turn, state, text, html = null, bundle = null) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.record(turn.id, state, text.slice(0, 16000), html, bundle);
      this.db.prepare("DELETE FROM lc_draft WHERE owner=?").run(turn.id);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  history() {
    // Past user intent and the actual frozen delivery survive restarts and a
    // protocol/model change. Never present old source reads as the restored tree.
    const rows = this.db.prepare(`SELECT m.message,c.state,c.text FROM lc_messages m JOIN conclusions c ON c.id=m.turn_id
      WHERE m.role='user' AND m.seq=(SELECT MIN(seq) FROM lc_messages WHERE turn_id=m.turn_id)
      ORDER BY m.seq DESC LIMIT 8`).all().reverse();
    return rows.flatMap(row => [JSON.parse(row.message), { role: "assistant",
      content: row.state === "ready" ? row.text : "上一轮未交付可用版本。" + row.text }]);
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
          const needsRepair = invalidScenario || (check.status === "failed" && check.code !== "unavailable");
          turn.checks.set(key, { check, digest, failedBefore: Boolean(prior?.failedBefore || needsRepair) });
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
    if (!source || !digest || source.digest !== digest) {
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
    if (!digest || source.check.status !== "done" || source.digest !== digest) {
      return { failures:["源码"], pending:[], missing:[], detail };
    }
    const expected = ["desktop", "mobile"];
    if (["node","python"].includes(raw.bundle?.runtime)) expected.unshift("api");
    const failures = [], pending = [], missing = [];
    for (const key of expected) {
      const check = turn.checks.get(key);
      if (check?.digest === digest && check.check.status === "done") continue;
      pending.push(checkLabels[key]);
      if (check?.failedBefore) failures.push(checkLabels[key]);
      else if (turn.baseline !== digest && (!check || check.digest !== digest)) missing.push(checkLabels[key]);
    }
    if (failures.length || missing.length) return { failures, pending, missing };
    const snapshot = await buildCompletionResult(this.config.workspace, text);
    turn.controller.signal.throwIfAborted();
    return { failures, pending, missing, snapshot };
  }
  async drive(turn) {
    const signal = turn.controller.signal;
    this.prepareBase(turn.base, turn.baseHash);
    this.db.prepare("INSERT OR REPLACE INTO lc_draft(slot,owner) VALUES(1,?)").run(turn.id);
    this.recoveredDraftBase = undefined;
    const baseline = turn.base === undefined ? completionResult(this.config.workspace, "") : turn.base;
    turn.baseline = baseline?.html ? sourceDigest(baseline.html, baseline.bundle) : null;
    turn.timer = setTimeout(() => {
      this.finish(turn, "failed", "本轮生成达到执行时间上限，已停止。");
      turn.controller.abort();
    }, this.turnLimit).unref();
    const history = this.history();
    let messages = [turn.message];
    let requestedRetest = false, requestedChecks = false, parseRecoveries = 0;
    for (let step = 0; step < maxSteps; step++) {
      signal.throwIfAborted();
      messages = compactMessages(messages);
      let model;
      try {
        model = await callModel({ origin: process.env.LC_PLATFORM_ORIGIN, projectId: this.config.projectId,
          token: process.env.LC_INFERENCE_TOKEN, messageId: turn.id, provider: turn.provider, model: turn.model,
          system: buildSystemPrompt(), messages: [...history, ...messages], tools: toolDefinitions, signal });
      } catch (error) {
        signal.throwIfAborted();
        if (error?.recoverable && parseRecoveries < 2) {
          parseRecoveries++;
          console.error(JSON.stringify({
            event: "lc_agent.parse_recover",
            turn: turn.id,
            attempt: parseRecoveries,
            reason: error.reason ?? null,
          }));
          const hint = "上一条回复因单次输出过长被截断或工具 JSON 参数不完整，未应用任何文件改动。请将剩余改动拆分为更小的文件或分批调用 write_files / edit_file（每次 1～2 个文件，避免单次输出过大）继续完成当前任务。";
          const tail = messages.at(-1);
          if (tail?.role === "user") {
            const merged = Array.isArray(tail.content)
              ? { ...tail, content: [...tail.content, { type: "text", text: hint }] }
              : { ...tail, content: String(tail.content) + "\n\n" + hint };
            messages[messages.length - 1] = merged;
          } else {
            const recovery = { role: "user", content: hint };
            this.store(turn.id, recovery);
            messages.push(recovery);
          }
          continue;
        }
        throw error;
      }
      signal.throwIfAborted();
      this.store(turn.id, model.assistant);
      messages.push(model.assistant);
      if (model.toolCalls.length) {
        const results = [];
        for (const call of model.toolCalls) {
          signal.throwIfAborted();
          const result = await executeTool(call.name, call.input, this.toolContext(turn));
          signal.throwIfAborted();
          results.push({ id: call.id, ...result });
        }
        for (const result of toolResultMessages(turn.provider, results)) {
          this.store(turn.id, result);
          messages.push(result);
        }
        continue;
      }
      const review = await this.reviewDelivery(turn, model.text);
      signal.throwIfAborted();
      if (review.failures.length || review.missing.length) {
        const failed = review.failures.join("、");
        const missing = review.missing.join("、");
        if (failed && requestedRetest) { this.finish(turn, "failed", "以下检查仍需要修复并复测：" + failed + "。"); return; }
        if (missing && requestedChecks && !failed) {
          this.finish(turn, "failed", "以下检查尚未在修改后的源码上执行：" + missing + "。"); return;
        }
        let instruction = "";
        if (failed) {
          requestedRetest = true;
          instruction += "实际检查尚未通过。请修复后在最终源码上重跑：" + failed + "。";
          if (review.detail) instruction += "\n检查工具返回的诊断数据：" + JSON.stringify(review.detail);
        }
        if (missing) {
          requestedChecks = true;
          instruction += "\n请用 check_app 补测当前改动：" + missing + "。后端接口请用目标相关的 /api/ 请求和字段断言，浏览器请在指定宽度执行实际操作并断言结果和布局。";
        }
        const reminder = { role:"user", content:turn.message.content + "\n\n" + instruction.trim() };
        this.store(turn.id, reminder);
        messages.push(reminder);
        continue;
      }
      const source = review.snapshot;
      if (source.state !== "ready" || !source.html?.trim()) { this.finish(turn, "failed", "当前工作副本未通过交付构建。"); return; }
      const note = review.pending.length ? "\n\n本轮在当前源码上尚无通过回执的检查：" + review.pending.join("、") + "。" : "";
      this.finish(turn, "ready", (source.text || "本轮修改已完成。").slice(0, 16000 - note.length) + note, source.html, source.bundle);
      return;
    }
    this.finish(turn, "failed", "本轮达到模型调用次数上限，工作副本已保留。");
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
