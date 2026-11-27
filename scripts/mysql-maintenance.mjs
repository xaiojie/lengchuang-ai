import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { mysqlOptions } from "../db/connection.mjs";

export async function withMaintenanceConnection(work) {
  for (const name of [".env.local", ".env"]) {
    const path = fileURLToPath(new URL("../" + name, import.meta.url));
    if (existsSync(path)) process.loadEnvFile(path);
  }
  const connection = await mysql.createConnection({ ...mysqlOptions(), bigNumberStrings: true });
  try {
    const [[{ name }]] = await connection.query("SELECT DATABASE() AS name");
    if (!name) throw new Error("请在 DATABASE_URL 中指定数据库名。");
    const lock = "lengchuang:" + createHash("sha256").update(name).digest("hex").slice(0, 40);
    const [[{ acquired }]] = await connection.execute("SELECT GET_LOCK(?, 30) AS acquired", [lock]);
    if (Number(acquired) !== 1) throw new Error("另一项数据库迁移正在运行。请稍后重试。");
    try {
      return await work(connection);
    } finally {
      await connection.execute("SELECT RELEASE_LOCK(?)", [lock]);
    }
  } finally {
    await connection.end();
  }
}

// Driver messages can include connection or record values. Report codes for these failures.
export function reportFailure(error) {
  const message = error?.sqlState || error?.fatal ? "MySQL " + (error.code ?? "ERROR") : error.message;
  console.error(message);
  process.exitCode = 1;
}
