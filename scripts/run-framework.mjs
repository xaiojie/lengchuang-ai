import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { readExecutionProfile } from "./execution-profile.mjs";

const [command, ...args] = process.argv.slice(2);
if (!["dev", "build"].includes(command)) throw new Error("Expected dev or build.");
const managedLinux = readExecutionProfile() === "managed-linux";

if (managedLinux && command === "build") {
  const result = spawnSync("bash", [
    fileURLToPath(new URL("./build-verified.sh", import.meta.url)), ...args,
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

// A local checkout can provision one official Web runtime per active project.
if (!managedLinux && command === "dev" && existsSync(".dev.vars")) {
  const config = parseEnv(readFileSync(".dev.vars", "utf8"));
  if (config.DSH_LOCAL_BROKER && config.DSH_PROJECT_SECRET) {
    const portFlag = args.lastIndexOf("--port");
    const webPort = portFlag < 0 ? "5173" : args[portFlag + 1];
    const broker = spawn(process.execPath, [fileURLToPath(new URL("../services/harness/local-broker.mjs", import.meta.url))], {
      env: { ...process.env, DSH_PROJECT_SECRET: config.DSH_PROJECT_SECRET, LC_BROKER_PORT: new URL(config.DSH_LOCAL_BROKER).port,
        LC_PLATFORM_ORIGIN: "http://127.0.0.1:" + webPort },
      stdio: ["ignore", "inherit", "inherit"],
    });
    process.once("exit", () => broker.kill("SIGTERM"));
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { broker.kill("SIGTERM"); });
  }
}

// Import in this process so the preview owner retains its PID and signals.
const cli = new URL(managedLinux
  ? "../node_modules/vite/bin/vite.js"
  : "../node_modules/vinext/dist/cli.js", import.meta.url);
process.argv = [process.execPath, fileURLToPath(cli), command,
  ...(!managedLinux && command === "dev" ? ["--port", "5173"] : []), ...args];
await import(cli.href);
