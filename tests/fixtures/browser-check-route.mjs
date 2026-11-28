import { createHmac, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Run the deployed route, HMAC validation, queries and publishedDocument code.
// Its only database connection is this process's disposable in-memory database.
const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root, platform: "node", format: "esm", bundle: true, write: false,
  stdin: { resolveDir: root, contents: `
    export { POST } from "./app/api/inference/[id]/check/route";
    export { setTestDb } from "@/db";` },
  plugins: [{ name: "private-db", setup(builder) {
    builder.onResolve({ filter: /^@\/db$/ }, () => ({ path: "db", namespace: "browser-test" }));
    builder.onLoad({ filter: /.*/, namespace: "browser-test" }, () => ({
      contents: "let db; export const getDb = () => db; export const setTestDb = value => { db = value; }; export const isDuplicateKey = () => false;",
    }));
  } }],
});
const routeModule = "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64");

export async function browserCheckRoute(socket, defaultBody) {
  const { POST, setTestDb } = await import(routeModule + "#" + randomUUID());
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE owners (id TEXT PRIMARY KEY, account_id TEXT);
    CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT, thread_id TEXT, message_id TEXT UNIQUE, status TEXT, created_at TEXT);
    CREATE TABLE app_states (project_id TEXT, scope_id TEXT, state_json TEXT);
    INSERT INTO app_states VALUES ('protected', 'draft', '{"name":"draft-private"}'), ('protected', 'published', '{"name":"public-business"}');
    CREATE TABLE app_requests (id TEXT); INSERT INTO app_requests VALUES ('existing');`);
  const accessed = [];
  setTestDb({ prepare: sql => {
    accessed.push(sql);
    return { bind: (...params) => ({ first: async column => {
      const row = db.prepare(sql).get(...params);
      return row ? (column === undefined ? row : row[column]) : null;
    } }) };
  } });
  const secret = randomUUID();
  const env = { LC_BROWSER_EXECUTOR_SOCKET: socket, DSH_PROJECT_SECRET: secret, LC_QUEUE_SINCE: "2026-11-01", LC_SITE_ORIGIN: "" };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  function job({ owner = randomUUID(), account = null, project = randomUUID(), thread = project, status = "running", created = "2026-11-20" } = {}) {
    const id = randomUUID(), turn = randomUUID();
    db.prepare("INSERT OR IGNORE INTO owners VALUES (?,?)").run(owner, account);
    db.prepare("INSERT OR IGNORE INTO projects VALUES (?,?)").run(project, owner);
    db.prepare("INSERT INTO jobs VALUES (?,?,?,?,?,?)").run(id, project, thread === project ? null : thread, turn, status, created);
    const scoped = createHmac("sha256", secret).update("lingchuang-harness:" + thread).digest("hex");
    const token = createHmac("sha256", scoped).update("lingchuang-inference/v1").digest("hex");
    return { id, thread, owner, project, turn, token };
  }
  function request(actor, body = defaultBody, { token = actor.token, turn = actor.turn, signal } = {}) {
    return new Request("https://platform.invalid/api/inference/" + actor.thread + "/check", {
      method: "POST", signal, headers: {
        "Content-Type": "application/json", Authorization: "Bearer " + token, "x-lingchuang-turn": turn,
        Cookie: "private-session", "X-Private-Test": "never-forward",
      }, body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }
  const route = (actor, req) => POST(req, { params: Promise.resolve({ id: actor.thread }) });
  const send = (actor, body, options) => route(actor, request(actor, body, options));
  function close() {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    db.close();
  }
  return { db, accessed, job, request, route, send, close };
}
