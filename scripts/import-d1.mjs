import { copyFile, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { reportFailure, withMaintenanceConnection } from "./mysql-maintenance.mjs";
import { backfillLegacyThreads } from "../db/legacy-threads.mjs";

// Foreign-key parents precede their children. Only recorded legacy schema changes have a fallback.
const tables = [
  { name: "accounts", columns: "id email display_name password_hash created_at", defaults: { display_name: null } },
  { name: "owners", columns: "id account_id" },
  { name: "sessions", columns: "token_hash owner_id expires_at", keys: ["token_hash"] },
  { name: "auth_limits", columns: "key attempts expires_at", keys: ["key"] },
  { name: "projects", columns: "id owner_id creation_request_id title provider model created_at updated_at", sequence: true, selection: true },
  { name: "messages", columns: "id project_id role content request_id created_at", sequence: true },
  { name: "jobs", columns: "id project_id message_id status detail preview_url workspace_url provider model created_at updated_at", sequence: true, selection: true },
  { name: "versions", columns: "id project_id label html created_at", sequence: true, optional: true },
  { name: "publications", columns: "project_id version_id published_at", keys: ["project_id"], optional: true },
  { name: "model_keys", columns: "identity provider encrypted", keys: ["identity", "provider"], defaults: { provider: "deepseek" }, optional: true },
  { name: "model_usage", columns: "id project_id job_id provider model key_source status input_tokens output_tokens cache_read_tokens cache_write_tokens created_at", optional: true },
].map((table) => ({
  ...table,
  columns: table.columns.split(" "),
  keys: table.keys ?? ["id"],
  defaults: table.selection ? { provider: "deepseek", model: "deepseek-flash" } : table.defaults ?? {},
}));

// Opening the original WAL database, even read-only, could change its shared-memory sidecar.
// Copy a stable set of files and let SQLite build the shared-memory index only inside the temporary folder.
async function fileState(path) {
  try {
    const data = await stat(path, { bigint: true });
    return [data.dev, data.ino, data.size, data.mtimeNs, data.ctimeNs].join(":");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function withSnapshot(source, work) {
  const path = await realpath(source);
  if (!(await stat(path)).isFile()) throw new Error("请选择 D1 数据库的 .sqlite 文件。");
  const folder = await mkdtemp(join(tmpdir(), "lengchuang-d1-"));
  const target = join(folder, "snapshot.sqlite");
  const suffixes = ["", "-wal", "-journal"];
  const state = () => Promise.all(suffixes.map((suffix) => fileState(path + suffix)));
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await state();
      try {
        for (const [index, suffix] of suffixes.entries()) {
          if (before[index]) await copyFile(path + suffix, target + suffix);
          else await rm(target + suffix, { force: true });
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const after = await state();
      if (before[0] && before.every((value, index) => value === after[index])) {
        const sourceDb = new DatabaseSync(target, { readOnly: true, allowExtension: false });
        try {
          sourceDb.exec("PRAGMA query_only = ON; BEGIN");
          return await work(sourceDb);
        } finally {
          sourceDb.close();
        }
      }
      await delay(100);
    }
    throw new Error("D1 在复制期间持续写入，请暂停旧服务写入后重试。");
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}

const numericColumns = new Set(["seq", "attempts", "expires_at", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"]);
const decodeText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const quoted = (name) => "`" + name + "`"; // Only identifiers from the fixed table definitions.
function inspectSource(db) {
  const check = db.prepare("PRAGMA quick_check").all();
  if (check.length !== 1 || check[0].quick_check !== "ok" || db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("D1 源库未通过完整性或外键检查。");
  }
  const names = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
  const known = new Set(tables.map(({ name }) => name));
  const unknown = [...names].filter((name) => !known.has(name) && !/^(?:sqlite_|_cf_)/i.test(name) &&
    name !== "d1_migrations" && name !== "__drizzle_migrations");
  if (unknown.length) throw new Error("D1 含有未识别的数据表：" + unknown.join(", ") + "。请先核对迁移版本。");
  const artifacts = ["versions", "publications", "model_keys"];
  if ((artifacts.some((name) => names.has(name)) || names.has("model_usage")) && artifacts.some((name) => !names.has(name))) {
    throw new Error("D1 的版本、发布或密钥表缺失，请检查原数据库。");
  }
  const plans = [];
  for (const table of tables) {
    if (!names.has(table.name)) {
      if (table.optional) continue;
      throw new Error("D1 缺少必要的表 " + table.name + "。");
    }
    const available = new Set(db.prepare("PRAGMA table_info(" + quoted(table.name) + ")").all().map((field) => field.name));
    const extra = [...available].filter((name) => !table.columns.includes(name));
    const missing = table.columns.filter((name) => !available.has(name) && !Object.hasOwn(table.defaults, name));
    if (extra.length || missing.length) throw new Error("D1 表 " + table.name + " 的字段与已知版本不符。");
    // node:sqlite's TEXT reader can truncate an embedded NUL. Read the complete UTF-8 bytes.
    const selected = table.columns.filter((name) => available.has(name)).map((name) =>
      numericColumns.has(name) ? quoted(name) : "CAST(" + quoted(name) + " AS BLOB) AS " + quoted(name));
    if (table.sequence) selected.unshift("rowid AS seq");
    const query = db.prepare("SELECT " + selected.join(", ") + " FROM " + quoted(table.name) + " ORDER BY rowid");
    query.setReadBigInts(true);
    const expected = db.prepare("SELECT COUNT(*) AS n FROM " + quoted(table.name)).get().n;
    plans.push({ ...table, query, expected });
  }
  const relations = [
    ["jobs", "messages", "j.message_id", "j.project_id"],
    ["publications", "versions", "j.version_id", "j.project_id"],
    ["model_usage", "jobs", "j.job_id", "j.project_id"],
  ];
  for (const [child, parent, reference, project] of relations) {
    if (names.has(child) && db.prepare(
      "SELECT 1 FROM " + child + " j JOIN " + parent + " p ON p.id = " + reference + " WHERE p.project_id <> " + project + " LIMIT 1",
    ).get()) throw new Error("D1 表 " + child + " 包含跨项目的引用。");
  }
  return plans;
}

function sourceRow(table, row) {
  const result = { ...table.defaults, ...row };
  for (const [key, value] of Object.entries(result)) {
    if (!(value instanceof Uint8Array)) continue;
    try {
      result[key] = decodeText.decode(value);
    } catch {
      throw new Error("D1 表 " + table.name + " 的字段 " + key + " 含有无效的 UTF-8 文本。");
    }
  }
  if (table.selection && result.provider === "deepseek" && result.model === "deepseek-chat") result.model = "deepseek-flash";
  return result;
}

const param = (value) => typeof value === "bigint" ? value.toString() : value;
const identity = (keys, row) => JSON.stringify(keys.map((key) => param(row[key])));

async function copyBatch(connection, table, columns, batch, ordinal) {
  const keys = table.keys;
  const keySql = keys.length === 1 ? quoted(keys[0]) : "(" + keys.map(quoted).join(",") + ")";
  const marker = keys.length === 1 ? "?" : "(" + keys.map(() => "?").join(",") + ")";
  const fields = columns.map(quoted).join(",");
  const scoped = ["messages", "jobs", "versions", "model_usage"].includes(table.name);
  const scope = scoped ? ",COALESCE(thread_id,project_id) AS threadId" : "";
  const lookup = "SELECT " + fields + scope + " FROM " + quoted(table.name) + " WHERE " + keySql + " IN (" +
    batch.map(() => marker).join(",") + ") FOR UPDATE";
  const ids = batch.flatMap((row) => keys.map((key) => param(row[key])));
  const read = async () => {
    const [records] = await connection.execute(lookup, ids);
    return new Map(records.map((row) => [identity(keys, row), row]));
  };
  const confirm = (row, found, offset) => {
    if (scoped && found.threadId !== row.project_id)
      throw new Error("D1 源记录与其他对话冲突：" + table.name + " 第 " + (ordinal + offset + 1) + " 条。");
    const mismatch = columns.find((name) => typeof row[name] === "bigint"
      ? String(found[name]) !== row[name].toString()
      : found[name] !== row[name]);
    if (mismatch) throw new Error("数据冲突或校验失败：" + table.name + " 第 " + (ordinal + offset + 1) + " 条，字段 " + mismatch + "。");
  };
  const existing = await read();
  const missing = batch.filter((row, index) => {
    const found = existing.get(identity(keys, row));
    if (found) confirm(row, found, index);
    return !found;
  });
  if (!missing.length) return 0;
  const placeholders = "(" + columns.map(() => "?").join(",") + ")";
  try {
    await connection.execute("INSERT INTO " + quoted(table.name) + " (" + fields + ") VALUES " +
      missing.map(() => placeholders).join(","), missing.flatMap((row) => columns.map((name) => param(row[name]))));
  } catch (error) {
    if (error.code !== "ER_DUP_ENTRY") throw error;
    throw new Error("数据冲突：" + table.name + " 已有记录占用了源数据的唯一标识或顺序号。");
  }
  const written = await read();
  batch.forEach((row, index) => {
    const found = written.get(identity(keys, row));
    if (!found) throw new Error("未能回读导入的数据表 " + table.name + "。");
    confirm(row, found, index);
  });
  return missing.length;
}

async function migrateData(connection, plans) {
  const [installed] = await connection.query(
    "SELECT TABLE_NAME AS name, ENGINE AS engine, TABLE_COLLATION AS collationName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
  );
  if ([...tables.map(t => t.name), "project_threads"].some((name) => !installed.some(
    (row) => row.name === name && row.engine === "InnoDB" && row.collationName === "utf8mb4_bin"))) {
    throw new Error("目标 MySQL 表尚未准备好。请先执行 npm run db:migrate。");
  }
  const [[{ packet }]] = await connection.query("SELECT @@max_allowed_packet AS packet");
  const batchBytes = Math.min(4 * 1024 * 1024, Number(packet) * 0.7);
  await connection.query("SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'STRICT_ALL_TABLES', 'NO_AUTO_VALUE_ON_ZERO')");
  await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await connection.beginTransaction();
  const summary = [];
  try {
    for (const table of plans) {
      const columns = table.sequence ? ["seq", ...table.columns] : table.columns;
      const count = async () => {
        const [[row]] = await connection.query("SELECT COUNT(*) AS n FROM " + quoted(table.name));
        return BigInt(row.n);
      };
      const before = await count();
      let batch = [], bytes = 0, verified = 0, inserted = 0;
      const flush = async () => {
        if (!batch.length) return;
        inserted += await copyBatch(connection, table, columns, batch, verified);
        verified += batch.length;
        batch = [];
        bytes = 0;
      };
      for (const raw of table.query.iterate()) {
        const row = sourceRow(table, raw);
        const size = Object.values(row).reduce((sum, value) => sum + (typeof value === "string" ? Buffer.byteLength(value) + 8 : 16), 0);
        if (batch.length === 128 || bytes + size > batchBytes) await flush();
        batch.push(row);
        bytes += size;
      }
      await flush();
      if (table.expected !== verified || await count() !== before + BigInt(inserted)) throw new Error("记录数校验失败：" + table.name);
      summary.push({ table: table.name, source: verified, inserted, matched: verified - inserted });
    }
    await backfillLegacyThreads(connection, { inTransaction: true });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }
  console.table(summary);
  console.log("所有源记录已逐字段核对，导入已提交。");
}

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] === "--help") {
  console.log("用法：npm run db:import-d1 -- <D1 文件.sqlite>（目标由 DATABASE_URL 指定）");
  if (args[0] !== "--help") process.exitCode = 1;
} else {
  await withSnapshot(args[0], async (db) => {
    const plans = inspectSource(db);
    await withMaintenanceConnection((connection) => migrateData(connection, plans));
  }).catch(reportFailure);
}
