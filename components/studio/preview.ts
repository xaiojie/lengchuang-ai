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
// A srcdoc frame inherits the workbench or published URL as its base. Point
// fragment-only links at the embedded document while the browser follows them.
const fragmentLinks = `<script>window.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
  const fragment = link?.getAttribute("href");
  if (!fragment?.startsWith("#") || link.hasAttribute("download") || (link.target && link.target.toLowerCase() !== "_self")) return;
  const destination = "about:srcdoc" + fragment;
  link.setAttribute("href", destination);
  setTimeout(() => {
    if (link.getAttribute("href") === destination) link.setAttribute("href", fragment);
  }, 0);
});</script>`;
const frameHead =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + fragmentLinks;

// Browsers require allow-forms to dispatch submit. The document's form-action policy blocks navigation.
export function appFrameSandbox(downloads = false) {
  return "allow-scripts allow-forms" + (downloads ? " allow-downloads" : "");
}

const bridgeStart = `<script>(()=>{const items=new Map(Object.entries(`;
const bridgeEnd = `));const sync=()=>parent.postMessage({type:"lc-app-storage",value:Object.fromEntries(items)},"*");
const api={get length(){return items.size},getItem:k=>items.get(String(k))??null,key:i=>Array.from(items.keys())[i]??null,
setItem:(k,v)=>{items.set(String(k),String(v));sync()},removeItem:k=>{items.delete(String(k));sync()},clear:()=>{items.clear();sync()}};
Object.defineProperty(window,"localStorage",{value:api});})();</script>`;

// Runs before any generated script. The host accepts this port only from the expected opaque frame.
const fetchStart = `<script>(()=>{const channel=`;
const fetchEnd = String.raw`;const {port1,port2}=new MessageChannel(), pending=new Map();let seq=0;
parent.postMessage({type:"lc-app-connect",channel},"*",[port2]);
port1.onmessage=({data})=>{
  const entry=pending.get(data?.id);if(!entry)return;
  clearTimeout(entry.timer);pending.delete(data.id);
  if(data.fault)window.dispatchEvent(new Event("lc-backend-unavailable"));
  const empty=entry.method==="HEAD"||[204,205,304].includes(data.status);
  entry.resolve(new Response(empty?null:JSON.stringify(data.body),{status:data.status,headers:{"Content-Type":"application/json"}}));
};
window.fetch=async(path,init={})=>{
  if(typeof path!=="string"||!path.startsWith("/api/")||path.length>2048)throw TypeError("请使用作品自己的 /api/ 接口。");
  const method=String(init.method||"GET").toUpperCase(),bodyText=init.body??"";
  if(typeof bodyText!=="string"||bodyText.length>65536||new TextEncoder().encode(bodyText).length>65536)throw TypeError("接口接受最多 64 KiB 的 JSON 文本。");
  if(pending.size>=8)throw TypeError("同时运行的请求过多。");
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(TypeError("等待作品响应超时。"))},47000);
    pending.set(id,{resolve,method,timer});port1.postMessage({id,method,path,bodyText});
  });
};})();</script>`;

const jsString = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");

export function publishedPolicy(hasBackend: boolean) {
  return [
    "default-src 'none'", "script-src " + (hasBackend ? "'self' " : "") + "'unsafe-inline' blob:",
    "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:",
    "frame-src 'self' about:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
    ...(hasBackend ? ["connect-src 'self'"] : []),
  ].join("; ");
}

export function readAppStorage(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
export function previewDocument(html: string, storage: Record<string, string> = {}, channel?: string) {
  return frameHead + bridgeStart + JSON.stringify(storage).replace(/</g, "\\u003c") + bridgeEnd +
    (channel ? fetchStart + jsString(channel) + fetchEnd : "") + html;
}
export function publishedDocument(projectId: string, html: string, backendVersion?: string) {
  const key = jsString("lc-published-app:v1:" + projectId);
  const endpoint = jsString("/api/apps/" + encodeURIComponent(projectId) + "/backend?version=" + encodeURIComponent(backendVersion || ""));
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>已发布的网页 · 棱创AI</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe title="已发布的网页" sandbox="' + appFrameSandbox(true) + '"></iframe>' +
    (backendVersion ? '<script type="module">import {bindAppBackend} from "/lc-app-frame-v1.js";' : '<script>') +
    'const f=document.querySelector("iframe"),key=' +
    key +
    ';let saved="{}";try{saved=JSON.stringify(JSON.parse(localStorage.getItem(key)||"{}"))}catch{};' +
    'window.addEventListener("message",e=>{if(e.source!==f.contentWindow||e.origin!=="null"||e.data?.type!=="lc-app-storage"||!e.data.value||typeof e.data.value!=="object")return;try{const v=JSON.stringify(e.data.value);if(v.length<=1000000)localStorage.setItem(key,v)}catch{}});' +
    (backendVersion ? 'const channel=crypto.randomUUID();bindAppBackend(f,' + endpoint + ',channel);' : '') + "f.srcdoc=" +
    jsString(frameHead + bridgeStart) +
    '+saved.replace(/</g,"\\\\u003c")+' +
    (backendVersion ? jsString(bridgeEnd + fetchStart) + '+JSON.stringify(channel)+' + jsString(fetchEnd + html) : jsString(bridgeEnd + html)) +
    ";</script></html>"
  );
}
