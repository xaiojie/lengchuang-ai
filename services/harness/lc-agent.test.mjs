// Actual launcher, loopback HTTP and SQLite. Model scripts never leave loopback.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { componentProject } from "../../tests/fixtures/component-project.mjs";

const launch = fileURLToPath(new URL("./start.mjs", import.meta.url));
const tool = (name, input) => ({name, input});
const write = html => tool("write", {file_path:"index.html",content:html});
const source = tool("check_app", {mode:"source"});
const held = Symbol("pending response");
const screens = ["desktop","mobile"].map(viewport=>tool("check_app",{mode:"browser",viewport,steps:[{action:"layout"}]}));
const browserUnavailable = body => ({ viewport:body.viewport, ok:false, code:"unavailable", passed:0, total:body.steps.length });
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
async function until(label, fn, timeout = 10_000) {
  const limit = Date.now() + timeout;
  do {
    const result = await fn();
    if (result) return result;
    await sleep(40);
  } while (Date.now() < limit);
  assert.fail("Timed out waiting for " + label);
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "lc-engine-"));
  const id = randomUUID(), token = randomBytes(32).toString("hex");
  const inference = createHmac("sha256", token).update("lingchuang-inference/v1").digest("hex");
  const plans = new Map(), requests = [], errors = [], closed = new Set(), checks = new Map();
  const gateway = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const body = JSON.parse(Buffer.concat(chunks));
      const message = req.headers["x-lingchuang-turn"] || body.lingchuang_turn;
      assert.equal((req.headers.authorization || "").slice(7) || req.headers["x-api-key"], inference);
      assert.ok(req.url.startsWith("/api/inference/" + id + "/"));
      if (req.url.endsWith("/check")) {
        const check = checks.get(message);
        assert.ok(check);
        assert.equal(req.headers["x-lingchuang-diagnostics"], "1");
        const response = check(body);
        if (response === held) { res.on("close", () => closed.add(message)); return; }
        res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify(response));
        return;
      }
      const anthropic = req.url.endsWith("/v1/messages");
      assert.ok(anthropic || req.url.endsWith("/openai/v1/chat/completions"));
      const plan = plans.get(message);
      assert.ok(plan?.length, "unexpected or duplicate inference");
      requests.push({message,body,anthropic});
      const next = plan.shift();
      if (next === held) { res.on("close", () => closed.add(message)); return; }
      const item = typeof next === "function" ? next(body) : next;
      if (item && typeof item === "object" && !Array.isArray(item) && typeof item.rawStream === "string") {
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" }).end(item.rawStream);
        return;
      }
      const use = Array.isArray(item), usage = { input_tokens:2, output_tokens:1 };
      const value = anthropic ? {role:"assistant",stop_reason:use?"tool_use":"end_turn",usage, content:use?
        item.map((c,i)=>({type:"tool_use",id:"call-"+i,name:c.name,input:c.input})):[{type:"text",text:item}]} :
        {choices:[{finish_reason:use?"tool_calls":"stop",message:{role:"assistant",content:use?null:item,
          ...(use && {tool_calls:item.map((c,i)=>({id:"call-"+i,type:"function",function:{name:c.name,arguments:JSON.stringify(c.input)}}))})}}],
          usage:{prompt_tokens:2,completion_tokens:1}};
      res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify(value));
    } catch (error) { errors.push(error); res.writeHead(400).end(); }
  });
  const gatewayPort = await listen(gateway);
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise(done => reservation.close(done));
  const origin = "http://127.0.0.1:" + port;
  let child, logs;
  const post = (action, data = {}, credential = token) => fetch(origin + "/__lingchuang/" + action, {
    method:"POST", headers:{"content-type":"application/json",authorization:"Bearer " + credential},
    body:JSON.stringify({projectId:id,...data}), signal:AbortSignal.timeout(12_000),
  });
  async function json(action, data) {
    const res = await post(action,data);
    assert.equal(res.status,200);
    return res.json();
  }
  async function stop(crash = false) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const end = once(child, "exit");
    if (crash) process.kill(-child.pid,"SIGKILL"); else child.kill("SIGTERM");
    await end;
  }
  async function boot(engine, seconds = "20", options = {}) {
    logs = "";
    const env = {PATH:process.env.PATH,HOME:root,DSH_HOME:join(root,"state"),LC_WORKSPACE:join(root,"workspace"),
      LC_PROJECT_ID:id,LC_PROJECT_TOKEN:token,LC_PLATFORM_ORIGIN:"http://127.0.0.1:"+gatewayPort,
      LC_TURN_SECONDS:seconds,LC_PUBLIC_ORIGIN:origin,LC_PORT:String(port),DSH_TELEMETRY_MODE:"DISABLED",NARB_DISABLE_NATIVE_CACHE:"1",
      ...(engine && {LC_AGENT_ENGINE:engine}), ...options.env};
    child = spawn(process.execPath,[options.direct ? fileURLToPath(new URL("./lc-agent.mjs",import.meta.url)) : launch],{env,detached:true,stdio:["ignore","pipe","pipe"]});
    for (const stream of [child.stdout,child.stderr]) stream.on("data", part => { logs = (logs + part).slice(-2500); });
    await until("startup",async () => {
      if (child.exitCode !== null || child.signalCode !== null) assert.fail("engine exited: " + logs);
      return (await post("preview").catch(()=>null))?.ok;
    },engine === "dsh" ? 90_000 : 15_000);
  }
  t.after(async () => {
    await stop();
    gateway.closeAllConnections(); await new Promise(done=>gateway.close(done));
    await rm(root,{recursive:true,force:true});
    if (errors.length) throw errors[0];
  });
  function job(script, overrides = {}) {
    const input = {messageId:randomUUID(),prompt:"制作一个可预览的页面",provider:"deepseek",model:"deepseek-flash",base:null,...overrides};
    plans.set(input.messageId,[...script]);
    return input;
  }
  const waitHeld = input => until("outstanding model call",()=>plans.get(input.messageId).length === 0);
  const result = input => until("terminal receipt",async () => {
    if (errors.length) throw errors[0];
    const row = await json("receipt",{messageId:input.messageId});
    return ["ready","failed","cancelled"].includes(row.state) && row;
  });
  return {root,id,origin,post,json,job,boot,stop,requests,closed,waitHeld,result,checks};
}

