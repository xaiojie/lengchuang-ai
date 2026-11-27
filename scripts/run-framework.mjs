import "./runtime-env.mjs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
if (!["dev","start","build"].includes(command)) throw Error("请选择 dev、build 或 start");
if (command !== "build" && !process.env.DATABASE_URL) throw Error("请配置远程 MySQL 的 DATABASE_URL。");
const cli = createRequire(import.meta.url).resolve("next/dist/bin/next");
const defaults = command === "build" ? ["--webpack"] : [];
if (command === "dev") defaults.push("--webpack");
if (command !== "build" && !args.some(arg => ["-p","--port"].includes(arg))) defaults.push("--port", process.env.PORT || "5173");
if (command !== "build" && !args.some(arg => ["-H","--hostname"].includes(arg))) defaults.push("--hostname", "127.0.0.1");
const child = spawn(process.execPath,[cli,command,...defaults,...args],{stdio:"inherit",env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}});
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,()=>child.kill(signal));
child.once("error", error => { console.error(error.message);process.exitCode=1; });
child.once("exit", (code,signal) => { process.exitCode = code ?? (signal ? 0 : 1); });
