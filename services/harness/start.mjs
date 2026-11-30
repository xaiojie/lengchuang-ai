import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { configuration, prepareProjectVolumes } from "./project.mjs";
import { projectProfile } from "./profile.mjs";

const config = prepareProjectVolumes(configuration(process.env));
const { workspace, data } = config;
const engine = process.env.LC_AGENT_ENGINE ?? "lc-agent";
if (!["dsh", "lc-agent"].includes(engine)) throw Error("Invalid LC_AGENT_ENGINE");

const requestedHost = process.env.LC_BIND_HOST || "127.0.0.1";
const bindHost = requestedHost === "container"
  ? Object.values(networkInterfaces()).flat().find((item) => item?.family === "IPv4" && !item.internal)?.address
  : requestedHost;
if (!bindHost) throw Error("No concrete container IPv4 address is available");
const modelEnv = {};
let gateway;
if (process.env.LC_PLATFORM_ORIGIN) {
  const platform = new URL(process.env.LC_PLATFORM_ORIGIN);
  if (platform.origin !== process.env.LC_PLATFORM_ORIGIN ||
      (platform.protocol !== "https:" && !(platform.protocol === "http:" && platform.hostname === "127.0.0.1"))) {
    throw Error("LC_PLATFORM_ORIGIN must be an HTTPS origin or a local loopback origin");
  }
  gateway = platform.origin + "/api/inference/" + config.projectId;
  modelEnv.LC_INFERENCE_TOKEN = createHmac("sha256", config.token).update("lingchuang-inference/v1").digest("hex");
  if (engine === "dsh") {
    modelEnv.DEEPSEEK_BASE_URL = gateway;
    modelEnv.DEEPSEEK_API_KEY = modelEnv.LC_INFERENCE_TOKEN;
  }
}
let args;
if (engine === "dsh") {
  const require = createRequire(import.meta.url);
  const dsh = resolve(dirname(require.resolve("@deepseek-ai/dsh/package.json")), "lib/bin.js");
  const patch = join(data, "lingchuang-profile.patch.yml");
  writeFileSync(patch, JSON.stringify(projectProfile(new URL("./project.mjs", import.meta.url).href, gateway)), { mode: 0o600 });
  args = [dsh, "--profile", "web", "--patch", patch, "--no-open",
    "--host", bindHost, "--port", process.env.LC_PORT || "3080",
    "--public-url", config.origin.origin + config.editorPath, "--trusted-host", config.origin.host];
} else args = [fileURLToPath(new URL("./lc-agent.mjs", import.meta.url))];
export const child = spawn(process.execPath, args, {
  cwd: workspace, stdio: "inherit",
  env: { ...process.env, ...modelEnv, DSH_HOME: data, LC_WORKSPACE: workspace, LC_BIND_HOST: bindHost, DSH_PERMISSION_MODE: "workspace-write" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGTERM" ? 0 : 1); });