test("default engine repairs an actual syntax error, binds evidence and preserves a multi-protocol conversation", async t => {
  const f = await fixture(t);
  await f.boot();
  const broken = "<h1>第一轮</h1><script>const broken = ;</script>";
  const fixed = "<h1>第一轮</h1><script>const repaired = 1;</script>";
  const first = f.job([
    [tool("todo_write",{todos:[{content:"修复页面语法",status:"in_progress"}]}),write(broken)],
    "首次错误声称完成",
    body => {
      assert.match(body.messages.at(-1).content,/修复/);
      assert.match(body.messages.at(-1).content,/语法|syntax/);
      return [write(fixed)];
    }, "已修复首轮页面",
    body => { assert.match(body.messages.at(-1).content,/补测.*桌面浏览器、手机浏览器/); return screens; },
    "已修复首轮页面",
  ], {wantProgress:true,goal:{revision:1,objective:"完成双轮页面",criteria:["页面可打开"]}});
  f.checks.set(first.messageId,browserUnavailable);
  assert.equal((await f.post("managed-handoff",first,"aa".repeat(32))).status,401);
  assert.equal((await f.post("managed-handoff",{...first,projectId:randomUUID()})).status,409);
  assert.equal((await f.post("managed-launch")).status,503);
  assert.equal((await f.json("managed-handoff",first)).progress,true);
  const receipt = await f.result(first);
  assert.equal(receipt.state,"ready"); assert.equal(receipt.html,fixed);
  assert.deepEqual(receipt.activity.checks.filter(c=>c.kind==="source").map(c=>[c.status,c.current]),[["failed",false],["done",true]]);
  assert.deepEqual(receipt.activity.checks.filter(c=>c.kind==="browser").map(c=>c.code),["unavailable","unavailable"]);
  assert.equal(receipt.activity.plan[0].text,"修复页面语法");
  assert.equal(receipt.activity.events.filter(e=>e.kind==="write" && e.status==="done").length,2);
  assert.match(receipt.text,/桌面浏览器、手机浏览器/);
  assert.equal((await f.json("preview")).html,fixed);
  assert.equal((await f.json("managed-handoff",first)).status,"accepted");
  assert.equal((await f.post("handoff",{...first,model:"deepseek-v4-pro"})).status,409);
  const link = new URL((await f.json("managed-launch")).url), ticket = link.hash.slice(1);
  assert.match(await (await fetch(link)).text(),/redeem/);
  const redeemed = await f.post("redeem",{ticket});
  assert.equal(redeemed.status,200);
  const cookie = redeemed.headers.get("set-cookie").split(";")[0];
  assert.equal((await f.post("redeem",{ticket})).status,401);
  assert.equal((await fetch(f.origin)).status,401);
  const inspector = await fetch(f.origin,{headers:{cookie}});
  assert.match(inspector.headers.get("content-security-policy"),/default-src 'none'/);
  assert.match(await inspector.text(),/&lt;h1&gt;第一轮/);
  assert.equal((await fetch(f.origin+"/api/session/prompt",{method:"POST",headers:{cookie}})).status,403);
  await f.stop();
  await f.boot("lc-agent");
  assert.deepEqual(await f.result(first),receipt);
  assert.equal((await fetch(f.origin,{headers:{cookie}})).status,401);
  const second = f.job([body => {
    const messages = JSON.stringify(body.messages);
    assert.match(messages,/已修复首轮页面/); assert.match(messages,/完成双轮页面/);
    return [tool("edit_file",{path:"index.html",old_text:"第一轮",new_text:"第二轮"}),...screens];
  }, "已更新第二轮"], {provider:"openai",model:"gpt-4.1-mini",base:{id:randomUUID(),html:fixed},prompt:"修改标题为第二轮"});
  f.checks.set(second.messageId,browserUnavailable);
  await f.json("handoff",second);
  assert.match((await f.result(second)).html,/第二轮/);
  assert.deepEqual(await f.result(first),receipt);
  assert.equal(f.requests.length,8);
  await f.stop();
  const db = new DatabaseSync(join(f.root,"state","lingchuang.sqlite"),{readOnly:true});
  try { assert.ok(db.prepare("SELECT COUNT(*) AS n FROM lc_messages WHERE turn_id=?").get(first.messageId).n >= 8); }
  finally { db.close(); }
  await f.boot("dsh");
  assert.deepEqual(await f.result(first),receipt);
  assert.match((await f.json("preview")).html,/第二轮/);
  assert.equal((await f.json("handoff",second)).status,"accepted");
  assert.equal(f.requests.length,8);
});

