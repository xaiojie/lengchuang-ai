"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { bindAppBackend } from "../../public/lc-app-frame-v1.js";
import { appFrameSandbox, previewDocument, readAppStorage } from "./preview";

function connect(frame: HTMLIFrameElement, backend?: string, channel?: string, storageKey?: string) {
  const disconnect = backend && channel ? bindAppBackend(frame, backend, channel) : undefined;
  function store(event: MessageEvent) {
    if (!storageKey || event.source !== frame.contentWindow || event.origin !== "null" ||
        event.data?.type !== "lc-app-storage" || !event.data.value || typeof event.data.value !== "object") return;
    try {
      const serialized = JSON.stringify(event.data.value);
      if (serialized.length <= 1_000_000) localStorage.setItem(storageKey, serialized);
    } catch {}
  }
  if (storageKey) window.addEventListener("message", store);
  return () => { disconnect?.(); window.removeEventListener("message", store); };
}

export function AppFrame({html, backend, storageKey, title = "网页运行预览", className = "ws-frame"}: {
  html: string; backend?: string; storageKey?: string; title?: string; className?: string;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => {
    const channel = backend ? crypto.randomUUID() : undefined;
    return {channel, source:previewDocument(html, storageKey ? readAppStorage(storageKey) : {}, channel)};
  }, [html, backend, storageKey]);
  useLayoutEffect(() => { if (ref.current) return connect(ref.current, backend, doc.channel, storageKey); }, [backend, doc, storageKey]);
  // Use a new WindowProxy for each snapshot so late messages cannot reach the next document.
  return <iframe key={doc.source} ref={ref} srcDoc={doc.source} title={title} className={className}
    sandbox={appFrameSandbox(Boolean(storageKey))} />;
}

export type TrialFailure = "forms-blocked";

export function TrialFrame({html, backend, onResult}: {
  html: string; backend?: string; onResult: (passed: boolean, reason?: TrialFailure) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null), callback = useRef(onResult);
  useEffect(() => { callback.current = onResult; }, [onResult]);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    const nonce = crypto.randomUUID();
    let finished = false;
    function finish(passed: boolean, reason?: TrialFailure) { if (!finished) { finished = true; callback.current(passed, reason); } }
    function receive(event: MessageEvent) {
      if (event.source === frame?.contentWindow && event.origin === "null" && event.data?.trial === nonce)
        finish(event.data.passed === true, event.data.reason === "forms-blocked" ? event.data.reason : undefined);
    }
    window.addEventListener("message", receive);
    const timer = window.setTimeout(() => finish(false), backend ? 49000 : 8500);
    // Probe before any app code registers listeners. Only this empty form receives a submit event.
    const monitor = `<script>(()=>{let broken=false,pending=0,calls=0;const bad=()=>{broken=true};
      const report=(passed,reason)=>parent.postMessage({trial:${JSON.stringify(nonce)},passed,reason},"*");
      const form=document.createElement("form");let submitted=false;
      form.hidden=true;form.onsubmit=event=>{event.preventDefault();submitted=true};
      document.head.append(form);
      try{form.requestSubmit()}catch{}finally{form.remove()}
      if(!submitted){report(false,"forms-blocked");return}
      for(const type of ["error","unhandledrejection","lc-backend-unavailable"])window.addEventListener(type,bad);
      ${backend ? `const original=window.fetch;window.fetch=async(...args)=>{calls++;pending++;try{const r=await original(...args);if(r.status>=500)bad();return r}catch(e){bad();throw e}finally{pending--}};` : ""}
      window.addEventListener("load",()=>{
        let tries=0;const probe=async()=>{
          if(!broken&&pending){setTimeout(probe,150);return}
          ${backend ? 'if(!broken&&!calls){try{await fetch("/api/health")}catch{bad()}}' : ""}
          const visible=[...document.body.querySelectorAll("*")].some(el=>el.getBoundingClientRect().height>0&&getComputedStyle(el).visibility!=="hidden")||Boolean(document.body.innerText.trim());
          if(!broken&&(pending||(!visible&&++tries<20))){setTimeout(probe,150);return}
          report(visible&&!broken)};setTimeout(probe,120)
      })})();</script>`;
    const channel = backend ? crypto.randomUUID() : undefined;
    const disconnect = connect(frame, backend, channel);
    frame.srcdoc = previewDocument(monitor + html, {}, channel);
    return () => { disconnect(); window.clearTimeout(timer); window.removeEventListener("message", receive); };
  }, [html, backend]);
  return <iframe ref={ref} title="正在试跑网页" className="ws-test-frame" sandbox={appFrameSandbox()} aria-hidden="true" tabIndex={-1} />;
}
