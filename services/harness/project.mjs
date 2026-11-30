import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_HANDOFF_BYTES, MAX_SOURCE_BYTES, normalizeBundle } from "../../shared/web-bundle.mjs";
import { parseThreadGoal } from "../../shared/thread-goal.mjs";
import { accessPolicy, browserRoute, claimVolume, guardTool, managedEditor } from "./access.mjs";
import { closeActivity, observeActivity, readActivity } from "./activity.mjs";
import { unattributedTurnFailure } from "../../shared/inference-failure.mjs";
import { registerAppChecks } from "./check-app.mjs";
import { buildCompletionResult, previewHtml, recoverSourceWorkspace, restoreSourceWorkspace, sourceDigest } from "./source.mjs";
import catalog from "./models.json" with { type: "json" };

export { previewHtml };

const interruptedTurn = "生成服务在本轮执行期间重启，工作副本已保留。";
const disposed = reason => reason?.kind === "aborted" && reason.reason?.kind === "disposed";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const prefix = "/__lingchuang/";
const minute = 60_000;
const editorConnectGrace = 8_000;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export function configuration(env) {
  if (!uuid.test(env.LC_PROJECT_ID || "") || !/^[a-f0-9]{64}$/.test(env.LC_PROJECT_TOKEN || "")) {
    throw Error("A project UUID and its derived 64-character LC_PROJECT_TOKEN are required");
  }
  const origin = new URL(env.LC_PUBLIC_ORIGIN);
  if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password ||
      (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)))) {
    throw Error("LC_PUBLIC_ORIGIN must be a dedicated HTTPS origin or a loopback test origin");
  }
  if (!isAbsolute(env.DSH_HOME || "") || !isAbsolute(env.LC_WORKSPACE || "")) throw Error("Absolute project directories are required");
  if (env.LC_EDITOR_PATH && env.LC_EDITOR_PATH !== `/runtime/${env.LC_PROJECT_ID}/`) throw Error("Invalid project editor path");
  const editorPath = env.LC_EDITOR_PATH || "/";
  return { projectId: env.LC_PROJECT_ID, token: env.LC_PROJECT_TOKEN, data: env.DSH_HOME, workspace: env.LC_WORKSPACE,
    editorPath, secure: origin.protocol === "https:" || env.LC_EDITOR_SECURE === "1", origin };
}

// Both the launcher and a directly started LC agent must bind their data and
// source volumes before reading any application file or opening the receipt DB.
export function prepareProjectVolumes(config) {
  for (const dir of [config.workspace, config.data]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const workspace = realpathSync(config.workspace), data = realpathSync(config.data);
  const personal = join(homedir(), ".dsh");
  const nested = (parent, child) => {
    const rest = relative(parent, child);
    return rest === "" || (!rest.startsWith(`..${sep}`) && rest !== ".." && !isAbsolute(rest));
  };
  if (nested(workspace, data) || nested(data, workspace) ||
      [workspace, data].some(dir => nested(personal, dir) || nested(dir, personal))) {
    throw Error("Use two separate, dedicated project directories for the workspace and Harness state");
  }
  for (const dir of [workspace, data]) claimVolume(dir, config.projectId);
  return { ...config, workspace, data };
}

export function reject(status, message) { throw Object.assign(new Error(message), { status }); }
function json(res, status, value, extra) {
  res.writeHead(status, { ...headers, "Content-Type": "application/json; charset=utf-8", ...extra });
  res.end(JSON.stringify(value));
}
async function body(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") reject(415, "invalid_type");
  if (Number(req.headers["content-length"]) > MAX_HANDOFF_BYTES) reject(413, "too_large");
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_HANDOFF_BYTES) reject(413, "too_large");
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); } catch { reject(400, "invalid_json"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) reject(400, "invalid_json");
  return value;
}

function sourceBase(base) {
  if (base == null) return base;
  if (typeof base.id !== "string" || !uuid.test(base.id) || typeof base.html !== "string" ||
      Buffer.byteLength(base.html) > MAX_SOURCE_BYTES) reject(400, "invalid_source");
  if (base.bundle == null) return { id: base.id, html: base.html };
  let bundle;
  try { bundle = normalizeBundle(base.bundle); } catch { reject(400, "invalid_source"); }
  if (bundle.files["index.html"] !== base.html) reject(400, "invalid_source");
  return { id: base.id, html: base.html, bundle };
}

// DSH records the editor principal on native RPCs. The platform admits its
// message through the trusted in-process controller and has no remote principal.
function platformMessageId(source) {
  return source?.principal === undefined && (source?.kind === "user" || source?.kind === undefined) &&
    uuid.test(source?.rpcId || "") ? source.rpcId : null;
}