test("cancellation, timeout and crash recovery enforce durable draft ownership", async t => {
  const f = await fixture(t);
  await f.boot("lc-agent","3");
  const base = {id:randomUUID(),html:"<h1>base</h1>"};
  const disk = "<h1>disk draft</h1>";
  const edit = () => f.job([[write(disk)],held],{base});
  const late = f.job([],{base});
  assert.equal((await f.json("cancel",late)).state,"cancelled");
  assert.equal((await f.post("managed-handoff",late)).status,409);

  const active = edit();
  await f.json("managed-handoff",active);
  await f.waitHeld(active);
  assert.equal((await f.json("progress",{messageId:active.messageId})).state,"running");
  assert.equal((await f.post("managed-handoff",edit())).status,409);
  const queued = f.job([]); delete queued.provider; delete queued.model; delete queued.base;
  assert.equal((await f.json("handoff",queued)).status,"accepted");
  assert.equal((await f.json("receipt",queued)).state,"pending");
  assert.equal((await f.json("cancel",queued)).state,"cancelled");
  assert.equal((await f.json("cancel",active)).state,"cancelled");
  await until("cancelled upstream connection",()=>f.closed.has(active.messageId));
  await f.stop();
  await f.boot("lc-agent","2");
  assert.equal((await f.json("receipt",active)).state,"cancelled");
  const afterCancel = f.job(["当前页面"],{base});
  await f.json("handoff",afterCancel);
  assert.equal((await f.result(afterCancel)).html,base.html);

  const timed = edit();
  await f.json("managed-handoff",timed);
  const timeout = await f.result(timed);
  assert.equal(timeout.state,"failed"); assert.match(timeout.text,/上限/);
  await until("deadline closes upstream",()=>f.closed.has(timed.messageId));
  await f.stop(); await f.boot("lc-agent");

  for (const version of ["same","different-id","different-source","cancel-after-restart"]) {
    const prior = edit();
    await f.json("managed-handoff",prior);
    await f.waitHeld(prior);
    await f.stop(true); await f.boot("lc-agent");
    assert.equal((await f.result(prior)).state,"failed");
    assert.equal((await f.json("managed-handoff",prior)).status,"accepted");
    if (version === "cancel-after-restart") {
      assert.equal((await f.json("cancel",prior)).state,"failed"); // the crash receipt stays immutable
      await f.stop(); await f.boot("lc-agent");
    }
    const nextBase = version === "different-id" ? {...base,id:randomUUID()} :
      version === "different-source" ? {...base,html:"<h1>changed source</h1>"} : base;
    const next = f.job(version === "same" ? [screens,"确认页面"] : ["确认页面"],{base:nextBase});
    f.checks.set(next.messageId,browserUnavailable);
    await f.json("managed-handoff",next);
    assert.equal((await f.result(next)).html,version === "same" ? disk : nextBase.html);
    const nextAgain = f.job(["再次打开"],{base:nextBase});
    await f.json("managed-handoff",nextAgain);
    assert.equal((await f.result(nextAgain)).html,nextBase.html);
  }
  assert.equal(f.requests.filter(r=>r.message===queued.messageId||r.message===late.messageId).length,0);
});

