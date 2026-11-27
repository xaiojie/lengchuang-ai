// Only loaded by the private, credential-checked staging model.
export function fullstackTurn(body, account) {
  const marker = /lc-fullstack-(node|python)-([ab])-([a-f0-9-]{36})-r([12])/;
  let turn, written = new Set();
  for (const msg of body.messages) {
    const content = Array.isArray(msg.content) ? msg.content : [{type:"text", text:msg.content}];
    if (msg.role === "user") {
      const matched = content.filter(p => p.type === "text").map(p => String(p.text).match(marker)).find(Boolean);
      if (matched) { turn = matched; written = new Set(); }
    } else if (msg.role === "assistant" && turn) {
      for (const part of content) if (part.type === "tool_use" && part.name === "write") written.add(part.input?.file_path);
    }
  }
  if (!turn) return null;
  const [,runtime, who, id, rev] = turn;
  if (who !== account) throw Error("Fixture identity mismatch");
  const entry = runtime === "node" ? "server.mjs" : "server.py";
  const html = '<!doctype html><html lang="zh"><meta charset="utf-8"><title>留言簿</title><h1>留言簿</h1><label>留言<input></label><button>提交</button><output></output><script>' +
    'const input=document.querySelector("input"),out=document.querySelector("output");async function load(){const r=await fetch("/api/notes");const d=await r.json();out.textContent=d.version+" "+d.notes.join(" | ")}' +
    'document.querySelector("button").onclick=async()=>{await fetch("/api/notes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({note:input.value})});await load()};load();</script></html>';
  // Only the backend changes in the second generated version.
  const node = "import {version} from './lib/version.mjs';\n" +
    'export default async function handle(req,state){const notes=state.notes||[];if(req.path==="/api/health")return {status:200,body:{ready:true}};' +
    'if(req.path!=="/api/notes")return {status:404,body:null};if(req.method==="GET")return {status:200,body:{notes,version}};' +
    'if(req.method==="POST" && typeof req.body?.note==="string"){notes.push(req.body.note);return {status:201,body:{saved:true},state:{notes}}}return {status:400,body:{error:"请输入留言"}}}';
  const python = 'from lib.version import version\ndef handle(req,state):\n    notes=state.get("notes",[])\n' +
    '    if req["path"]=="/api/health": return {"status":200,"body":{"ready":True}}\n' +
    '    if req["path"]!="/api/notes": return {"status":404,"body":None}\n' +
    '    if req["method"]=="GET": return {"status":200,"body":{"notes":notes,"version":version}}\n' +
    '    if req["method"]=="POST" and isinstance(req.get("body"),dict) and isinstance(req["body"].get("note"),str):\n' +
    '        notes.append(req["body"]["note"])\n        return {"status":201,"body":{"saved":True},"state":{"notes":notes}}\n' +
    '    return {"status":400,"body":{"error":"请输入留言"}}\n';
  const moduleFile = runtime === "node" ? "lib/version.mjs" : "lib/version.py";
  const moduleText = (runtime === "node" ? "export const version = " : "version = ") + JSON.stringify("revision-"+rev) + "\n" +
    (runtime === "node" ? "// " : "# ") + "server-only-"+id+"\n";
  const files = rev === "2" ? [[moduleFile,moduleText]] : [
    ["index.html",html],["lengchuang.json",JSON.stringify({format:"lengchuang.web.v1",runtime,dataAccess:"shared"})],
    [entry,runtime === "node" ? node : python], [moduleFile,moduleText],
  ];
  const next = files.find(([name]) => !written.has(name));
  return next ? {type:"tool_use",id:"fs_"+rev+"_"+written.size+"_"+id,name:"write",input:{file_path:next[0],content:next[1]}} :
    {type:"text",text:"已保存网页和后端源码。"};
}
