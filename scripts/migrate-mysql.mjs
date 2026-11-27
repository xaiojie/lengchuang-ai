import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { reportFailure, withMaintenanceConnection } from "./mysql-maintenance.mjs";
import { backfillLegacyThreads, backfillRecordedParents } from "../db/legacy-threads.mjs";

const folder = new URL("../db/mysql/", import.meta.url);
const ledger = "_lc_schema_migrations";

// MySQL atomically commits each ALTER, independently of the following ledger update.
// A restart at that boundary recognizes the complete column/index set of the one atomic ALTER.
async function alreadyAltered(connection, statement) {
  const table = /^ALTER TABLE `(\w+)`/i.exec(statement)?.[1];
  if (!table) return false;
  const columns = [...statement.matchAll(/ADD COLUMN `(\w+)`/gi)].map((match) => match[1]);
  const added = [...statement.matchAll(/ADD (?:UNIQUE )?INDEX `(\w+)`/gi)].map((match) => match[1]);
  const removed = [...statement.matchAll(/DROP INDEX `(\w+)`/gi)].map((match) => match[1]);
  if (!columns.length && !added.length && !removed.length) return false;
  const [fields] = await connection.execute(
    "SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table],
  );
  const [indexes] = await connection.execute(
    "SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table],
  );
  return columns.every((name) => fields.some((field) => field.name === name)) &&
    added.every((name) => indexes.some((index) => index.name === name)) &&
    removed.every((name) => !indexes.some((index) => index.name === name));
}

async function migrate(connection) {
  // Bound the metadata-lock wait if an unrelated long transaction delays an online ALTER.
  await connection.query("SET SESSION lock_wait_timeout=5");
  const files = (await readdir(folder)).filter((name) => /^\d{4}_[\w-]+\.sql$/.test(name)).sort();
  if (!files.length) throw new Error("找不到 MySQL 表结构迁移文件。");
  const [tables] = await connection.query(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
  );
  const existing = new Set(tables.map((table) => table.name));
  for (const name of files) {
    const sql = await readFile(new URL(name, folder), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const statements = sql.split("--> statement-breakpoint").map((value) => value.trim()).filter(Boolean);
    const [history] = existing.has(ledger) ? await connection.execute(
      "SELECT checksum, steps FROM _lc_schema_migrations WHERE name = ?", [name],
    ) : [[]];
    if (history.length && history[0].checksum !== checksum) {
      throw new Error("已执行的迁移文件发生变化：" + name);
    }
    if (!history.length) {
      const collisions = statements.flatMap((statement) => {
        const table = /^CREATE TABLE (?:IF NOT EXISTS )?`(\w+)`/i.exec(statement)?.[1];
        return table && existing.has(table) ? [table] : [];
      });
      if (collisions.length) {
        throw new Error("目标库存在未经此迁移创建的同名表：" + collisions.join(", ") + "。请使用独立数据库。");
      }
      await connection.query(`
        CREATE TABLE IF NOT EXISTS _lc_schema_migrations (
          name VARCHAR(128) PRIMARY KEY, checksum CHAR(64) NOT NULL, steps INT UNSIGNED NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
      existing.add(ledger);
      await connection.execute("INSERT INTO _lc_schema_migrations (name, checksum, steps) VALUES (?, ?, 0)", [name, checksum]);
    }
    const start = history[0]?.steps ?? 0;
    for (let index = start; index < statements.length; index++) {
      if (!(index === start && history.length && await alreadyAltered(connection, statements[index]))) {
        await connection.query(statements[index]);
      }
      await connection.execute("UPDATE _lc_schema_migrations SET steps = ? WHERE name = ?", [index + 1, name]);
    }
    console.log(name + (start === statements.length ? " 已应用。" : " 迁移完成。"));
  }
  await backfillLegacyThreads(connection);
  await backfillRecordedParents(connection);
}

await withMaintenanceConnection(migrate).catch(reportFailure);