function journalTurn(events, messageId) {
  let turn, claimed = false, start = -1;
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    if (event.type === "turn/start") {
      if (start >= 0) return { turn, start, stop: index, end: -1 };
      turn = event.data.turn;
      claimed = false;
    } else if (turn !== undefined && !claimed && event.type === "user/message" && event.data.source?.rpcId) {
      claimed = true;
      if (platformMessageId(event.data.source) === messageId) start = index;
    } else if (event.type === "turn/end" && event.data.turn === turn) {
      if (start >= 0) return { turn, start, stop: index, end: index };
      turn = undefined;
    }
  }
  return start < 0 ? null : { turn, start, stop: events.length, end: -1 };
}

export class ProjectInbox {
  constructor(ctx, config) {
    this.ctx = ctx;
    this.config = config;
    this.sessionId = `session-${config.projectId}`;
    this.tail = Promise.resolve();
    this.finishing = new Map();
    this.admissions = 0;
    this.db = new DatabaseSync(join(config.data, "lingchuang.sqlite"));
    this.db.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS instance (slot INTEGER PRIMARY KEY CHECK(slot=1), project TEXT NOT NULL); CREATE TABLE IF NOT EXISTS handoffs (id TEXT PRIMARY KEY, hash TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0, provider TEXT, model TEXT)");
    this.db.prepare("INSERT OR IGNORE INTO instance VALUES(1, ?)").run(config.projectId);
    if (this.db.prepare("SELECT project FROM instance").get().project !== config.projectId) {
      this.db.close();
      throw Error("Harness data volume belongs to another project");
    }
    this.db.exec("CREATE TABLE IF NOT EXISTS conclusions (id TEXT PRIMARY KEY, state TEXT NOT NULL, text TEXT NOT NULL, html TEXT, bundle TEXT)");
    if (!this.db.prepare("PRAGMA table_info(conclusions)").all().some(column => column.name === "bundle"))
      this.db.exec("ALTER TABLE conclusions ADD COLUMN bundle TEXT");
    this.turnLimit = Number(process.env.LC_TURN_SECONDS || 600) * 1000;
    if (!Number.isSafeInteger(this.turnLimit) || this.turnLimit < 1000 || this.turnLimit > 3600000) throw Error("Invalid execution deadline");
    const columns = this.db.prepare("PRAGMA table_info(handoffs)").all().map(row => row.name);
    if (!columns.includes("provider")) this.db.exec("ALTER TABLE handoffs ADD COLUMN provider TEXT");
    if (!columns.includes("model")) this.db.exec("ALTER TABLE handoffs ADD COLUMN model TEXT");
    if (!columns.includes("interrupted")) this.db.exec("ALTER TABLE handoffs ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0");
    if (!columns.includes("base_hash")) this.db.exec("ALTER TABLE handoffs ADD COLUMN base_hash TEXT");
    if (!columns.includes("activity")) this.db.exec("ALTER TABLE handoffs ADD COLUMN activity TEXT");
    if (!columns.includes("check_sources")) this.db.exec("ALTER TABLE handoffs ADD COLUMN check_sources TEXT");
    if (!columns.includes("engine")) this.db.exec("ALTER TABLE handoffs ADD COLUMN engine TEXT NOT NULL DEFAULT 'dsh'");
    // An LC turn is admitted atomically before inference. A cold worker must never
    // replay it, including when the operator switched engines during the outage.
    this.db.exec("CREATE TABLE IF NOT EXISTS lc_draft (slot INTEGER PRIMARY KEY CHECK(slot=1), owner TEXT NOT NULL)");
    this.freezeInterrupted("lc-agent");
    this.recoveredDraftBase = this.draftBase();
    this.saveActivity = this.db.prepare(`UPDATE handoffs SET activity=?,check_sources=COALESCE(?,check_sources) WHERE id=?
      AND NOT EXISTS (SELECT 1 FROM conclusions WHERE conclusions.id=handoffs.id)
      AND (activity IS NULL OR json_extract(activity,'$.revision') < ?)`);
    if (config.workspace) recoverSourceWorkspace(config.workspace);
  }
  freezeInterrupted(engine) {
    this.db.prepare(`INSERT OR IGNORE INTO conclusions(id,state,text)
      SELECT id,'failed',? FROM handoffs WHERE engine=? AND id NOT IN (SELECT id FROM conclusions)`)
      .run(interruptedTurn, engine);
  }
  draftBase() {
    return this.db.prepare(`SELECT base_hash FROM handoffs JOIN lc_draft ON owner=handoffs.id
      JOIN conclusions c ON c.id=owner WHERE c.state='failed' AND (c.text=? OR handoffs.engine='lc-agent') AND handoffs.accepted=1 AND handoffs.interrupted=0
      AND handoffs.rowid=(SELECT MAX(rowid) FROM handoffs)`).get(interruptedTurn)?.base_hash;
  }
  async reconcileColdInbox() {
    const receipts = this.db.prepare("SELECT id, accepted FROM handoffs WHERE interrupted=0 AND engine='dsh'").all();
    if (!receipts.length) return;
    const stored = (await this.ctx.sessionQuery.listSessions()).find(row => row.header.id === this.sessionId);
    if (!stored) return;
    if (stored.header.cwd !== this.config.workspace) throw Error("Unexpected Harness workspace");
    const { events } = await this.ctx.sessionQuery.readSession(this.sessionId);
    const admitted = new Set(), started = new Set();
    for (const event of events) {
      if (event.type === "user/message") started.add(platformMessageId(event.data.source));
      else if (event.type === "agent/inbox/spliced") {
        for (const message of event.data.inserted) admitted.add(platformMessageId(message.source));
      }
    }
    const confirm = this.db.prepare("UPDATE handoffs SET accepted=1 WHERE id=?");
    for (const row of receipts) if (!row.accepted && (started.has(row.id) || admitted.has(row.id))) confirm.run(row.id);
    // The SDK journal can reach disk just before a worker exits. Freeze the
    // final completed turn before the next handoff can replace its files.
    const lastTurn = events.slice(events.findLastIndex(event => event.type === "turn/start"));
    const firstRpc = lastTurn.find(event => event.type === "user/message" && event.data.source?.rpcId);
    const lastId = platformMessageId(firstRpc?.data.source);
    const end = lastTurn.find(event => event.type === "turn/end");
    if (lastId && receipts.some(row => row.id === lastId) && end && !this.conclusion(lastId))
      await progress(this.ctx, this, lastId);
    // A shutdown can leave edits newer than the platform's last version. The
    // next handoff may inherit them only from this disk's last admitted turn
    // and only if the platform supplies exactly the same version and source.
    const reason = end?.data.reason;
    if (!this.recoveredDraftBase && lastId && (!end || disposed(reason))) {
      this.recoveredDraftBase = this.db.prepare(`SELECT h.base_hash FROM handoffs h
        LEFT JOIN conclusions c ON c.id=h.id WHERE h.rowid=(SELECT MAX(rowid) FROM handoffs)
        AND h.id=? AND h.accepted=1 AND h.interrupted=0 AND (c.state IS NULL OR c.state='failed')`)
        .get(lastId)?.base_hash;
    }
    // Cold query/restore already supplies the SDK's interrupted turn/end for a
    // started turn. Only an admission without a first user/message needs repair.
    const abandoned = new Set(receipts.filter(row => !started.has(row.id) && (row.accepted || admitted.has(row.id))).map(row => row.id));
    if (!abandoned.size) return;
    const { agent, error } = await this.ctx.sessionController.resolveAgent(this.sessionId);
    if (error || !agent) throw Error("Harness cannot restore its admitted inbox");
    await agent.runMaintenance(async () => {
      // Remove only the previous process's admitted items. No followup, wake
      // or inference occurs. The immutable splice log retains the admission.
      for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
        if (abandoned.has(message.source?.rpcId)) agent.inbox.remove(message.id);
      }
      if (!(await this.ctx.sessions.flush(agent.session))) throw Error("Harness recovery is not durable");
      const mark = this.db.prepare("UPDATE handoffs SET accepted=1, interrupted=1 WHERE id=?");
      for (const id of abandoned) mark.run(id);
    });
  }
  conclusion(id) {
    const row = this.db.prepare(`SELECT c.state,c.text,c.html,c.bundle,h.activity,h.check_sources FROM conclusions c
      LEFT JOIN handoffs h ON h.id=c.id WHERE c.id=?`).get(id);
    if (!row) return;
    const { bundle: encodedBundle, activity: encoded, check_sources: sources, ...rest } = row;
    const bundle = encodedBundle && JSON.parse(encodedBundle);
    let activity = closeActivity(readActivity(encoded));
    if (rest.state === "ready" && rest.html && activity?.checks && sources) {
      const known = JSON.parse(sources);
      if (activity.checks.some(check => known[check.id])) {
        const final = sourceDigest(rest.html, bundle);
        activity = { ...activity, revision: Math.min(activity.revision + 1, 0xffffffff),
          checks: activity.checks.map(check => known[check.id] ? { ...check, current: known[check.id] === final } : check) };
      }
    }
    return { ...rest, ...(bundle && { bundle }), ...(activity && { activity }) };
  }
  record(id, state, text, html = null, bundle = null) {
    this.db.prepare("INSERT OR IGNORE INTO conclusions(id,state,text,html,bundle) VALUES(?,?,?,?,?)")
      .run(id, state, text, html, bundle ? JSON.stringify(bundle) : null);
    if (this.current?.id === id) this.current.closed = true;
  }
  bindOwner(source) {
    if (this.current.claimed || !source?.rpcId) return;
    this.current.claimed = true;
    const id = platformMessageId(source);
    if (!id) {
      this.db.exec("DELETE FROM lc_draft");
      this.recoveredDraftBase = undefined;
      return;
    }
    const row = this.db.prepare("SELECT activity,check_sources FROM handoffs WHERE id=?").get(id);
    if (row) {
      this.db.prepare("INSERT OR REPLACE INTO lc_draft(slot,owner) VALUES(1,?)").run(id);
      this.current.id = id;
      this.current.activity = readActivity(row.activity);
      this.current.checkSources = row.check_sources ? JSON.parse(row.check_sources) : {};
    }
  }
  observe(session, event) {
    if (session.id !== this.sessionId) return;
    if (event.type === "turn/start") {
      clearTimeout(this.deadline);
      this.current = { turn: event.data.turn, id: null, text: "", claimed: false, closed: false, activity: null };
      const turn = this.current;
      this.deadline = setTimeout(() => {
        if (this.current !== turn) return;
        if (turn.id) this.record(turn.id, "failed", "本轮生成达到执行时间上限，已停止。");
        this.ctx.agents.get(this.sessionId)?.cancel({ kind: "user" }, { keepInbox: true });
      }, this.turnLimit).unref();
    }
    if (!this.current) return;
    if (event.type === "user/message") this.bindOwner(event.data.source);
    if (this.current.id && !this.current.closed) {
      const next = observeActivity(this.current.activity, event, this.current.turn, this.config.workspace, this.current.id);
      if (next !== this.current.activity) {
        let evidence = null;
        if (event.type === "plugin:lingchuang/check") {
          const sources = { ...this.current.checkSources };
          if (this.current.checkDigest) sources[event.seq] = this.current.checkDigest;
          this.current.checkSources = Object.fromEntries(next.checks.filter(check => sources[check.id]).map(check => [check.id, sources[check.id]]));
          evidence = JSON.stringify(this.current.checkSources);
        }
        this.saveActivity.run(JSON.stringify(next), evidence, this.current.id, next.revision);
        this.current.activity = next;
      }
    }
    if (event.type === "assistant/message") {
      const text = event.data.message.content.filter(block => block.type === "text").at(-1)?.text;
      if (text) this.current.text = text.slice(0,16000);
    }
    if (event.type === "turn/end" && event.data.turn === this.current.turn) {
      clearTimeout(this.deadline);
      const { id, text, closed } = this.current;
      this.current = null;
      if (id && !closed) {
        if (event.data.reason.kind === "completed") {
          // Capture the source before another handoff can replace it. The captured
          // React bundle can finish compiling after the SDK turn ends.
          const finish = buildCompletionResult(this.config.workspace, text).then(outcome =>
            this.record(id, outcome.state, outcome.text, outcome.html, outcome.bundle))
            .finally(() => this.finishing.delete(id));
          this.finishing.set(id, finish);
        } else this.record(id, "failed", disposed(event.data.reason) ? interruptedTurn : unattributedTurnFailure);
      }
    }
  }
  claim(agent, message, turn) {
    if (agent.id !== this.sessionId || !this.current || this.current.turn !== turn || this.current.claimed) return;
    this.bindOwner(message.source);
    const id = this.current.id;
    // The SDK removes a claim from the inbox before it logs user/message or opens the model connection.
    if (id && this.conclusion(id)?.state === "cancelled") {
      this.current.closed = true;
      agent.cancel({ kind: "user" }, { keepInbox: true });
    }
  }
  async receipt(id) {
    if (!uuid.test(id || "")) reject(400, "invalid_message");
    await this.finishing.get(id);
    const accepted = Boolean(this.db.prepare("SELECT accepted FROM handoffs WHERE id=?").get(id)?.accepted);
    const conclusion = this.conclusion(id);
    if (conclusion) return { accepted, ...conclusion };
    return accepted ? { accepted, ...await this.progress(id) } : { accepted, state: "missing" };
  }
  progress(id) { return progress(this.ctx, this, id); }
  turnActive() { return this.finishing.size > 0 || this.ctx.agents.get(this.sessionId)?.status === "running"; }
  cancel(id) {
    if (!uuid.test(id || "")) reject(400, "invalid_message");
    const op = this.tail.then(async () => {
      const result = await this.receipt(id);
      if (["ready","failed","cancelled"].includes(result.state)) {
        // A cancellation may reach the replacement process after it froze the old
        // receipt as interrupted. Preserve that receipt but discard its draft lease.
        if (result.state === "failed" && this.recoveredDraftBase !== undefined &&
            this.db.prepare("SELECT id FROM handoffs ORDER BY rowid DESC LIMIT 1").get()?.id === id) {
          this.db.prepare("UPDATE handoffs SET interrupted=1 WHERE id=?").run(id);
          this.db.prepare("DELETE FROM lc_draft WHERE owner=?").run(id);
          this.recoveredDraftBase = undefined;
        }
        return result;
      }
      // A durable tombstone also wins a race with a delayed first delivery.
      this.record(id, "cancelled", "本轮生成已取消。");
      await this.cancelExecution(id);
      return this.receipt(id);
    });
    this.tail = op.catch(() => {});
    return op;
  }
  async cancelExecution(id) {
    const agent = this.ctx.agents.get(this.sessionId);
    if (agent) {
      for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
        if (message.source?.rpcId === id) agent.inbox.remove(message.id);
      }
      if (this.current?.id === id) agent.cancel({ kind: "user" }, { keepInbox: true });
      if (!(await this.ctx.sessions.flush(agent.session))) throw Error("Cancellation was not flushed");
    }
  }
  accepted() { return Boolean(this.db.prepare("SELECT 1 FROM handoffs WHERE accepted=1 LIMIT 1").get()); }
  enqueue(messageId, prompt, base, provider, model, goal) {
    if (!uuid.test(messageId || "") || typeof prompt !== "string" || !prompt.trim() || prompt.length > 24000) reject(400, "invalid_message");
    if ((provider !== undefined || model !== undefined) &&
        !catalog.some(group => group.provider === provider && group.models.some(entry => entry.id === model))) reject(400, "invalid_model");
    const validatedBase = sourceBase(base);
    const snapshot = parseThreadGoal(goal);
    if (goal !== undefined && !snapshot) reject(400, "invalid_goal");
    this.admissions++;
    const op = this.tail.then(() => this.deliver(messageId, prompt, validatedBase, provider, model, snapshot))
      .finally(() => { this.admissions--; });
    this.tail = op.catch(() => {});
    return op;
  }
  deliveryIdentity(messageId, prompt, base, provider, model, goal) {
    if (this.conclusion(messageId)?.state === "cancelled") reject(409, "message_cancelled");
    const hash = goal ? "goal-v1:" + digest(JSON.stringify([prompt, goal])) : digest(prompt);
    const baseHash = base === undefined ? "continue" : digest(JSON.stringify(base && [base.id, base.bundle ?? base.html]));
    const previous = this.db.prepare("SELECT hash, accepted, provider, model, base_hash FROM handoffs WHERE id=?").get(messageId);
    // Pre-catalog volumes admitted only the built-in DeepSeek default.
    if (previous && (previous.hash !== hash || (previous.base_hash != null && previous.base_hash !== baseHash) || (provider !== undefined &&
        (provider !== (previous.provider ?? "deepseek") || model !== (previous.model ?? "deepseek-flash")))))
      reject(409, "message_conflict");
    return { hash, baseHash, previous, receipt: { status: "accepted", sessionId: this.sessionId } };
  }
  prepareBase(base, baseHash) {
    if (base !== undefined && baseHash !== this.recoveredDraftBase) {
      this.recoveredDraftBase = undefined;
      this.db.exec("DELETE FROM lc_draft");
      const files = base === null ? {} : base.bundle?.files ?? { "index.html": base.html };
      restoreSourceWorkspace(this.config.workspace, files);
    } else recoverSourceWorkspace(this.config.workspace);
  }
  async deliver(messageId, prompt, base, provider, model, goal) {
    const { hash, baseHash, previous, receipt } = this.deliveryIdentity(messageId, prompt, base, provider, model, goal);
    if (previous && (previous.accepted || this.conclusion(messageId))) return receipt;
    const controller = this.ctx.sessionController;
    const records = await this.ctx.sessionQuery.listSessions();
    const stored = records.find(record => record.header.id === this.sessionId);
    if (stored && stored.header.cwd !== this.config.workspace) throw Error("Unexpected Harness workspace");
    if (previous && stored) {
      // Recover a crash after Harness admitted the prompt but before our receipt
      // was saved. The persisted request is authoritative even after key removal.
      const { events } = await this.ctx.sessionQuery.readSession(this.sessionId);
      const admitted = events.some(event => event.type === "user/message" ? platformMessageId(event.data.source) === messageId :
        event.type === "agent/inbox/spliced" && event.data.inserted.some(message => platformMessageId(message.source) === messageId));
      if (admitted) {
        const live = this.ctx.sessions.get(this.sessionId);
        if (live && !(await this.ctx.sessions.flush(live))) throw Error("Harness receipt is not durable");
        this.db.prepare("UPDATE handoffs SET accepted=1 WHERE id=?").run(messageId);
        return receipt;
      }
    }
    const available = await controller.modelCatalog();
    const route = provider === "deepseek" ? "deepseek-official" : provider;
    const selection = provider ? { provider: route, model } : available.default;
    if (!available.groups.some(group => group.id === selection.provider &&
      group.models.some(entry => entry.id === selection.model))) reject(503, "unavailable");
    if (!stored) {
      const created = await controller.create({
        sessionId: this.sessionId, workspaceId: this.workspace.id, agentPreset: "lingchuang-web",
      });
      if (created.sessionId !== this.sessionId) throw Error("Unexpected Harness session identity");
    } else {
      if (!this.workspace.sessionIds.includes(this.sessionId)) await this.workspace.attachSession(this.sessionId);
    }
    const { agent, error } = await controller.resolveAgent(this.sessionId);
    if (error || !agent) throw Error("Harness project agent unavailable");
    const admit = async (signal) => {
      const active = agent.model.current() || available.default;
      if (provider && (active.provider !== selection.provider || active.model !== selection.model))
        await controller.selectModel({ sessionId: this.sessionId, ...selection });
      const current = agent.model.current() || available.default;
      const chosen = current.provider === "deepseek-official" ? "deepseek" : current.provider;
      this.db.prepare("INSERT OR IGNORE INTO handoffs(id, hash, provider, model, base_hash) VALUES(?, ?, ?, ?, ?)")
        .run(messageId, hash, chosen, current.model, baseHash);
      this.prepareBase(base, baseHash);
      const content = [];
      if (goal) {
        const objective = goal.objective === prompt ? "本轮需求也是本对话的目标。" : "本对话的目标\n" + goal.objective;
        const criteria = goal.criteria.length ? "\n\n用户指定的验收条件\n" + goal.criteria.map((item, i) => (i + 1) + ". " + item).join("\n") : "";
        content.push({type: "text", text: objective + criteria + "\n\n以下为本轮需求。"});
      }
      content.push({type: "text", text: prompt});
      const accepted = await controller.prompt({ requestId: messageId, sessionId: this.sessionId, mode: "queue", content }, signal);
      if (!accepted.accepted || !(await this.ctx.sessions.flush(agent.session))) throw Error("Harness did not durably admit this message");
      this.recoveredDraftBase = undefined;
    };
    if (provider || base !== undefined) {
      // This official lock reserves a genuinely idle agent. Browser prompts that
      // arrive during the short mutation cannot start driving it until release.
      let admission;
      try { admission = agent.runMaintenance(admit); }
      catch { reject(409, "turn_busy"); }
      await admission;
    } else {
      await admit(new AbortController().signal);
    }
    this.db.prepare("UPDATE handoffs SET accepted=1 WHERE id=?").run(messageId);
    return receipt;
  }
  async close() { clearTimeout(this.deadline); await this.tail; await Promise.all(this.finishing.values()); this.db.close(); }
}

