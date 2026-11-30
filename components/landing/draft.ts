const draftKey = "lc-home-draft";
const modelKey = "lc-home-model";
let memoryModel = "";
let modelMemoryOnly = false;
const requestKey = "lc-home-request";
export const homeInteractive = "lc:home-interactive";

// The native form and account links work as soon as the server HTML is parsed. Capture edits
// in that interval and restore the controls before React takes over the same session keys.
export const earlyDraftScript = `(() => {
  let storage;
  try { storage = window.sessionStorage; } catch { return; }
  const draftKey = ${JSON.stringify(draftKey)}, modelKey = ${JSON.stringify(modelKey)};
  const events = new AbortController();
  const listen = {capture:true, signal:events.signal};
  function capture(event) {
    const field = event.target;
    const key = field.id === "lc-prompt" ? draftKey : field.name === "modelChoice" && field.form?.id === "create" ? modelKey : "";
    if (!key) return;
    if (key === modelKey) field.form.elements.namedItem("reasoningEffort").value = "";
    try { if (field.value) storage.setItem(key, field.value); else storage.removeItem(key); } catch {}
  }
  function accountLink(event) {
    const link = event.target.closest?.(".mk-actions a");
    if (link && (link.pathname === "/login" || link.pathname === "/register") && document.getElementById("lc-prompt")?.value.trim()) {
      link.search = "?next=%2F";
    }
  }
  document.addEventListener("input", capture, listen);
  document.addEventListener("change", capture, listen);
  document.addEventListener("click", accountLink, listen);
  function restore() {
    const form = document.getElementById("create");
    if (!form?.querySelector("button[type=submit]")) return;
    observer.disconnect();
    const field = form.elements.namedItem("prompt"), select = form.elements.namedItem("modelChoice");
    try {
      if (!field.value) field.value = storage.getItem(draftKey) || "";
      const [provider, model, effort] = (storage.getItem(modelKey) || "").split(":");
      const code = provider + ":" + model;
      if (Array.from(select.options).some(option => option.value === code)) {
        select.value = code;
        form.elements.namedItem("reasoningEffort").value = effort || "";
      }
    } catch {}
  }
  const observer = new MutationObserver(restore);
  observer.observe(document.body, {childList:true, subtree:true});
  restore();
  document.addEventListener(${JSON.stringify(homeInteractive)}, () => { observer.disconnect(); events.abort(); }, {once:true});
})();`;
const listeners = new Set<() => void>();
let memoryDraft = "";
let memoryOnly = false;
let pending: { prompt: string; requestId: string } | null = null;

export function readDraft() {
  if (memoryOnly) return memoryDraft;
  try {
    return window.sessionStorage.getItem(draftKey) ?? "";
  } catch {
    return memoryDraft;
  }
}

export function emptyDraft() {
  return "";
}

export function subscribeToDraft(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("pageshow", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("pageshow", listener);
  };
}

export function saveDraft(value: string) {
  memoryDraft = value;
  try {
    if (value) window.sessionStorage.setItem(draftKey, value);
    else window.sessionStorage.removeItem(draftKey);
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
  listeners.forEach((listener) => listener());
}

export function readDraftModel() {
  if (modelMemoryOnly) return memoryModel;
  try { return window.sessionStorage.getItem(modelKey) ?? ""; }
  catch { return memoryModel; }
}

export function saveDraftModel(value: string) {
  memoryModel = value;
  try {
    if (value) window.sessionStorage.setItem(modelKey, value);
    else window.sessionStorage.removeItem(modelKey);
    modelMemoryOnly = false;
  } catch { modelMemoryOnly = true; }
  listeners.forEach(listener => listener());
}

export function requestIdFor(text: string, selection: {provider: string; model: string; reasoningEffort?: string}) {
  const prompt = JSON.stringify([text, selection.provider, selection.model, selection.reasoningEffort]);
  if (!pending) {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(requestKey) ?? "null");
      if (saved && typeof saved.prompt === "string" && typeof saved.requestId === "string"
        && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(saved.requestId)) {
        pending = { prompt: saved.prompt, requestId: saved.requestId };
      }
    } catch {
      // A malformed or unavailable saved request can be replaced.
    }
  }
  if (pending?.prompt === prompt) return pending.requestId;
  pending = { prompt, requestId: window.crypto.randomUUID() };
  try {
    window.sessionStorage.setItem(requestKey, JSON.stringify(pending));
  } catch {
    // Keep the same request ID in memory for retries on this page.
  }
  return pending.requestId;
}

export function clearSubmittedDraft() {
  pending = null;
  try {
    window.sessionStorage.removeItem(requestKey);
  } catch {
    // The in-memory request has already been cleared.
  }
  saveDraftModel("");
  saveDraft("");
}
