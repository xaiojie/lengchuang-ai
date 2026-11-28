import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { MAX_PLAN_STEPS, sanitizeActivity } from "../../shared/job-activity.mjs";

export const managedEditor = () => process.env.NODE_ENV === "production" || process.env.LC_EDITOR_READONLY === "1";
export const managedOnlyAction = action => ["session/prompt","session/cancel","session/selectModel"].includes(action);
const globalActions = [
  "commands/list", "llm/listProviders", "session/canOpenWorkspacePath", "session/control",
  "session/list", "session/modelCatalog", "workspace/follow",
];
const sessionActions = [
  "commands/list", "session/control", "session/list", "session/prompt", "session/cancel",
  "session/events", "session/follow", "session/page", "session/projections", "session/state",
  "session/observeState", "session/observeProjections", "session/observeEvent", "session/wait",
  "workspace/follow", "skills/list", "toolResults/watch",
  "event:api-session/activity", "event:api-session/added", "event:api-session/error",
  "event:api-session/removed", "event:api-session/status",
];
const fileActions = [
  "workspaceFiles/read", "workspaceFiles/readBytes", "workspaceFiles/stat",
  "workspaceFiles/list", "workspaceFiles/changes", "workspaceFiles/search",
];
const httpActions = new Set([...globalActions, ...sessionActions, ...fileActions, "remoteAccess/follow"]);
const fileTools = new Set(["read", "write", "edit"]);
const todoStatuses = new Map([["pending", "pending"], ["in_progress", "active"], ["completed", "done"]]);

// Validate volumes before DSH reads any profile or credential from them.
export function claimVolume(directory, projectId) {
  const marker = join(directory, ".lingchuang-project");
  if (readdirSync(directory).length === 0) {
    try { writeFileSync(marker, projectId, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const stat = lstatSync(marker, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== Buffer.byteLength(projectId) ||
      readFileSync(marker, "utf8") !== projectId) {
    throw Error("Use an empty volume or this project's own existing volume");
  }
}

// All project writes originate from these text tools. They cannot create links.
// Check existing path components, including dangling symlinks and hard-linked files.
export function allowsPath(root, value, baseDir = root) {
  if (typeof value !== "string" || value.length > 4096 || /[\\\x00-\x1f]/.test(value) || value.startsWith("~")) return false;
  if (value.split("/").some((part) => part === "..")) return false;
  const target = resolve(baseDir, value);
  const suffix = relative(root, target);
  if (suffix === "") return true;
  if (isAbsolute(suffix) || suffix === ".." || suffix.startsWith(`..${sep}`)) return false;
  const parts = suffix.split(sep);
  if (parts.some((part) => part.startsWith("."))) return false;
  let parent = root;
  for (const part of parts) {
    parent = join(parent, part);
    try {
      const entry = lstatSync(parent);
      if (entry.isDirectory()) continue;
      if (parent !== target || !entry.isFile() || entry.nlink !== 1) return false;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return false;
    }
  }
  return true;
}

export function guardTool(root, sessionId, execution) {
  if (execution.agent?.id !== sessionId) return "此工具未在当前网站项目开放。";
  const args = execution.arguments;
  if (execution.name === "check_app") {
    const fields = args?.mode === "browser" ? ["mode", "viewport", "steps"] : ["mode", "cases"];
    if (!args || Object.keys(args).some(key => !fields.includes(key))) return "请只传入所选检查模式支持的参数。";
    return;
  }
  if (execution.name === "todo_write") {
    if (!publicPlan(args?.todos)) return "计划最多十二项，请用简短的一行描述每项工作，移除密钥、主机路径和代码。";
    return;
  }
  if (!fileTools.has(execution.name)) return "此工具未在当前网站项目开放。";
  if (!allowsPath(root, args?.file_path) || args?.sandbox_permissions === "require_escalated") {
    return "只能读写当前网站项目内的普通文件。";
  }
}

export function publicPlan(todos) {
  if (!Array.isArray(todos) || todos.length > MAX_PLAN_STEPS) return null;
  const proposed = todos.map(item => ({ text: item?.content, status: todoStatuses.get(item?.status) }));
  const { plan } = sanitizeActivity({ revision: 1, plan: proposed, events: [] });
  return plan.length === todos.length ? plan : null;
}

export function projectFileForActivity(root, name, rawArguments) {
  if (!root || !fileTools.has(name) || typeof rawArguments !== "string") return null;
  let args;
  try { args = JSON.parse(rawArguments); } catch { return null; }
  if (args?.sandbox_permissions === "require_escalated" || !allowsPath(root, args?.file_path)) return null;
  const target = resolve(root, args.file_path);
  try {
    const entry = lstatSync(target, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) return null;
  } catch { return null; }
  return relative(root, target).split(sep).join("/");
}

function allowFile(root, { action, args }) {
  // Access snapshots need action-level visibility before a specific path is selected.
  if (!args || action === "workspaceFiles/search") return { kind: "allow" };
  const baseFile = args.options?.baseFile;
  if (baseFile !== undefined && !allowsPath(root, baseFile)) return { kind: "deny", reason: "project-path" };
  const baseDir = baseFile === undefined ? root : dirname(resolve(root, baseFile));
  return allowsPath(root, args.path, baseDir) ? { kind: "allow" } : { kind: "deny", reason: "project-path" };
}

function binding(kind, actions, id, condition) {
  return {
    role: { name: `lingchuang-${kind}`, resource: kind, actions },
    resource: id === undefined ? { kind } : { kind, id },
    ...(condition && { condition }),
  };
}

export function accessPolicy(projectId, root, sessionId, workspace) {
  return {
    bindings(principal) {
      if (principal.projectId !== projectId) return [];
      const grantedActions = managedEditor() ? sessionActions.filter(action => !managedOnlyAction(action)) : sessionActions;
      const grants = [binding("global", globalActions), binding("session", grantedActions, sessionId),
        binding("session", fileActions, sessionId, (request) => allowFile(root, request))];
      const current = workspace();
      if (current) grants.push(binding("workspace", ["workspace/follow"], current));
      return grants;
    },
  };
}

export function browserRoute(method, path) {
  if (method === "POST") return path.startsWith("/api/") && httpActions.has(path.slice(5)) && !(managedEditor() && managedOnlyAction(path.slice(5)));
  if (method !== "GET" && method !== "HEAD") return false;
  return path === "/" || path === "/index.html" || path === "/plugins" || path.startsWith("/plugins/")
    || path.startsWith("/assets/") || path === "/manifest.webmanifest" || /^\/favicon(?:-dark)?\.(?:svg|ico)$/.test(path);
}