test("an uncorrected source failure cannot deliver a ready version",async t=>{
  const f = await fixture(t);
  await f.boot();
  const item=f.job([[write("<script>let bad = ;</script>"),source],"声称完成","仍然完成"]);
  await f.json("handoff",item);
  const end=await f.result(item);
  assert.equal(end.state,"failed"); assert.equal(end.html,null);
  assert.equal(end.activity.checks[0].status,"failed"); assert.match(end.text,/源码/);
});

test("full-stack tool checks receive private diagnostics and freeze only source-bound public fields", async t => {
  const f = await fixture(t);
  await f.boot();
  const files = [
    {path:"index.html",content:"<h1>示例页面</h1>"},
    {path:"lengchuang.json",content:'{"format":"lengchuang.web.v1","runtime":"node","dataAccess":"visitor"}'},
    {path:"server.mjs",content:"export default async function handle(){return {status:200,body:{ok:false}}}"},
  ];
  const api = tool("check_app",{mode:"api",cases:[{method:"GET",path:"/api/test",expectStatus:200,expect:{at:["ok"],equals:true}}]});
  const browser = viewport => tool("check_app",{mode:"browser",viewport,steps:[{action:"layout"}]});
  const checksSeen = [];
  const item=f.job([
    [tool("write_files",{files}),source,api],
    body => {
      assert.match(JSON.stringify(body.messages.at(-1)),/PRIVATE-FIXTURE-DETAIL/);
      return [tool("edit_file",{path:"server.mjs",old_text:"ok:false",new_text:"ok:true"}),source,api,browser("desktop"),browser("mobile")];
    },
    "已修复页面接口",
  ]);
  // The API/browser service is deliberately simulated here. The actual source
  // checker, writes, diagnostic transport and version attribution run in the worker.
  f.checks.set(item.messageId,body=>{
    const repaired=body.bundle.files["server.mjs"].includes("ok:true");
    checksSeen.push(body.mode || "api");
    if (body.mode==="browser") return {viewport:body.viewport,passed:1,total:1,ok:true,code:"ok"};
    assert.deepEqual(body.cases[0].expect,{at:["ok"],equals:true});
    return repaired ? {ok:true,code:"ok",passed:1,total:1} :
      {ok:false,code:"assertion",passed:0,total:1,diagnostic:"PRIVATE-FIXTURE-DETAIL"};
  });
  await f.json("managed-handoff",item);
  const end=await f.result(item);
  assert.equal(end.state,"ready"); assert.match(end.bundle.files["server.mjs"],/ok:true/);
  assert.deepEqual(checksSeen,["api","api","browser","browser"]);
  assert.deepEqual(end.activity.checks.map(c=>[c.kind,c.status,c.current]),[
    ["source","done",false],["api","failed",false],["source","done",true],["api","done",true],["browser","done",true],["browser","done",true],
  ]);
  assert.doesNotMatch(JSON.stringify(end),/PRIVATE-FIXTURE-DETAIL/);
});

test("cancelling a live browser check aborts its gateway request and rejects late tool writes", async t => {
  const f = await fixture(t);
  await f.boot();
  const item=f.job([[write("<h1>earlier</h1>"),source,write("<h1>before</h1>"),tool("check_app",{mode:"browser",viewport:"mobile",steps:[{action:"layout"}]}),write("<h1>late</h1>")]]);
  let checking=false;
  f.checks.set(item.messageId,()=>{checking=true; return held;});
  await f.json("managed-handoff",item);
  await until("browser check connected",()=>checking);
  const running=await f.json("progress",item);
  assert.equal(running.activity.checks[0].current,false);
  const cancellation=await f.json("cancel",item);
  assert.equal(cancellation.state,"cancelled");
  await until("browser transport aborted",()=>f.closed.has(item.messageId));
  assert.deepEqual(await f.result(item),cancellation);
  assert.equal((await f.json("preview")).html,"<h1>before</h1>");
  assert.equal(f.requests.length,1);
});

