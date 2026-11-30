export const BROWSER_VIEWPORTS = Object.freeze(["desktop", "mobile"]);
export const BROWSER_ACTIONS = Object.freeze(["click", "fill", "select", "expectText", "expectValue", "reload", "layout"]);
export const BROWSER_REASONS = Object.freeze(["missing", "ambiguous", "interaction", "assertion", "overflow", "navigation", "runtime", "timeout"]);
export const MAX_BROWSER_STEPS = 20;
export const MAX_BROWSER_DIAGNOSTIC = 1600;
// A JSON encoder may escape every UTF-16 code unit as six ASCII bytes.
export const MAX_PRIVATE_BROWSER_RECEIPT_BYTES = 6 * MAX_BROWSER_DIAGNOSTIC + 1024;
// Includes a 7 s margin over the private service's 123 s aggregate deadline.
export const BROWSER_GATEWAY_TIMEOUT_MS = 130_000;

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedText(value, maximum) {
  return typeof value === "string" && value.length <= maximum && value.isWellFormed() &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function parseStep(raw) {
  if (!record(raw) || !Object.hasOwn(raw, "action") || !BROWSER_ACTIONS.includes(raw.action)) return null;
  const action = raw.action;
  const target = action !== "reload" && action !== "layout";
  const value = action === "fill" || action === "select" || action === "expectValue";
  if (Object.keys(raw).length !== 1 + Number(target) + Number(value)) return null;
  if (target && (!Object.hasOwn(raw, "target") || !boundedText(raw.target, 120) || !raw.target.trim())) return null;
  if (value && (!Object.hasOwn(raw, "value") || !boundedText(raw.value, 240))) return null;
  return { action, ...(target && { target: raw.target }), ...(value && { value: raw.value }) };
}

export function parseBrowserScenario(raw) {
  if (!record(raw) || !BROWSER_VIEWPORTS.includes(raw.viewport) || !Array.isArray(raw.steps) ||
      raw.steps.length < 1 || raw.steps.length > MAX_BROWSER_STEPS) return null;
  const steps = [];
  for (const input of raw.steps) {
    const step = parseStep(input);
    if (!step) return null;
    steps.push(step);
  }
  if (!steps.some(({ action }) => action === "expectText" || action === "expectValue" || action === "layout")) return null;
  return { viewport: raw.viewport, steps };
}

// Receipts may also come from older stored jobs. Rebuild only the public fields;
// a failure, interrupted transport, or incomplete run can never become a pass.
export function parseBrowserReceipt(raw, viewport, total, options = {}) {
  if (!record(raw) || !BROWSER_VIEWPORTS.includes(viewport) || !Number.isInteger(total) ||
      total < 1 || total > MAX_BROWSER_STEPS || raw.viewport !== viewport || raw.total !== total ||
      !Number.isInteger(raw.passed) || raw.passed < 0 || raw.passed > total) return null;
  const { ok, code, passed } = raw;
  if (ok === true && code === "ok" && passed === total && !Object.hasOwn(raw, "reason"))
    return { ok, code, passed, total, viewport };
  if (ok !== false || (code !== "browser" && code !== "unavailable") || passed === total) return null;
  if (Object.hasOwn(raw, "reason") && !BROWSER_REASONS.includes(raw.reason)) return null;
  const diagnostic = options?.allowDiagnostic === true && code === "browser" && Object.hasOwn(raw, "diagnostic") &&
    boundedText(raw.diagnostic, MAX_BROWSER_DIAGNOSTIC) && raw.diagnostic.trim()
    ? raw.diagnostic.trim() : undefined;
  return { ok, code, passed, total, viewport, ...(Object.hasOwn(raw, "reason") && { reason: raw.reason }),
    ...(diagnostic && { diagnostic }) };
}

export function parseBrowserResult(raw, scenario, options = {}) {
  return parseBrowserReceipt(raw, scenario?.viewport, scenario?.steps?.length, options);
}
