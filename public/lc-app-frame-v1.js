// This module runs in the trusted outer page. The generated document receives only a MessagePort.
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const bodyLimit = 64 * 1024;

function validPath(path) {
  if (typeof path !== "string" || path.length > 2048 || !path.startsWith("/api/") || /[\s#\\\u0000-\u001f\u007f]/.test(path)) return false;
  try {
    return path.split("?", 1)[0].slice(5).split("/").every(part => {
      const decoded = decodeURIComponent(part);
      return decoded !== "." && decoded !== ".." && !/[\/\\\u0000-\u001f\u007f]/.test(decoded);
    });
  } catch { return false; }
}

async function replyJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw Error();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 320 * 1024) { await reader.cancel(); throw Error(); }
    text += decoder.decode(value, {stream: true});
  }
  return JSON.parse(text + decoder.decode());
}

/** @param {HTMLIFrameElement} frame @param {string} endpoint @param {string} channel */
export function bindAppBackend(frame, endpoint, channel) {
  const lifetime = new AbortController();
  let port;
  function attach(event) {
    if (event.source !== frame.contentWindow || event.origin !== "null" || port ||
        event.data?.type !== "lc-app-connect" || event.data.channel !== channel || event.ports.length !== 1) return;
    port = event.ports[0];
    let inFlight = 0, lastId = 0;
    port.onmessage = async ({data}) => {
      const id = data?.id;
      if (!Number.isSafeInteger(id) || id <= lastId) return;
      lastId = id;
      const send = (status, body, fault = false) => {
        if (!lifetime.signal.aborted) port.postMessage({id, status, body, fault});
      };
      const {method, path, bodyText} = data;
      if (!methods.has(method) || !validPath(path) || typeof bodyText !== "string" || bodyText.length > bodyLimit ||
          new TextEncoder().encode(bodyText).length > bodyLimit || ((method === "GET" || method === "HEAD") && bodyText)) {
        send(400, {error: "作品接口只接受 /api/ 路径和最多 64 KiB 的 JSON。"}, true); return;
      }
      if (inFlight >= 8) { send(429, {error: "同时运行的请求过多，请稍后重试。"}, true); return; }
      let body;
      try { body = bodyText ? JSON.parse(bodyText) : null; }
      catch { send(400, {error: "请求内容需要是 JSON。"}, true); return; }
      inFlight++;
      try {
        // Never take the destination, headers, credentials or redirect target from generated code.
        const response = await fetch(endpoint, {
          method: "POST", headers: {"Content-Type": "application/json"}, credentials: "same-origin",
          redirect: "error", cache: "no-store", signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(45000)]),
          body: JSON.stringify({requestId: crypto.randomUUID(), method, path, body}),
        });
        const result = await replyJson(response);
        if (!response.ok) {
          send(response.status, {error: typeof result?.error === "string" ? result.error : "无法连接作品后端。"}, true);
        } else if (Number.isInteger(result?.status) && result.status >= 200 && result.status <= 599 && Object.hasOwn(result, "body")) {
          send(result.status, result.body);
        } else throw Error();
      } catch { send(502, {error: "作品后端暂时无法响应。"}, true); }
      finally { inFlight--; }
    };
  }
  window.addEventListener("message", attach);
  return () => {
    window.removeEventListener("message", attach);
    lifetime.abort();
    port?.close();
  };
}