async function progress(ctx, inbox, messageId) {
  if (!uuid.test(messageId || "")) reject(400, "invalid_message");
  await inbox.finishing.get(messageId);
  const conclusion = inbox.conclusion(messageId);
  if (conclusion) return conclusion;
  const handoff = inbox.db.prepare("SELECT accepted,interrupted,activity FROM handoffs WHERE id=?").get(messageId);
  if (!handoff?.accepted) return { state: "pending" };
  if (handoff.interrupted) return { state: "failed", text: "生成服务在执行这条需求前重启，本轮已停止。请重新发送需求。", html: null };
  if (inbox.current?.id === messageId) {
    const activity = inbox.current.activity;
    return { state: "running", ...(activity && { activity }) };
  }
  const { events } = await ctx.sessionQuery.readSession(inbox.sessionId);
  const window = journalTurn(events, messageId);
  if (!window) return { state: "pending" };
  const { start, stop, end, turn } = window;
  const remaining = events.slice(start + 1, stop);
  // A cold SDK session can include a final tool/result repaired from the
  // journal. Start from the persisted projection and only consume newer events.
  const saved = readActivity(handoff.activity);
  let activity = saved;
  for (const event of remaining) activity = observeActivity(activity, event, turn, inbox.config.workspace, messageId);
  if (activity !== saved) inbox.saveActivity.run(JSON.stringify(activity), null, messageId, activity.revision);
  if (end < 0) return inbox.conclusion(messageId) ?? { state: "running", ...(activity && { activity }) };
  const messages = remaining.filter(event => event.type === "assistant/message").map(event => event.data.message);
  const text = (messages.flatMap(message => message.content.filter(block => block.type === "text").map(block => block.text)).filter(Boolean).at(-1) || "").slice(0, 16000);
  const failed = events[end].data.reason.kind !== "completed";
  let outcome;
  if (failed) outcome = {state:"failed",text:disposed(events[end].data.reason) ? interruptedTurn : unattributedTurnFailure,html:null};
  else if (events.slice(end+1).some(event => event.type === "turn/start")) outcome = {state:"ready",text,html:null};
  else outcome = await buildCompletionResult(inbox.config.workspace,text);
  inbox.record(messageId, outcome.state, outcome.text, outcome.html, outcome.bundle);
  return inbox.conclusion(messageId);
}

