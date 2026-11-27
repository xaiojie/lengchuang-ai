import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { mysqlOptions } from "../db/connection.mjs";

// Snapshot contains only column names, counts and digests. Keep it on the server.
const previous = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) : null;
const local = await mysql.createConnection({...mysqlOptions(),bigNumberStrings:true});
const snapshot = {};
try {
  await local.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await local.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
  const [available] = await local.query("SHOW TABLES");
  const originals = available.map(row => Object.values(row)[0]).filter(name => name !== "_lc_schema_migrations");
  const tables = previous ? Object.keys(previous) : originals;
  assert.ok(tables.length && tables.every(table => originals.includes(table)), "Missing original application tables");
  for (const table of tables) {
    const [columns] = await local.query("SHOW COLUMNS FROM ??",[table]);
    const fields = previous?.[table]?.fields ?? columns.map(c=>c.Field);
    assert.ok(fields.every(field=>columns.some(c=>c.Field===field)), "Missing original column in "+table);
    const order = columns.filter(c=>c.Key==="PRI").map(c=>c.Field);
    assert.ok(order.length);
    const [rows] = await local.query("SELECT ?? FROM ?? ORDER BY ??",[fields,table,order]);
    const digest = createHash("sha256");
    for (const row of rows) digest.update(JSON.stringify(fields.map(key=>row[key]))).update("\n");
    snapshot[table]={fields,count:rows.length,sha256:digest.digest("hex")};
    if(previous) assert.deepEqual(snapshot[table],previous[table],"Existing data changed in "+table);
  }
  await local.commit();
} finally {
  await local.end();
}
console.log(previous ? "Verified all original columns and rows in "+Object.keys(snapshot).length+" application tables." : JSON.stringify(snapshot));
