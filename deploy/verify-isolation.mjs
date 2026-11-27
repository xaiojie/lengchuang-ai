// Runs only with the disposable host manager and a private credential generated here.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const secret = randomBytes(32).toString("hex");
const fixture = "/fixture";
const [a,b] = process.argv.slice(2);
const c = randomUUID();
const signing = id => createHmac("sha256",secret).update("lingchuang-harness:" + id).digest("hex");
const ids = [a,b,c], messages = Object.fromEntries(ids.map(id=>[id,randomUUID()]));
const html = id => "<!doctype html><h1>fixture " + id + "</h1>";
const calls = new Map(ids.map(id=>[id,0]));
const gates = new Map(ids.map(id=>[id,Promise.withResolvers()]));
const upstreamClosed = new Set();
const errors = [];
const accountCookie="lengchuang="+randomBytes(32).toString("hex");
let canEdit=true;
function frames(block) {
  const values = [
    {type:"message_start",message:{role:"assistant",usage:{input_tokens:2}}},
    {type:"content_block_start",index:0,content_block:block}, {type:"content_block_stop",index:0},
    {type:"message_delta",delta:{stop_reason:block.type==="tool_use"?"tool_use":"end_turn"},usage:{output_tokens:2}},
    {type:"message_stop"},
  ];
  return values.map(event=>"event: "+event.type+"\ndata: "+JSON.stringify(event)+"\n\n").join("");
}
const model = createServer(async (req,res) => {
  const id = req.url?.split("/")[3];
  try {
    if (req.url?.startsWith("/api/runtime-access/")) {
      assert.equal(req.headers.host, new URL(origin).host);
      assert.equal(req.headers["x-forwarded-host"],new URL(origin).host);
      assert.equal(req.headers["x-forwarded-proto"],"http");
      assert(!req.headers.cookie?.includes(";"));
      return res.writeHead(canEdit && req.url==="/api/runtime-access/"+a && req.headers.cookie===accountCookie ? 204 : 403).end();
    }
    assert(ids.includes(id));
    assert.equal(req.method,"POST");
    assert.equal(req.url,"/api/inference/"+id+"/v1/messages");
    const key = createHmac("sha256",signing(id)).update("lingchuang-inference/v1").digest("hex");
    assert.ok((req.headers["x-api-key"] || req.headers.authorization?.slice(7)) === key, "wrong unit inference identity");
    const parts=[]; for await(const part of req) parts.push(part);
    const data=JSON.parse(Buffer.concat(parts));
    assert.equal(data.lingchuang_turn,messages[id]);
    assert.equal(data.model,"deepseek-flash");
    const count=calls.get(id)+1; calls.set(id,count);
    res.once("close",()=>{ if (!res.writableEnded) upstreamClosed.add(id); });
    if (count===1) await gates.get(id).promise;
    if (res.destroyed) return;
    assert(count<=2);
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.end(frames(count===1 ? {type:"tool_use",id:"call_"+id,name:"write",input:{file_path:"index.html",content:html(id)}} : {type:"text",text:"fixture complete"}));
  } catch(error) { errors.push(error.message); res.writeHead(400).end(); }
});
async function bind(server) { server.listen(0,"127.0.0.1"); await once(server,"listening"); return server.address().port; }
const modelPort=await bind(model);
const reserve=createServer(), port=await bind(reserve);
await new Promise(done=>reserve.close(done));
const origin="http://127.0.0.1:"+port;
let broker;
async function wait(label, predicate, timeout=90000) {
  const until=Date.now()+timeout; let lastError;
  while(Date.now()<until) { try { if(await predicate()) return; } catch(error) {lastError=error;} await delay(120); }
  throw Error(label+" timed out"+(lastError ? " ("+lastError.message+")":""));
}
async function start() {
  broker=spawn(process.execPath,["/opt/lingchuang/local-broker.mjs"],{stdio:["ignore","inherit","inherit"],env:{
    ...process.env,LC_RUNTIME_MODE:"isolated",LC_UNIT_CHANNELS:"/channels",LC_BROKER_STATE:fixture,
    LC_PLATFORM_ORIGIN:"http://127.0.0.1:"+modelPort,LC_SITE_ORIGIN:origin,LC_BROKER_PORT:String(port),
    DSH_PROJECT_SECRET:secret,LC_AUTH_RECHECK_SECONDS:"1",LC_IDLE_SECONDS:"7",LC_MAX_INSTANCES:"2",
  }});
  await wait("broker listening",async()=>broker.exitCode===null && (await fetch(origin)).status===404,10000);
}
async function kill(signal="SIGTERM") {
  if (!broker || broker.exitCode!==null || broker.signalCode!==null) return;
  const closed=once(broker,"exit"); broker.kill(signal); await closed;
}
async function call(id,action,data={}) {
  const req=await fetch(origin+"/__lingchuang/"+action,{method:"POST", headers:{Authorization:"Bearer "+signing(id),"Content-Type":"application/json"},
    body:JSON.stringify({projectId:id,...data}), signal:AbortSignal.timeout(94000)});
  const body=await req.text();
  return {status:req.status,data:body?JSON.parse(body):{}};
}
const handoff=id=>call(id,"managed-handoff",{messageId:messages[id],prompt:"请创建验收页。",provider:"deepseek",model:"deepseek-flash",wantProgress:true});
const receipt=id=>call(id,"receipt",{messageId:messages[id]});
const cancel=id=>call(id,"cancel",{messageId:messages[id]});
async function checkpoint(name,info={}) {
  await writeFile(fixture+"/"+name+".json",JSON.stringify(info));
  await wait(name+" host inspection",()=>access(fixture+"/"+name+".ok").then(()=>true,()=>false),30000);
}
try {
  await start();
  const never=randomUUID(), early=randomUUID();
  assert.deepEqual((await call(never,"receipt",{messageId:early})).data,{accepted:false,state:"missing"});
  assert.equal((await call(never,"cancel",{messageId:early})).data.state,"cancelled");
  assert.equal((await call(never,"managed-handoff",{messageId:early,prompt:"cancelled"})).status,409);
  const begin=Date.now();
  const restored=await call(a,"preview");
  assert.equal(restored.status,200);
  assert.equal(restored.data.html,"<!doctype html><h1>legacy fixture</h1>");
  console.log("Cold-started legacy fixture at the original absolute path in",Date.now()-begin,"ms");
  const turnResults=await Promise.all([handoff(a),handoff(b)]);
  assert.deepEqual(turnResults.map(r=>[r.status,r.data.status]),[[200,"accepted"],[200,"accepted"]]);
  await wait("parallel inferences",()=>calls.get(a)===1 && calls.get(b)===1);
  const activity = await Promise.all([call(a,"progress"),call(b,"progress")]);
  console.log("Concurrent fixture progress",JSON.stringify(activity.map(item => item.data)), "after",Date.now()-begin,"ms");
  assert(activity.every(result => result.data.turnActive));
  const capacity=await handoff(c);
  assert.deepEqual(capacity,{status:429,data:{error:"capacity"}});
  await checkpoint("parallel",{a,b,modelPort});
  assert.equal((await cancel(b)).data.state,"cancelled");
  await wait("cancel interrupted the outstanding model connection",()=>upstreamClosed.has(b),5000);
  gates.get(b).resolve();
  gates.get(a).resolve();
  await wait("durable HTML snapshot",async()=>{const r=(await receipt(a)).data;return r.accepted && r.state==="ready" && r.html===html(a);});
  assert.equal((await receipt(b)).data.state,"cancelled");
  assert.equal((await handoff(b)).status,409);
  const entry=await call(a,"managed-launch");
  assert.equal(entry.status,200);
  const url=new URL(entry.data.url,origin);
  assert.equal(url.pathname,"/runtime/"+a+"/__lingchuang/open");
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url,{headers:{Cookie:accountCookie}})).status,200);
  const redeem=await fetch(new URL("redeem",url),{method:"POST",headers:{Cookie:accountCookie,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({ticket:url.hash.slice(1)})});
  assert.equal(redeem.status,200);
  const cookie=accountCookie+"; "+redeem.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(origin+"/runtime/"+a+"/",{headers:{Cookie:cookie}})).status,200);
  assert.equal((await fetch(origin+"/runtime/"+b+"/",{headers:{Cookie:cookie}})).status,403);
  const promptArgs={request:{sessionId:"session-"+a,requestId:randomUUID(),mode:"queue",content:[{type:"text",text:"fixture native policy"}]}};
  for (const method of ["session/prompt","session/selectModel","session/cancel"]) {
    const denied=await fetch(origin+"/runtime/"+a+"/api/"+method,{method:"POST",headers:{Cookie:cookie,Origin:origin,"Content-Type":"application/json"},
      body:JSON.stringify({type:"client-request",rpcId:randomUUID(),method,payload:{args:promptArgs}})});
    assert.equal(denied.status,403);
  }
  const WebSocket=createRequire("/opt/lingchuang/start.mjs")("ws");
  const ws=new WebSocket("ws://127.0.0.1:"+port+"/runtime/"+a+"/api/remote.mux",{headers:{Cookie:cookie,Origin:origin}});
  await once(ws,"open");
  const frames=new Map();
  ws.on("message",buffer=>{const frame=JSON.parse(buffer.toString());frames.set(frame.streamId,frame);});
  ws.send(JSON.stringify({type:"open",streamId:"control",endpoint:"session/control",payload:{args:{}}}));
  await wait("native read subscription",()=>frames.get("control")?.type==="item",5000);
  ws.send(JSON.stringify({type:"open",streamId:"native-write",endpoint:"session/prompt",payload:{args:promptArgs}}));
  await wait("native write rejected on WebSocket",()=>frames.get("native-write")?.type==="error",5000);
  assert.equal(calls.get(a),2);
  canEdit=false;
  await wait("revoked editor WebSocket closed",()=>ws.readyState===WebSocket.CLOSED,6000); canEdit=true;
  await kill("SIGKILL");
  await checkpoint("adoption");
  await start();
  assert.equal((await call(a,"preview")).data.html,html(a));
  assert.equal((await receipt(a)).data.state,"ready");
  assert.equal((await receipt(b)).data.state,"cancelled");
  assert.equal((await call(never,"receipt",{messageId:early})).data.state,"cancelled");
  await checkpoint("idle");
  const recovered=await call(a,"preview");
  assert.equal(recovered.data.html,html(a));
  assert.equal((await receipt(a)).data.state,"ready");
  assert.equal(calls.get(a),2);
  assert.equal((await cancel(a)).data.state,"ready");
  assert.equal((await handoff(c)).status,200);
  await wait("execution timeout with bounded upstream",async()=> (await receipt(c)).data.state==="failed" && upstreamClosed.has(c),69000);
  gates.get(c).resolve();
  assert.equal(calls.get(c),1);
  assert.equal(calls.get(b),1);
  assert.deepEqual(errors,[]);
  console.log("Two real Harness units ran concurrently. Capacity, scoped control, native editor and WebSocket, per-message cancel, persistent receipts, process adoption, idle recovery and execution deadline passed using only the fixture upstream.");
} finally {
  for(const gate of gates.values()) gate.resolve();
  await kill(); model.closeAllConnections(); model.close();
}
