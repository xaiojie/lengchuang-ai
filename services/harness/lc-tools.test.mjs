import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MAX_SOURCE_BYTES, MAX_SOURCE_FILES } from "../../shared/web-bundle.mjs";
import { executeTool, toolDefinitions } from "./lc-tools.mjs";
import { completionResult, sourceDigest } from "./source.mjs";

async function setup(t) {
  const base = await mkdtemp(join(tmpdir(),"lc-tools-")), workspace = join(base,"files");
  await mkdir(workspace); t.after(() => rm(base,{recursive:true,force:true}));
  const events = [], checks = [], plans = [];
  const ctx = {workspace,projectId:randomUUID(),messageId:randomUUID(),token:"turn-local-test-key",signal:new AbortController().signal,
    onFile:e => events.push(e), onPlan:p => plans.push(p), onCheck:(p,d) => checks.push({public:p,digest:d})};
  const call = (name,input,options={}) => executeTool(name,input,{...ctx,...options});
  const ok = async (name,input,options) => { const r=await call(name,input,options); assert.equal(r.isError,false,r.content); return r.content; };
  const bad = async (name,input,options) => { const r=await call(name,input,options); assert.equal(r.isError,true,r.content); return r.content; };
  return {ctx,workspace,base,call,ok,bad,events,checks,plans};
}
test("tools have closed schemas and only public Chinese plans reach callbacks",async t => {
  assert.deepEqual(toolDefinitions.map(t => t.name),["todo_write","list_files","search_files","read_files","write_files","write","edit_file","delete_file","check_app"]);
  assert.ok(toolDefinitions.every(t => t.parameters.additionalProperties === false));
  const {ok,bad,plans} = await setup(t);
  const todo = (content,status="in_progress") => ({content,status});
  await ok("todo_write",{todos:[todo("添加客户登记"),todo("检查手机布局","pending")]});
  assert.deepEqual(plans,[[{text:"添加客户登记",status:"active"},{text:"检查手机布局",status:"pending"}]]);
  for (const todos of [[],Array(13).fill(todo("检查")), [todo("echo nothing")],[todo("打印 api_key=abc")],[todo("读取 /etc/hosts")],
    [todo("修复","done")],[{...todo("检查"),raw:"hidden"}]]) await bad("todo_write",{todos});
  await bad("bash",{command:"ls"});
  assert.equal(plans.length,1);
});
test("batch writes, read ranges, literal and regexp search, ordered exact edits and delete operate on real source",async t => {
  const {workspace,ok,bad,events} = await setup(t);
  await writeFile(join(workspace,".lingchuang-project"),"marker");
  let changes=0;
  await ok("write_files",{files:[{path:"index.html",content:"一\n二\n三"},
    {path:"js/app.js",content:"const cost = 1;\nexport default cost;\n"}]}, {onChanged:() => ++changes});
  assert.equal(changes,1);
  assert.equal(await readFile(join(workspace,".lingchuang-project"),"utf8"),"marker");
  assert.match(await ok("list_files",{}),/^index\.html\t11 字节\t3 行\njs\/app\.js\t/);
  assert.match(await ok("list_files",{path:"js"}),/^js\/app\.js\t/);
  assert.match(await ok("read_files",{files:[{path:"index.html",start_line:2,end_line:2}]}),/\n2: 二$/);
  assert.equal(await ok("search_files",{query:"cost = 1",path:"js"}),"js/app.js:1: const cost = 1;");
  assert.match(await ok("search_files",{query:"^export\\s+default",regex:true}),/^js\/app.js:2: export/);
  assert.match(await bad("search_files",{query:"[",regex:true}),/无效/);
  await ok("edit_file",{path:"js/app.js",edits:[{old_text:"cost = 1",new_text:"cost = 2"},{old_text:"cost = 2",new_text:"cost = 3"}]});
  assert.match(await readFile(join(workspace,"js/app.js"),"utf8"),/cost = 3/);
  await bad("edit_file",{path:"js/app.js",edits:[{old_text:"cost = 3",new_text:"oops"},{old_text:"absent",new_text:"oops2"}]});
  await bad("edit_file",{path:"js/app.js",old_text:"cost",new_text:"x"});
  assert.match(await readFile(join(workspace,"js/app.js"),"utf8"),/cost = 3/);
  await ok("edit_file",{path:"index.html",old_text:"二",new_text:"$&"});
  assert.equal(await readFile(join(workspace,"index.html"),"utf8"),"一\n$&\n三");
  await ok("delete_file",{path:"js/app.js"}); await bad("delete_file",{path:"js/app.js"});
  assert.deepEqual(await readdir(workspace),[".lingchuang-project","index.html"]);
  assert.ok(events.some(e => e.kind==="edit" && e.path==="js/app.js" && e.status==="failed"));
});
test("all source operations reject links, reserved/dotted names, traversal and malformed text",async t => {
  const {workspace,base,ok,bad} = await setup(t);
  const outside=join(base,"other.html"); await writeFile(outside,"private outside");
  await ok("write",{file_path:"index.html",content:"before"});
  const paths=["../other.html","/other.html",".env","project/.secret.js","tmp/x.js","secrets.js","node_modules/hi.js","vendor/config.js","main.bin","a\\b.js"];
  for (const path of paths) {
    await bad("read_files",{files:[{path}]}); await bad("write",{file_path:path,content:"x"});
    await bad("edit_file",{path,old_text:"before",new_text:"no"}); await bad("delete_file",{path});
  }
  for (const text of ["\u0000","\ud800","\u007f",null,{}]) await bad("write",{file_path:"index.html",content:text});
  for (const kind of ["symlink","hardlink","directory-link","dangling"]) {
    const path=kind==="directory-link"?"nested/other.html":"alias.html";
    const unsafe=join(workspace,kind==="directory-link"?"nested":"alias.html");
    if (kind==="hardlink") await link(outside,unsafe);
    else await symlink(kind==="directory-link"?base:kind==="dangling"?join(base,"missing"):outside,unsafe);
    await bad("list_files",{}); await bad("search_files",{query:"private"}); await bad("read_files",{files:[{path}]});
    await bad("check_app",{mode:"source"}); await bad("write",{file_path:path,content:"changed"});
    await bad("edit_file",{path,old_text:"private outside",new_text:"no"}); await bad("delete_file",{path});
    await rm(unsafe);
  }
  assert.equal(await readFile(outside,"utf8"),"private outside");
  assert.equal(await readFile(join(workspace,"index.html"),"utf8"),"before");
});
test("oversized, conflicting, duplicate and aborted batches leave the complete old tree intact",async t => {
  const {workspace,ctx,ok,bad,call} = await setup(t);
  await ok("write",{file_path:"index.html",content:"before"});
  const change = {path:"index.html",content:"after"};
  for (const files of [[],Array(13).fill(change),[change,change],[change,{path:"bad.bin",content:"x"}],
    [change,{path:"INDEX.html",content:"a"}], [change,{path:"index.html/child.js",content:"x"}],
    [change,{path:"nested/a.js",content:"a"},{path:"Nested/b.js",content:"b"}],
    [change,{path:"max.txt",content:"中".repeat(Math.ceil(MAX_SOURCE_BYTES/3))}]]) {
    await bad("write_files",{files});
    assert.equal(await readFile(join(workspace,"index.html"),"utf8"),"before");
  }
  const abort = new AbortController();
  const writing = call("write_files",{files:[change,{path:"new.js",content:"draft"}]}, {signal:abort.signal});
  await bad("write",{file_path:"other.txt",content:"overlapping"});
  abort.abort();
  await assert.rejects(writing,{name:"AbortError"});
  assert.deepEqual(await readdir(workspace),["index.html"]);
  assert.equal(await readFile(join(workspace,"index.html"),"utf8"),"before");
  await assert.rejects(executeTool("delete_file",{path:"index.html"},{...ctx,signal:abort.signal}),{name:"AbortError"});
  await Promise.all(Array.from({length:MAX_SOURCE_FILES-1},(_,i)=>writeFile(join(workspace,"f"+i+".txt"),"")));
  await bad("write",{file_path:"one-more.txt",content:"x"});
  assert.equal((await readdir(workspace)).length,MAX_SOURCE_FILES);
});
test("regexp search has a hard deadline and supports immediate cancellation", async t => {
  const {call,bad,ok}=await setup(t);
  await ok("write",{file_path:"index.html",content:"a".repeat(100_000)+"!"});
  const at=Date.now();
  assert.match(await bad("search_files",{regex:true,query:"^(a+)+$"}),/超时/);
  assert.ok(Date.now()-at < 3500);
  const abort=new AbortController();
  const pending=call("search_files",{regex:true,query:"^(a+)+$"},{signal:abort.signal});
  abort.abort(); await assert.rejects(pending,{name:"AbortError"});
});
test("check_app calls the source/parser and turn-bound backend/browser services, keeps diagnostics private and ties all receipts to a digest",async t => {
  const {ctx,ok,bad,checks,workspace}=await setup(t);
  const files = [
    {path:"index.html",content:"<!doctype html><title>Test</title><script>let = ;</script>"},
    {path:"server.mjs",content:"export default () => ({body: {n:1}});"},
    {path:"lengchuang.json",content:JSON.stringify({format:"lengchuang.web.v1",runtime:"node",dataAccess:"visitor"})},
  ];
  await ok("write_files",{files});
  assert.match(await bad("check_app",{mode:"source"}),/JavaScript|语法/);
  assert.equal(checks[0].public.path,"index.html");
  const first = checks[0].digest;
  await ok("write",{file_path:"index.html",content:"<!doctype html><title>Test</title><h1>OK</h1>"});
  await ok("check_app",{mode:"source"});
  const snap=completionResult(workspace,""); const digest=sourceDigest(snap.html,snap.bundle);
  assert.notEqual(first,digest);assert.equal(checks[1].digest,digest);
  const received=[];
  const server=createServer(async (req,res) => {
    const chunks=[]; for await(const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    received.push({body,headers:req.headers,url:req.url});
    const failed=body.mode==="browser"?{ok:false,code:"browser",passed:0,total:1,viewport:"mobile",reason:"missing"}:
      {ok:false,code:"assertion",passed:0,total:1,actualStatus:200};
    res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({...failed,diagnostic:"private evidence",otherSecret:"secret"}));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>{server.closeAllConnections();server.close();});
  ctx.origin="http://127.0.0.1:"+server.address().port;
  const cases=[{method:"GET",path:"/api/n",expectStatus:200}],steps=[{action:"expectText",target:"OK"}];
  assert.match(await bad("check_app",{mode:"api",cases}),/private evidence/);
  assert.match(await bad("check_app",{mode:"browser",viewport:"mobile",steps}),/private evidence/);
  assert.deepEqual(received.map(r=>r.body.bundle),[snap.bundle,snap.bundle]);
  assert.deepEqual(received[0].body.cases,cases);assert.deepEqual(received[1].body.steps,steps);
  for(const {url,headers} of received) {
    assert.equal(url,"/api/inference/"+ctx.projectId+"/check"); assert.equal(headers["x-lingchuang-turn"],ctx.messageId);
    assert.equal(headers["x-lingchuang-diagnostics"],"1");assert.equal(headers.authorization,"Bearer "+ctx.token);
  }
  assert.deepEqual(checks.slice(-2),[
    {public:{kind:"api",status:"failed",code:"cases",passed:0,total:1},digest},
    {public:{kind:"browser",status:"failed",code:"browser",viewport:"mobile",passed:0,total:1,reason:"missing"},digest},
  ]);
  assert.ok(!JSON.stringify(checks).includes("private evidence"));
});

test("inventory reports UTF-8 sizes, physical line counts, and whole-project quotas for any scope", async t => {
  const {ok,bad,workspace}=await setup(t);
  await ok("write_files", {files:[
    {path:"index.html",content:"中文\r\n末行"},
    {path:"src/a.js",content:"a\n\nb\n"}, {path:"src/b.txt",content:""}, {path:"src2/outer.txt",content:"outside"},
  ]});
  await mkdir(join(workspace,"empty"));
  await writeFile(join(workspace,".lingchuang-project"),"invisible bytes");
  const footer = "项目剩余配额：60 个文件，524262 字节。";
  // 14 bytes in the non-ASCII file, 5 bytes in src/a.js and 7 outside src.
  assert.equal(await ok("list_files", {}),[
    "index.html\t14 字节\t2 行", "src/a.js\t5 字节\t3 行", "src/b.txt\t0 字节\t0 行", "src2/outer.txt\t7 字节\t1 行", footer,
  ].join("\n"));
  assert.equal(await ok("list_files",{path:"src"}),["src/a.js\t5 字节\t3 行","src/b.txt\t0 字节\t0 行",footer].join("\n"));
  assert.equal(await ok("list_files",{path:"src/b.txt"}),"src/b.txt\t0 字节\t0 行\n"+footer);
  assert.equal(await ok("list_files",{path:"empty"}),"当前范围内暂无源码。\n"+footer);
  await bad("list_files",{path:"missing"});
  assert.equal(await ok("read_files",{files:[
    {path:"src/a.js", start_line:2, end_line:3}, {path:"index.html", start_line:2}, {path:"src/b.txt"},
  ]}),"src/a.js（共 3 行，从第 2 行读取）\n2: \n3: b\n\nindex.html（共 2 行，从第 2 行读取）\n2: 末行\n\nsrc/b.txt（共 0 行，从第 1 行读取）\n");
});

test("failed literal edits locate the closest current source with bounded numbered context and never publish that context", async t => {
  const {workspace,ok,bad,events}=await setup(t);
  const path="src/billing.js";
  const lines=["// header","const rate = 2;","// invocation","function invoiceTotal(qty) {","  return qty * rate;","}","// tail"];
  await ok("write",{file_path:path,content:lines.join("\r\n")});
  const near=await bad("edit_file",{path,old_text:"function invoicesTotal(qty) {",new_text:"bad"});
  assert.match(near,/最接近的位置为第 4 行/);
  assert.deepEqual(near.split("\n").slice(1),[
    path+":3: // invocation",path+":4: function invoiceTotal(qty) {",path+":5:   return qty * rate;",
  ]);
  const ambiguous=await bad("edit_file",{path,old_text:"qty",new_text:"wrong"});
  assert.match(ambiguous,/前两处位于第 4、5 行/);
  const batch=await bad("edit_file",{path,edits:[{old_text:"// header",new_text:"inserted\nlines"},
    {old_text:"function invoicesTotal(qty) {\n  returm qty * rate;",new_text:"bad"}]});
  assert.match(batch,/第 2 项编辑/);
  assert.match(batch,/src\/billing.js:4: function invoiceTotal/);
  assert.equal(await readFile(join(workspace,path),"utf8"),lines.join("\r\n"));
  assert.ok(!JSON.stringify(events).includes("invoiceTotal"));
  await ok("write",{file_path:"empty.txt",content:""});
  assert.match(await bad("edit_file",{path:"empty.txt",old_text:"x",new_text:"y"}),/empty.txt 为空（0 行）/);
});

test("a shared line in another block does not displace a closer multiline match, and truncation keeps intact characters", async t => {
  const {ok,bad}=await setup(t);
  const source = ["function emitA() {","  return number;","}","", "function emitInvoice() {","  return number;","}"].join("\n");
  await ok("write",{file_path:"src/emit.js",content:source});
  const failed=await bad("edit_file",{path:"src/emit.js",old_text:"function emitInvoices() {\n  return number;\n}",new_text:"bad"});
  assert.match(failed,/最接近的位置为第 5 行/);
  const content = "小".repeat(30000);
  await ok("write",{file_path:"large.txt",content});
  const report=await ok("read_files",{files:[{path:"large.txt"}]});
  assert.match(report,/\n1: 小+…/u);
  assert.match(report,/截断/);
  assert.ok(!report.includes("�"));
});

test("each tool rejects malformed arguments in Chinese and keeps raw inputs private", async t => {
  const {bad,ok,events,plans,checks} = await setup(t);
  for (const {name} of toolDefinitions) {
    for (const input of [null, [], "private input", {unexpected: "private argument"}]) {
      const message = await bad(name,input);
      assert.match(message,/参数|字段/);
      assert.doesNotMatch(message,/private|unexpected/);
    }
  }
  await ok("write",{file_path:"keep.txt",content:"原文"});
  for (const [name,input] of [
    ["todo_write",{todos:[{content:[],status:"pending"}]}],
    ["list_files",{path:42}],
    ["search_files",{query:"查询",regex:"true"}],
    ["read_files",{files:[{path:"keep.txt",start_line:"1"}]}],
    ["write_files",{files:[{path:"keep.txt",content:null}]}],
    ["write",{file_path:"keep.txt",content:5}],
    ["edit_file",{path:"keep.txt",old_text:"原文",new_text:{}}],
    ["delete_file",{path:["keep.txt"]}],
    ["check_app",{mode:1}],
  ]) assert.match(await bad(name,input),/\p{Script=Han}/u);
  assert.match(await ok("read_files",{files:[{path:"keep.txt"}]}),/1: 原文/);
  assert.doesNotMatch(JSON.stringify({events,plans,checks}),/private|unexpected|原文/);
});

test("a bad file does not hide the other read ranges or echo rejected paths", async t => {
  const {workspace,ok,bad,events} = await setup(t);
  await ok("write",{file_path:"keep.txt",content:"可读"});
  await writeFile(join(workspace,"damaged.txt"),Buffer.from([0xff]));
  const report = await bad("read_files",{files:[
    {path:"missing.txt"},{path:"../private-location.html"},{path:"keep.txt"},
    {path:"damaged.txt"},{path:"keep.txt",start_line:4},
  ]});
  assert.match(report,/第 1 项[^\n]*missing.txt[^\n]*不存在/);
  assert.match(report,/第 2 项/);
  assert.match(report,/keep.txt[^\n]*\n1: 可读/);
  assert.match(report,/第 4 项[^\n]*damaged.txt[^\n]*UTF-8/);
  assert.match(report,/第 5 项[^\n]*1 行/);
  assert.doesNotMatch(report,/private-location|ENOENT|ERR_ENCODING/);
  assert.ok(!JSON.stringify(events).includes("private-location"));
  assert.deepEqual(events.filter(e => e.kind==="read" && e.status==="done").map(e => e.path),["keep.txt"]);
});

test("a committed write survives throwing activity callbacks and never announces failure or requests replay", async t => {
  const {workspace,ok,bad} = await setup(t);
  const recorded=[];
  const result=await ok("write_files",{files:[{path:"a.txt",content:"first"},{path:"b.txt",content:"second"}]},{
    onChanged:() => { throw null; },
    onFile:async event => {
      recorded.push(event);
      if(event.path==="a.txt") throw Error("private activity failure");
    },
  });
  assert.match(result,/已更新/);
  assert.match(result,/进度|记录/);
  assert.doesNotMatch(result,/private activity failure/);
  assert.deepEqual(recorded.map(e => [e.path,e.status]),[["a.txt","done"],["b.txt","done"]]);
  assert.equal(await readFile(join(workspace,"a.txt"),"utf8"),"first");
  assert.equal(await readFile(join(workspace,"b.txt"),"utf8"),"second");
  const rejected = await bad("write_files",{files:[{path:"a.txt",content:"overwrite"},{path:"../private",content:"x"}]},{
    onFile:async () => { throw undefined; },
  });
  assert.match(rejected,/第 2 项/);
  assert.doesNotMatch(rejected,/private/);
  assert.equal(await readFile(join(workspace,"a.txt"),"utf8"),"first");
});

test("unexpected exceptions and rejected activity promises produce bounded messages, and explicit abort propagates",async t => {
  const {ok,bad,call}=await setup(t);
  const plan={todos:[{content:"核对页面",status:"pending"}]};
  for (const value of [null,undefined,"private callback failure",{},Error("含有绝密数据")]) {
    const message=await bad("todo_write",plan,{onPlan:async () => {throw value;}});
    assert.match(message,/计划/);
    assert.doesNotMatch(message,/private|绝密|undefined|object Object/);
    const unreadable = new Proxy({}, { ownKeys() { throw value; } });
    const fallback = await bad("list_files",unreadable);
    assert.match(fallback,/工具/);
    assert.doesNotMatch(fallback,/private|绝密|undefined|object Object/);
  }
  await ok("write",{file_path:"index.html",content:"<!doctype html><title>test</title>"});
  const receipt=await bad("check_app",{mode:"source"},{onCheck:() => {throw "private check details";}});
  assert.match(receipt,/检查|记录/);
  assert.doesNotMatch(receipt,/private/);
  const abort=new AbortController();
  const reason=Error("cancelled by caller");
  await assert.rejects(call("todo_write",plan,{signal:abort.signal,onPlan:() => {abort.abort(reason);}}),error => error===reason);
});

test("invalid API cases stay local and a transient check failure allows a new check on the same digest", async t => {
  const {ctx,ok,bad,checks}=await setup(t);
  await ok("write_files",{files:[{path:"index.html",content:"<title>test</title>"},
    {path:"server.mjs",content:"export default () => ({body: true});"},
    {path:"lengchuang.json",content:JSON.stringify({format:"lengchuang.web.v1",runtime:"node"})}]});
  let requests=0;
  const server=createServer((req,res) => {
    ++requests;
    req.resume();
    if (requests===1) { res.destroy(); return; }
    if (requests===2) { res.writeHead(200).end('{"ok":true,"code":"ok","passed":"1","total":1}'); return; }
    res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({ok:true,code:"ok",passed:1,total:1}));
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  ctx.origin="http://127.0.0.1:"+server.address().port;
  const valid={method:"GET",path:"/api/status",expectStatus:200};
  for (const item of [null,{...valid,method:[]},{...valid,path:"/private"},{...valid,expectStatus:"200"},
    {...valid,other:"raw private"},{...valid,expect:{at:["ok"],equals:{}}}]) {
    const report=await bad("check_app",{mode:"api",cases:[item]});
    assert.match(report,/步骤|用例/);
    assert.doesNotMatch(report,/raw private|\/private/);
  }
  assert.equal(requests,0);
  for(let i=0;i<2;i++) assert.match(await bad("check_app",{mode:"api",cases:[valid]}),/服务|重试/);
  await ok("check_app",{mode:"api",cases:[valid]});
  assert.equal(requests,3);
  assert.deepEqual(checks.slice(-3).map(c => c.public.status),["failed","failed","done"]);
  assert.equal(new Set(checks.slice(-3).map(c => c.digest)).size,1);
});

test("the model can replace or remove a damaged file after a failed read without losing its neighbors", async t => {
  const {ok,bad,workspace}=await setup(t);
  await ok("write",{file_path:"keep.txt",content:"kept"});
  const damaged=join(workspace,"corrupt.txt");
  for (const bytes of [Buffer.from([0xff]),Buffer.from([0])]) {
    await writeFile(damaged,bytes);
    await bad("read_files",{files:[{path:"corrupt.txt"}]});
    await bad("edit_file",{path:"corrupt.txt",old_text:"x",new_text:"y"});
    await ok("write",{file_path:"corrupt.txt",content:"已修复"});
    assert.equal(await readFile(damaged,"utf8"),"已修复");
    await writeFile(damaged,bytes);
    await ok("delete_file",{path:"corrupt.txt"});
    assert.deepEqual(await readdir(workspace),["keep.txt"]);
    assert.equal(await readFile(join(workspace,"keep.txt"),"utf8"),"kept");
  }
});
