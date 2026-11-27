const draftKey = "lc-home-draft";
const requestKey = "lc-home-request";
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

export function requestIdFor(prompt: string) {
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
  saveDraft("");
}