test("the direct entry claims both volumes, authenticates its gateway and rejects mismatched disk ownership",async t=>{
  const f=await fixture(t);
  await f.boot(undefined,"20",{direct:true});
  for (const dir of ["workspace","state"])
    assert.equal(await readFile(join(f.root,dir,".lingchuang-project"),"utf8"),f.id);
  const job=f.job(["已有页面"],{base:{id:randomUUID(),html:"<h1>已有页面</h1>"}});
  await f.json("managed-handoff",job);
  const receipt=await f.result(job);
  assert.equal(receipt.state,"ready");
  assert.deepEqual(receipt.activity.checks.map(c=>[c.kind,c.status,c.current]),[["source","done",true]]);
  await f.stop();
  const foreign=randomUUID();
  await assert.rejects(f.boot(undefined,"20",{direct:true,env:{LC_PROJECT_ID:foreign}}),/own existing volume/);
  for (const dir of ["workspace","state"])
    await writeFile(join(f.root,dir,".lingchuang-project"),foreign);
  await assert.rejects(f.boot(undefined,"20",{direct:true,env:{LC_PROJECT_ID:foreign}}),/data volume belongs to another project/);
});

test("an attempted delivery with no checks discovers bad legacy syntax and cannot deliver it",async t=>{
  const f=await fixture(t); await f.boot();
  const job=f.job(["口头交付",body=>{
    assert.match(body.messages.at(-1).content,/诊断数据/);
    assert.match(body.messages.at(-1).content,/index.html/);
    return "仍然声称通过";
  }],{base:{id:randomUUID(),html:"<script>function broken( {;</script>"}});
  await f.json("managed-handoff",job);
  const receipt=await f.result(job);
  assert.equal(receipt.state,"failed"); assert.equal(receipt.html,null);
  assert.deepEqual(receipt.activity.checks.map(c=>[c.kind,c.status,c.code]),[["source","failed","syntax"]]);
  assert.doesNotMatch(JSON.stringify(receipt.activity),/function broken/);
});

test("a changed full-stack project receives one opportunity to run missing API and browser checks",async t=>{
  const f=await fixture(t); await f.boot();
  const job=f.job([[tool("write_files",{files:[
    {path:"index.html",content:"<h1>状态</h1>"},
    {path:"server.mjs",content:"export default async function handle(){return {status:200,body:{ok:true}}}"},
    {path:"lengchuang.json",content:'{"format":"lengchuang.web.v1","runtime":"node"}'},
  ]})],"已完成",body=>{
    assert.match(body.messages.at(-1).content,/补测.*后端接口、桌面浏览器、手机浏览器/);
    return "只确认完成";
  }]);
  await f.json("managed-handoff",job);
  const receipt=await f.result(job);
  assert.equal(receipt.state,"failed"); assert.match(receipt.text,/后端接口、桌面浏览器、手机浏览器/);
  assert.equal(receipt.activity.checks[0].status,"done");
});

