import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

process.env.LC_SANDBOX_AGENT = "1";

const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    loader: "ts",
    contents: `
      export { agentRunManager } from "./lib/agent/run-manager";
      export { GET as streamJob } from "./app/api/sandbox/[id]/stream/route";
      export { compactSnapshotForDb, reconcileSnapshot } from "./lib/agent/types";
      export { wakeQueue, synchronizeJobs, dispatchNext } from "./lib/runner/gateway";
    `,
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
  plugins: [
    {
      name: "queue-test-mocks",
      setup(builder) {
        builder.onResolve({ filter: /^@\/lib\/platform\/access$/ }, () => ({ path: "access", namespace: "queue-test" }));
        builder.onLoad({ filter: /^access$/, namespace: "queue-test" }, () => ({
          contents: "export async function requireThread(db, req, id) { return { thread: { id } } }",
        }));
        builder.onResolve({ filter: /^@\/db$/ }, () => ({ path: "db", namespace: "queue-test" }));
        builder.onResolve({ filter: /^@\/lib\/sandbox\/docker-sandbox$/ }, () => ({ path: "sandbox", namespace: "queue-test" }));
        builder.onLoad({ filter: /^db$/, namespace: "queue-test" }, () => ({
          contents: "export const getDb = () => globalThis.__queueTestDb; export const isDuplicateKey = () => false;",
        }));
        builder.onLoad({ filter: /^sandbox$/, namespace: "queue-test" }, () => ({
          contents: "export const sandboxManager = {};",
        }));
      },
    },
  ],
});

const { agentRunManager, compactSnapshotForDb, reconcileSnapshot, streamJob, wakeQueue, synchronizeJobs, dispatchNext } = await import(
  "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64")
);

function createMockDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE project_threads (id TEXT, project_id TEXT);
    INSERT INTO project_threads VALUES ('p1','p1'),('t2','p1');
    CREATE TABLE messages (id TEXT PRIMARY KEY, project_id TEXT, content TEXT);
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY, seq INTEGER, project_id TEXT, thread_id TEXT, message_id TEXT,
      status TEXT, detail TEXT, provider TEXT, model TEXT, reasoning_effort TEXT,
      started_at TEXT, updated_at TEXT, created_at TEXT, activity_snapshot TEXT
    );
  `);
  let queries = 0;
  const db = {
    sqlite,
    get queries() {
      return queries;
    },
    prepare(sql) {
      queries++;
      const normalized = sql.replace(/\s+FOR\s+UPDATE\b/gi, "");
      const make = (params = []) => ({
        bind: (...args) => make(args),
        async run() {
          const stmt = sqlite.prepare(normalized);
          if (/^\s*SELECT\b/i.test(normalized)) return { results: stmt.all(...params), meta: { changes: 0 } };
          const info = stmt.run(...params);
          return { results: [], meta: { changes: Number(info.changes ?? 0) } };
        },
        async all() {
          return this.run();
        },
        async first() {
          const { results } = await this.all();
          return results[0] ?? null;
        },
      });
      return make();
    },
    async transaction(work) {
      return work(db);
    },
  };
  return db;
}

function addJob(db, { id, seq, status, updatedAt = new Date().toISOString() }) {
  db.sqlite.prepare("INSERT INTO messages VALUES (?,?,?)").run(`m-${id}`, "p1", `prompt ${id}`);
  db.sqlite
    .prepare("INSERT INTO jobs VALUES (?,?,?,?,?,?,NULL,'deepseek','deepseek-flash',NULL,NULL,?,?,NULL)")
    .run(id, seq, "p1", "p1", `m-${id}`, status, updatedAt, updatedAt);
}

const statusOf = (db, id) => db.sqlite.prepare("SELECT status FROM jobs WHERE id=?").get(id).status;

/** Replace the heavy LLM/Docker loop with a controllable gate per job. */
function installFakeExecutor(db) {
  const gates = new Map();
  const started = [];
  agentRunManager.executeRun = async (run) => {
    started.push(run.jobId);
    await new Promise((resolve) => gates.set(run.jobId, resolve));
    db.sqlite.prepare("UPDATE jobs SET status='ready' WHERE id=?").run(run.jobId);
  };
  const finish = async (id) => {
    gates.get(id)?.();
    // allow .finally() + drainNextQueued() microtasks to settle
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  return { started, finish };
}

test("legacy runner entry points are no-ops in Sandbox Agent v2 mode", async () => {
  const db = createMockDb();
  addJob(db, { id: "j-legacy", seq: 1, status: "running" });
  const before = db.queries;
  wakeQueue(db);
  await synchronizeJobs(db);
  const outcome = await dispatchNext(db, "p1");
  assert.deepEqual(outcome, { state: "sandbox", canLaunch: false });
  assert.equal(db.queries, before, "legacy runner must not touch sandbox jobs");
  assert.equal(statusOf(db, "j-legacy"), "running");
});

test("a second job never aborts the active run; queued turns drain in FIFO order", async () => {
  const db = createMockDb();
  globalThis.__queueTestDb = db;
  const { started, finish } = installFakeExecutor(db);

  addJob(db, { id: "a", seq: 1, status: "running" });
  agentRunManager.startJob({ jobId: "a", projectId: "p1", threadId: "p1", messageId: "m-a", prompt: "a", provider: "deepseek", model: "deepseek-flash" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ["a"]);

  addJob(db, { id: "c", seq: 3, status: "queued" });
  addJob(db, { id: "b", seq: 2, status: "queued" });
  addJob(db, { id: "x", seq: 4, status: "cancelled" });

  // Directly starting "b" while "a" runs must be refused without aborting "a".
  agentRunManager.startJob({ jobId: "b", projectId: "p1", threadId: "p1", messageId: "m-b", prompt: "b", provider: "deepseek", model: "deepseek-flash" });
  assert.equal(agentRunManager.isRunning("a"), true);
  assert.equal(agentRunManager.isRunning("b"), false);
  assert.equal(await agentRunManager.drainNextQueued("p1", "p1"), false);

  await finish("a");
  assert.deepEqual(started, ["a", "b"], "oldest queued job (lowest seq) runs next");
  assert.equal(statusOf(db, "b"), "running");
  assert.equal(statusOf(db, "c"), "queued");

  await finish("b");
  assert.deepEqual(started, ["a", "b", "c"]);
  await finish("c");
  assert.deepEqual(started, ["a", "b", "c"], "cancelled jobs are never promoted");
  assert.equal(statusOf(db, "x"), "cancelled");
});

test("a stale running row left by a crashed process does not block the queue", async () => {
  const db = createMockDb();
  globalThis.__queueTestDb = db;
  const { started, finish } = installFakeExecutor(db);
  addJob(db, { id: "zombie", seq: 1, status: "running", updatedAt: new Date(Date.now() - 30 * 60_000).toISOString() });
  addJob(db, { id: "next", seq: 2, status: "queued" });
  // Use a distinct thread key so earlier tests' in-memory runs can't interfere.
  db.sqlite.exec("UPDATE jobs SET thread_id='t2'");
  assert.equal(await agentRunManager.drainNextQueued("p1", "t2"), true);
  assert.equal(statusOf(db, "zombie"), "failed");
  assert.equal(statusOf(db, "next"), "running");
  assert.equal(started.at(-1), "next");
  await finish("next");
});


const interruptedFrame = {
  version: 2, jobId: "turn", status: "running", phase: "第 24 轮：继续编写与验证…",
  updatedAt: 1, previewUrl: null,
  steps: [{ id: "text", kind: "text", status: "running", startedAt: 1, text: "交付完成" }],
};

test("boot recovery without a browser or a new request settles lost workers once", async () => {
  const db = createMockDb();
  globalThis.__queueTestDb = db;
  const { started, finish } = installFakeExecutor(db);
  const stale = new Date(Date.now() - 120_000).toISOString();
  addJob(db, { id: "lost", seq: 1, status: "running", updatedAt: stale });
  addJob(db, { id: "following", seq: 2, status: "queued" });
  addJob(db, { id: "stopping", seq: 3, status: "cancelling", updatedAt: stale });
  db.sqlite.exec("UPDATE jobs SET thread_id='t2' WHERE id='stopping'");
  await agentRunManager.recoverSandboxQueue();
  assert.equal(statusOf(db, "lost"), "failed");
  assert.equal(statusOf(db, "stopping"), "cancelled");
  assert.deepEqual(started, ["following"]);
  await agentRunManager.recoverSandboxQueue();
  await finish("following");
  assert.deepEqual(started, ["following"]);
  assert.equal(agentRunManager.getSnapshot("following"), null);
});

test("recovery leaves another worker's fresh heartbeat and archived tasks alone", async t => {
  const db = createMockDb();
  globalThis.__queueTestDb = db;
  const { started, finish } = installFakeExecutor(db);
  const previous = process.env.LC_QUEUE_SINCE;
  process.env.LC_QUEUE_SINCE = new Date(Date.now() - 300_000).toISOString();
  t.after(() => previous === undefined ? delete process.env.LC_QUEUE_SINCE : process.env.LC_QUEUE_SINCE = previous);
  addJob(db, { id: "remote", seq: 1, status: "running" });
  addJob(db, { id: "waiting", seq: 2, status: "queued" });
  addJob(db, { id: "archived", seq: 3, status: "running", updatedAt: "2020-01-01T00:00:00Z" });
  addJob(db, { id: "eligible", seq: 4, status: "queued" });
  db.sqlite.exec("UPDATE jobs SET thread_id='t2' WHERE id IN ('archived','eligible')");
  await agentRunManager.recoverSandboxQueue();
  assert.equal(statusOf(db, "remote"), "running");
  assert.equal(statusOf(db, "waiting"), "queued");
  assert.equal(statusOf(db, "archived"), "running");
  assert.deepEqual(started, ["eligible"]);
  await finish("eligible");
});

test("SSE reconnect only sends done after a committed terminal state", async () => {
  const db = createMockDb();
  globalThis.__queueTestDb = db;
  addJob(db, { id: "turn", seq: 1, status: "running" });
  db.sqlite.prepare("UPDATE jobs SET activity_snapshot=? WHERE id='turn'").run(JSON.stringify(interruptedFrame));
  const reconnect = async () => {
    const res = await streamJob(new Request("http://localhost/stream?jobId=turn"), { params: Promise.resolve({ id: "p1" }) });
    assert.equal(res.status, 200);
    return res.text();
  };
  assert.doesNotMatch(await reconnect(), /event: done/);
  for (const status of ["cancelled", "failed", "ready"]) {
    db.sqlite.prepare("UPDATE jobs SET status=? WHERE id='turn'").run(status);
    const body = await reconnect();
    const snapshot = JSON.parse(body.split("\n")[1].slice(6));
    assert.equal(snapshot.status, status);
    assert.doesNotMatch(snapshot.phase, /24/);
    assert.equal(snapshot.steps[0].status, status === "ready" ? "done" : "interrupted");
    assert.ok(body.includes(`event: done\ndata: ${JSON.stringify({ status })}`));
  }
});

test("large multibyte activity remains valid JSON and preserves the newest output", () => {
  const steps = Array.from({ length: 100 }, (_, i) => ({
    ...interruptedFrame.steps[0], id: String(i), text: "测试🚀".repeat(10_000),
  }));
  const packed = compactSnapshotForDb({ ...interruptedFrame, steps });
  assert.ok(Buffer.byteLength(packed) <= 56_000);
  const decoded = JSON.parse(packed);
  assert.equal(decoded.steps.at(-1).id, "99");
  assert.equal(reconcileSnapshot(decoded, "cancelled").steps.at(-1).status, "interrupted");
});
