import { validateSourcePath } from "./web-bundle.mjs";

// Only deliberate public plan labels and structured file actions cross the runner boundary.
// Conversation text, command output and tool arguments are never used as fallbacks.
export const MAX_PLAN_STEPS = 12;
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

export function sanitizeActivity(value) {
  if (!value || !Number.isInteger(value.revision) || value.revision < 1 || value.revision > 0xffffffff ||
      !Array.isArray(value.plan) || !Array.isArray(value.events)) return null;
  const plan = [];
  for (const step of value.plan.slice(0, MAX_PLAN_STEPS)) {
    const text = publicText(step?.text);
    if (text && ["pending", "active", "done"].includes(step.status)) plan.push({ text, status: step.status });
  }
  const events = new Map();
  for (const event of value.events.slice(-MAX_FILE_EVENTS)) {
    if (!Number.isSafeInteger(event?.id) || event.id < 0 || !["read", "write", "edit"].includes(event.kind) ||
        !["running", "done", "failed"].includes(event.status) || !publicFile(event.path)) continue;
    events.set(event.id, { id: event.id, kind: event.kind, path: event.path, status: event.status });
  }
  const checks = new Map();
  for (const check of (Array.isArray(value.checks) ? value.checks.slice(-MAX_APP_CHECKS) : [])) {
    if (!Number.isSafeInteger(check?.id) || check.id < 0 || !["source", "api"].includes(check.kind) ||
        !["done", "failed"].includes(check.status) || !["ok","structure","syntax","cases","unavailable"].includes(check.code) ||
        (check.status === "done") !== (check.code === "ok")) continue;
    const output = { id:check.id, kind:check.kind, status:check.status, code:check.code };
    if (typeof check.current === "boolean") output.current = check.current;
    if (publicFile(check.path)) output.path = check.path;
    if (Number.isSafeInteger(check.line) && check.line > 0 && check.line <= 1_000_000) output.line = check.line;
    if (Number.isInteger(check.total) && check.total >= 1 && check.total <= 4 && Number.isInteger(check.passed) &&
        check.passed >= 0 && check.passed <= check.total) Object.assign(output, { passed:check.passed, total:check.total });
    checks.set(check.id, output);
  }
  return { revision: value.revision, plan, events: [...events.values()].sort((a, b) => a.id - b.id),
    ...(checks.size && {checks: [...checks.values()].sort((a, b) => a.id - b.id)}) };
}