test("two real agent turns compile a TSX project, edit one component and preserve both versions after restart", async t => {
  const f = await fixture(t);
  await f.boot("lc-agent");
  const original = componentProject();
  const component = "src/Counter.tsx";
  const revised = structuredClone(original);
  revised.files[component] = original.files[component].replace("增加", "记一次");

  async function generate({bundle, button, change, prompt, base}) {
    const steps = [
      {action:"expectText", target:"已记录 0"}, {action:"click", target:button},
      {action:"expectText", target:"已记录 1"}, {action:"layout"},
    ];
    const viewports = ["desktop","mobile"];
    const browser = viewports.map(viewport => tool("check_app", {mode:"browser", viewport, steps}));
    const job = f.job([[change, source, ...browser], "完成计数器检查"], {prompt, base, wantProgress:true});
    const observed = [];
    f.checks.set(job.messageId, body => {
      assert.equal(body.mode, "browser");
      assert.deepEqual(body.bundle, bundle);
      assert.deepEqual(body.steps, steps);
      observed.push(body.viewport);
      return {ok:true, code:"ok", viewport:body.viewport, passed:4, total:4};
    });
    assert.equal((await f.json("managed-handoff",job)).progress, true);
    const receipt = await f.result(job);
    assert.equal(receipt.state, "ready", receipt.text);
    assert.deepEqual(receipt.bundle, bundle);
    assert.deepEqual(observed, viewports);
    assert.deepEqual(receipt.activity.checks.map(c => [c.kind, c.viewport, c.status, c.current, c.passed]), [
      ["source", undefined, "done", true, undefined], ["browser", "desktop", "done", true, 4], ["browser", "mobile", "done", true, 4],
    ]);
    assert.notEqual(receipt.html, bundle.files["index.html"]);
    assert.ok(receipt.html.includes(button));
    assert.match(receipt.html, /max-width:24rem/);
    assert.doesNotMatch(receipt.html, /<script[^>]* src=|<link[^>]*stylesheet/);
    assert.equal((await f.json("preview")).html, receipt.html);
    return {job, receipt};
  }

  const first = await generate({bundle:original, button:"增加", base:null, prompt:"制作一个用 React 组件编写的计数器",
    change:tool("write_files", {files:Object.entries(original.files).map(([path,content]) => ({path,content}))})});
  assert.deepEqual(first.receipt.activity.events.map(e=>[e.kind,e.path,e.status]).sort(),
    Object.keys(original.files).map(path=>["write",path,"done"]).sort());
  // The production handoff supplies the original template and full source bundle.
  const base = {id:randomUUID(), html:first.receipt.bundle.files["index.html"], bundle:first.receipt.bundle};
  const second = await generate({bundle:revised, button:"记一次", base, prompt:"只把计数器组件上的增加按钮改为记一次",
    change:tool("edit_file", {path:component, old_text:"增加", new_text:"记一次"})});
  assert.deepEqual(second.receipt.activity.events.map(e=>[e.kind,e.path,e.status]), [["edit",component,"done"]]);
  assert.notEqual(first.receipt.html, second.receipt.html);
  assert.doesNotMatch(first.receipt.html, /记一次/);
  assert.doesNotMatch(second.receipt.html, /增加/);
  await f.stop();
  for (const [path, content] of Object.entries(revised.files)) {
    assert.equal(await readFile(join(f.root,"workspace",path),"utf8"), content);
  }
  await f.boot("lc-agent");
  assert.equal((await f.json("preview")).html, second.receipt.html);
  assert.deepEqual(await f.result(first.job), first.receipt);
  assert.deepEqual(await f.result(second.job), second.receipt);
  assert.equal(f.requests.length, 4);
});

test("an invalid browser scenario must be corrected before a changed page can be delivered", async t => {
  const f = await fixture(t);
  await f.boot();
  const bad = tool("check_app", {mode:"browser", viewport:"mobile", steps:[{action:"click", target:"继续"}]});
  const job = f.job([[write("<h1>可见内容</h1>"), source, screens[0], bad], "已完成", body => {
    assert.match(body.messages.at(-1).content, /手机浏览器/);
    return [screens[1]];
  }, "修正后已检查页面"]);
  const observed = [];
  f.checks.set(job.messageId, body => {
    observed.push(body.viewport);
    return {ok:true, code:"ok", viewport:body.viewport, passed:body.steps.length, total:body.steps.length};
  });
  await f.json("managed-handoff", job);
  const receipt = await f.result(job);
  assert.deepEqual(observed, ["desktop", "mobile"]);
  assert.equal(receipt.state, "ready");
  assert.equal(receipt.activity.checks.at(-1).status, "done");
});

test("lc-agent recovers automatically from a truncated or malformed tool call without blaming quota", async t => {
  const f = await fixture(t);
  await f.boot();
  let calls = 0;
  const job = f.job([
    () => {
      calls++;
      return {
        rawStream: [
          { type: "message_start", message: { role: "assistant", usage: { input_tokens: 10 } } },
          { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "bad_call", name: "write_files", input: {} } },
          { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"files\":[{\"path\":\"index.html\",\"content\":\"truncated" } },
          { type: "content_block_stop", index: 0 },
          { type: "message_delta", delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 100 } },
          { type: "message_stop" },
        ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
      };
    },
    body => {
      calls++;
      const last = body.messages.at(-1);
      assert.equal(last.role, "user");
      assert.match(JSON.stringify(last.content), /截断|拆分/);
      return [write("<h1>恢复后页面</h1>"), source, ...screens];
    },
    "已分批写入并完成检查。",
  ]);
  f.checks.set(job.messageId, body => ({ ok: true, code: "ok", viewport: body.viewport, passed: body.steps.length, total: body.steps.length }));
  await f.json("managed-handoff", job);
  const receipt = await f.result(job);
  assert.equal(calls, 2);
  assert.equal(receipt.state, "ready");
  assert.equal(receipt.html, "<h1>恢复后页面</h1>");
});
