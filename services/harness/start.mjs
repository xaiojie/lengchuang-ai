import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, networkInterfaces } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { configuration } from "./project.mjs";
import { claimVolume } from "./access.mjs";
import { projectProfile } from "./profile.mjs";

const config = configuration(process.env);
const mode = 0o700;
for (const directory of [config.workspace, config.data]) mkdirSync(directory, { recursive: true, mode });
const workspace = realpathSync(config.workspace);
const data = realpathSync(config.data);
const personal = join(homedir(), ".dsh");
const nested = (parent, child) => {
  const rest = relative(parent, child);
  return rest === "" || (!rest.startsWith(`..${sep}`) && rest !== ".." && !isAbsolute(rest));
};
if (nested(workspace, data) || nested(data, workspace) ||
    [workspace, data].some((dir) => nested(personal, dir) || nested(dir, personal))) {
  throw Error("Use two separate, dedicated project directories for the workspace and Harness state");
}
for (const directory of [workspace, data]) claimVolume(directory, config.projectId);
const patch = join(data, "lingchuang-profile.patch.yml");
const plugin = new URL("./project.mjs", import.meta.url).href;

const requestedHost = process.env.LC_BIND_HOST || "127.0.0.1";
const bindHost = requestedHost === "container"
  ? Object.values(networkInterfaces()).flat().find((item) => item?.family === "IPv4" && !item.internal)?.address
  : requestedHost;
if (!bindHost) throw Error("No concrete container IPv4 address is available");
const require = createRequire(import.meta.url);
const dsh = resolve(dirname(require.resolve("@deepseek-ai/dsh/package.json")), "lib/bin.js");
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
  modelEnv.DEEPSEEK_BASE_URL = gateway;
  modelEnv.DEEPSEEK_API_KEY = modelEnv.LC_INFERENCE_TOKEN;
}
writeFileSync(patch, JSON.stringify(projectProfile(plugin, gateway)), { mode: 0o600 });
export const child = spawn(process.execPath, [
  dsh, "--profile", "web", "--patch", patch, "--no-open",
  "--host", bindHost, "--port", process.env.LC_PORT || "3080",
  "--public-url", config.origin.origin + config.editorPath, "--trusted-host", config.origin.host,
], {
  cwd: workspace, stdio: "inherit",
  env: { ...process.env, ...modelEnv, DSH_HOME: data, LC_WORKSPACE: workspace, DSH_PERMISSION_MODE: "workspace-write" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGTERM" ? 0 : 1); });
