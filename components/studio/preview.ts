// The embedded website only receives a private copy of storage for this project.
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
].join("; ");
const frameHead =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">';
const bridgeStart = `<script>(()=>{const items=new Map(Object.entries(`;
const bridgeEnd = `));const sync=()=>parent.postMessage({type:"lc-app-storage",value:Object.fromEntries(items)},"*");
const api={get length(){return items.size},getItem:k=>items.get(String(k))??null,key:i=>Array.from(items.keys())[i]??null,
setItem:(k,v)=>{items.set(String(k),String(v));sync()},removeItem:k=>{items.delete(String(k));sync()},clear:()=>{items.clear();sync()}};
Object.defineProperty(window,"localStorage",{value:api});})();</script>`;

export function readAppStorage(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
export function previewDocument(html: string, storage: Record<string, string> = {}) {
  return frameHead + bridgeStart + JSON.stringify(storage).replace(/</g, "\\u003c") + bridgeEnd + html;
}
export function publishedDocument(projectId: string, html: string) {
  const jsString = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");
  const key = jsString("lc-published-app:v1:" + projectId);
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>已发布的网页 · 棱创AI</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe title="已发布的网页" sandbox="allow-scripts allow-downloads"></iframe><script>' +
    'const f=document.querySelector("iframe"),key=' +
    key +
    ';let saved="{}";try{saved=JSON.stringify(JSON.parse(localStorage.getItem(key)||"{}"))}catch{};' +
    'window.addEventListener("message",e=>{if(e.source!==f.contentWindow||e.data?.type!=="lc-app-storage"||!e.data.value||typeof e.data.value!=="object")return;try{const v=JSON.stringify(e.data.value);if(v.length<=1000000)localStorage.setItem(key,v)}catch{}});' +
    "f.srcdoc=" +
    jsString(frameHead + bridgeStart) +
    '+saved.replace(/</g,"\\\\u003c")+' +
    jsString(bridgeEnd + html) +
    ";</script></html>"
  );
}