// Browsers omit the fragment from all HTTP requests. Navigate from a small public
// page so the credential exchange is same-origin even when the main site is elsewhere.
const launchPage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>打开棱创AI工作区</title><p id="status">正在打开项目工作区…</p><script>
const ticket = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
fetch("redeem", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ticket})})
  .then(async response => { if (!response.ok) throw Error(); const grant = await response.json();
    localStorage.setItem("dsh.sessions.current", JSON.stringify({sessionId:grant.sessionId}));
    location.replace(new URL("../", location.href).href);
  }).catch(() => { document.getElementById("status").textContent="工作区链接已失效，请回到棱创AI项目页重新打开。"; });
</script></html>`;
const scriptHash = createHash("sha256").update(launchPage.split("<script>")[1].split("</script>")[0]).digest("base64");

export const name = "lingchuang-private-project";
export const inject = ["webServer", "connection", "connection.authentication", "remoteAccess", "tools", "agents",
  "sessionController", "sessionQuery", "sessions", "workspaceRegistry", "workingDirectory"];

export async function apply(ctx) {
  const config = configuration(process.env);
  config.workspace = realpathSync(config.workspace);
  const { projectId, origin } = config;
  const inbox = new ProjectInbox(ctx, config);
  ctx.effect(() => () => inbox.close(), "project inbox");
  inbox.workspace = (await ctx.workspaceRegistry.resolveByPath(config.workspace)) ??
    (await ctx.workspaceRegistry.create(config.workspace, "棱创网站"));
  await inbox.reconcileColdInbox();
  ctx.on("session/event", (session, event) => inbox.observe(session, event));
  ctx.on("agent/inbox/claimed", ({ agent, message, turn }) => inbox.claim(agent, message, turn));
  if (process.env.LC_PLATFORM_ORIGIN) {
    // The first claimed project prompt owns its tool calls and retries. Prompts
    // submitted directly in the native editor do not belong to a platform job.
    function turnForRequest() {
      const source = inbox.current?.id ?? "native";
      if (inbox.current?.closed || (managedEditor() && source === "native"))
        throw Error("请在棱创 AI 工作台发送需求和选择模型。");
      return source;
    }
    ctx.on("llm-pi-ai/request-headers", (request, _headers, next) => {
      const headers = next();
      if (request.sessionId === inbox.sessionId) headers.set("x-lingchuang-turn", turnForRequest());
      return headers;
    });
    ctx.inject(["deepseekLlmApiExtensions"], child => {
      child.deepseekLlmApiExtensions.register("lingchuang_turn", {
        prepare: request => request.sessionId === inbox.sessionId ? { value: turnForRequest() } : undefined,
      });
    });
  }
  const http = projectHttp(inbox, () => ctx.connection.createPeer({ principal: { kind: "lingchuang-editor", projectId } }));
  ctx.effect(() => () => http.close(), "project editors");
  const { editorFor } = http;
  // DSH resolves relative read/write/edit targets against its committed session
  // cwd. Bind that resolver to the same real directory as the per-tool guard.
  ctx.on("working-directory/access", ({ agent, path }, next) => {
    const cwd = path ?? ctx.workingDirectory.get(agent.session);
    if (agent.id !== inbox.sessionId || cwd !== config.workspace) throw Error("只能使用当前项目的工作目录。");
    return next();
  }, { prepend: true });
  ctx.tools.guard((exec) => guardTool(config.workspace, inbox.sessionId, exec));
  await registerAppChecks(ctx, inbox);
  ctx.remoteAccess.registerPolicy("lingchuang-editor", accessPolicy(projectId, config.workspace, inbox.sessionId, () => inbox.workspace.id));
  ctx.connection.authentication.register({ authenticate: req => editorFor(req)?.peer });
  ctx.on("webserver/request", async (req, res, next) => {
    const path = new URL(req.url ?? "/", "http://dsh.invalid").pathname;
    if (req.headers.host !== origin.host) return json(res, 403, { status: "forbidden" });
    if (req.method === "GET" && path === prefix + "open") {
      http.open(res);
      return;
    }
    if (!path.startsWith(prefix)) {
      if (!browserRoute(req.method, path)) return json(res, 403, { status: "forbidden" });
      const grant = editorFor(req);
      if (grant) {
        grant.requests++;
        const done = () => {
          res.off("close", done); res.off("finish", done);
          grant.requests--;
        };
        res.once("close", done);
        res.once("finish", done);
      }
    }
    await next();
  }, { prepend: true });
  ctx.on("webserver/upgrade", async (req, socket, _head, peer, next) => {
    if (req.headers.host !== origin.host || peer?.principal.kind !== "lingchuang-editor" ||
      new URL(req.url ?? "/", "http://dsh.invalid").pathname !== "/api/remote.mux") return socket.destroy();
    const grant = editorFor(req);
    if (!grant || grant.peer !== peer) return socket.destroy();
    grant.connectUntil = 0;
    grant.sockets.add(socket);
    socket.once("close", () => grant.sockets.delete(socket));
    await next();
  }, { prepend: true });

  for (const action of http.actions) {
    ctx.effect(() => ctx.webServer.register({ kind: "exact", path: prefix + action, auth: "anonymous",
      handler: (req, res) => http.handle(action, req, res),
    }), `project ${action}`);
  }
}

export function projectHttp(inbox, createPeer) {
  const { config } = inbox;
  const { projectId, origin, editorPath, secure } = config;
  const cookieName = secure && editorPath === "/" ? "__Host-lc_editor" : `lc_editor_${projectId}`;
  const tickets = new Map();
  const editors = new Map();
  function editorFor(req) {
    const raw = req.headers instanceof Headers ? req.headers.get("cookie") : req.headers.cookie;
    const value = raw?.split(";").map(part => part.trim()).find(part => part.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
    if (!value || value.length !== 43) return;
    const grant = editors.get(digest(value));
    return grant && grant.expires > Date.now() ? grant : undefined;
  }
  function editorActive() {
    const now = Date.now();
    return [...tickets.values()].some(ticket => ticket.connectUntil > now) ||
      [...editors.values()].some(grant => grant.connectUntil > now || grant.requests > 0 || grant.sockets.size > 0);
  }
  async function release(id) {
    const grant = editors.get(id);
    if (!grant) return;
    editors.delete(id);
    clearTimeout(grant.timer);
    for (const socket of grant.sockets) socket.destroy();
    await grant.peer?.dispose();
  }
  const actions = ["handoff", "managed-handoff", "preview", "progress", "receipt", "cancel", "launch", "managed-launch", "redeem"];
  const open = res => {
    res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${scriptHash}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
      });
    res.end(launchPage);
  };
  async function handle(action, req, res) {
    try {
      if (req.method !== "POST") reject(405, "method_not_allowed");
      if (action !== "redeem") {
        const auth = req.headers.authorization ?? "";
        if (!/^Bearer [0-9a-f]{64}$/.test(auth) ||
            !timingSafeEqual(Buffer.from(auth.slice(7)), Buffer.from(config.token))) reject(401, "unauthorized");
      }
      const input = await body(req);
      if (action !== "redeem" && input.projectId !== projectId) reject(409, "incorrect_project");
      if (action.startsWith("managed-") && !process.env.LC_PLATFORM_ORIGIN) reject(503, "unconfigured_gateway");
      if (action === "handoff" || action === "managed-handoff") {
        const receipt = await inbox.enqueue(input.messageId, input.prompt, input.base, input.provider, input.model, input.goal);
        return json(res,200,input.wantProgress ? {...receipt,progress:true} : receipt);
      }
      if (action === "receipt") {
        await inbox.tail;
        return json(res, 200, await inbox.receipt(input.messageId));
      }
      if (action === "cancel") return json(res, 200, await inbox.cancel(input.messageId));
      if (action === "preview") return json(res, 200, { html: await previewHtml(config.workspace) });
      if (action === "progress") {
        if (!input.messageId) {
          const turnActive = inbox.turnActive();
          return json(res, 200, { state: turnActive || inbox.admissions > 0 || editorActive() ? "running" : "idle", turnActive });
        }
        return json(res, 200, await inbox.progress(input.messageId));
      }
      if (action === "launch" || action === "managed-launch") {
        if (!inbox.accepted()) reject(503, "unavailable");
        const now = Date.now();
        for (const [key, grant] of tickets) if (grant.expires <= now) tickets.delete(key);
        if (tickets.size >= 64) tickets.delete(tickets.keys().next().value);
        const ticket = secret();
        const expires = now + minute;
        tickets.set(digest(ticket), { expires, connectUntil: now + editorConnectGrace });
        const launch = editorPath === "/" ? origin.origin + prefix : editorPath + "__lingchuang/";
        return json(res, 200, { url: `${launch}open#${ticket}`, expiresAt: new Date(expires).toISOString() });
      }
      if (typeof input.ticket !== "string" || input.ticket.length !== 43) reject(401, "invalid_ticket");
      const key = digest(input.ticket);
      const ticket = tickets.get(key);
      tickets.delete(key);
      if (!ticket || ticket.expires <= Date.now()) reject(401, "invalid_ticket");
      if (editors.size >= 16) await release(editors.keys().next().value);
      const value = secret();
      const id = digest(value);
      const ttl = 30 * minute;
      const peer = createPeer?.();
      editors.set(id, { peer, expires: Date.now() + ttl, connectUntil: Date.now() + editorConnectGrace,
        sockets: new Set(), requests: 0, timer: setTimeout(() => void release(id), ttl).unref() });
      json(res, 200, { sessionId: inbox.sessionId }, {
        "Set-Cookie": `${cookieName}=${value}; Path=${editorPath}; HttpOnly; SameSite=Strict; Max-Age=${ttl / 1000}${secure ? "; Secure" : ""}`,
      });
    } catch (error) {
      const clientError = [400, 401, 405, 409, 413, 415, 503].includes(error.status);
      if (!clientError) console.error("Harness handoff failed", error.name, error.code ?? "");
      json(res, clientError ? error.status : 503, { status: clientError ? error.message : "unavailable" });
    }
  }
  return { actions, editorFor, open, handle, close: () => Promise.all([...editors.keys()].map(release)) };
}
