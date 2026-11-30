import { validateSourcePath } from "./web-bundle.mjs";
import { BROWSER_VIEWPORTS, parseBrowserReceipt } from "./browser-check.mjs";

// Only deliberate public plan labels and structured file actions cross the runner boundary.
// Conversation text, command output and tool arguments are never used as fallbacks.
export const MAX_PLAN_STEPS = 12;
// A full author-written plan can still record the final build or outstanding
// verification without losing a requested step. Tool input retains its own cap.
export const FINAL_PLAN_STEPS = Object.freeze({
  build:Object.freeze({text:"构建源码并生成预览",status:"done"}),
  verify:Object.freeze({text:"核对尚未通过的检查",status:"pending"}),
});
export const MAX_FILE_EVENTS = 32;
export const MAX_APP_CHECKS = 12;
const privateValue = /(?:\bBearer\s+|\b(?:sk|ghp|gho|github_pat|glpat|xox[baprs])[-_][\w-]{8,}|\bAKIA[A-Z0-9]{16}|-----BEGIN |\b(?:password|api[_-]?key|access[_-]?token|secret)\s*[:=]|\b[A-Za-z\d_-]{32,}\b|:\/\/)/i;
const privatePath = /(?:\.{2}[/\\]|[A-Z]:\\|~\/|\/(?:Users|Volumes|Library|Applications|home|root|tmp|private|etc|var|srv|opt|mnt|proc|sys|run|workspace|state)(?:\/|\b)|(?:^|[\s("'=:，：])\/\S)/i;
const rawCommand = /^(?:\s*\$\s|\s*Traceback\b)|`{3}|\b(?:npm|pnpm|yarn)\s+run\s+|\bconsole\.\w+\s*\(/i;
const invisible = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function publicText(value) {
  if (typeof value !== "string" || value.length > 120 || invisible.test(value) ||
      privateValue.test(value) || privatePath.test(value) || rawCommand.test(value) || /[<>]/.test(value)) return null;
  return value.trim() || null;
}

function publicFile(value) {
  if (typeof value !== "string" || privateValue.test(value)) return false;
  try { validateSourcePath(value); return true; } catch { return false; }
}

function publicCheck(check) {
  if (!Number.isSafeInteger(check?.id) || check.id < 0 || !["done", "failed"].includes(check.status)) return null;
  const { id, kind, status, code, viewport, passed, total } = check;
  const output = { id, kind, status, code };
  if (typeof check.current === "boolean") output.current = check.current;
  if (kind === "browser") {
    if (!BROWSER_VIEWPORTS.includes(viewport)) return null;
    output.viewport = viewport;
    // A locally rejected plan or unavailable gateway has no measured step count.
    if (status === "failed" && code === "unavailable" && passed === undefined && total === undefined && check.reason === undefined)
      return output;
    const receipt = parseBrowserReceipt({ ...check, ok: status === "done" }, viewport, total);
    if (!receipt) return null;
    output.passed = receipt.passed;
    output.total = receipt.total;
    if (receipt.reason) output.reason = receipt.reason;
    return output;
  }
  if (!["source", "api"].includes(kind) || !["ok", "structure", "syntax", "cases", "unavailable"].includes(code) ||
      (status === "done") !== (code === "ok")) return null;
  if (publicFile(check.path)) output.path = check.path;
  if (Number.isSafeInteger(check.line) && check.line > 0 && check.line <= 1_000_000) output.line = check.line;
  if (Number.isInteger(total) && total >= 1 && total <= 4 && Number.isInteger(passed) && passed >= 0 && passed <= total)
    Object.assign(output, { passed, total });
  return output;
}

export function sanitizeActivity(value) {
  if (!value || !Number.isInteger(value.revision) || value.revision < 1 || value.revision > 0xffffffff ||
      !Array.isArray(value.plan) || !Array.isArray(value.events)) return null;
  const plan = [];
  for (const step of value.plan.slice(0, MAX_PLAN_STEPS)) {
    const text = publicText(step?.text);
    if (text && ["pending", "active", "done"].includes(step.status)) plan.push({ text, status: step.status });
  }
  if (value.plan.length === MAX_PLAN_STEPS + 1) {
    const last = value.plan[MAX_PLAN_STEPS];
    const final = Object.values(FINAL_PLAN_STEPS).find(step => step.text === last?.text && step.status === last.status);
    if (final) plan.push({...final});
  }
  const events = new Map();
  for (const event of value.events.slice(-MAX_FILE_EVENTS)) {
    if (!Number.isSafeInteger(event?.id) || event.id < 0 || !["read", "write", "edit"].includes(event.kind) ||
        !["running", "done", "failed"].includes(event.status) || !publicFile(event.path)) continue;
    events.set(event.id, { id: event.id, kind: event.kind, path: event.path, status: event.status });
  }
  const checks = new Map();
  for (const check of (Array.isArray(value.checks) ? value.checks.slice(-MAX_APP_CHECKS) : [])) {
    const output = publicCheck(check);
    if (output) checks.set(output.id, output);
  }
  return { revision: value.revision, plan, events: [...events.values()].sort((a, b) => a.id - b.id),
    ...(checks.size && {checks: [...checks.values()].sort((a, b) => a.id - b.id)}) };
}
