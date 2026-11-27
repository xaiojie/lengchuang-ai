import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { reportFailure, withMaintenanceConnection } from "./mysql-maintenance.mjs";

const folder = new URL("../db/mysql/", import.meta.url);
const ledger = "_lc_schema_migrations";

async function migrate(connection) {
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
      // MySQL commits DDL individually. The initial table definitions also support safe crash recovery.
      await connection.query(statements[index]);
      await connection.execute("UPDATE _lc_schema_migrations SET steps = ? WHERE name = ?", [index + 1, name]);
    }
    console.log(name + (start === statements.length ? " 已应用。" : " 迁移完成。"));
  }
}

await withMaintenanceConnection(migrate).catch(reportFailure);
