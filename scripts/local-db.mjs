import "./sites-env.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";

const directory = path.resolve(".sites-runtime");
await mkdir(directory, { recursive: true });
const config = path.join(directory, "local-migrations.json");
await writeFile(config, JSON.stringify({
  name: "lengchuang-ai",
  compatibility_date: "2026-05-15",
  d1_databases: [{
    binding: "DB",
    database_name: "lengchuang-projects",
    database_id: "00000000-0000-4000-8000-000000000000",
    migrations_dir: "../drizzle",
  }],
}));
const result = spawnSync(process.execPath, [
  "./node_modules/wrangler/bin/wrangler.js", "d1", "migrations", "apply", "DB",
  "--local", "--config", config, "--persist-to", path.resolve(".wrangler/state"),
], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
