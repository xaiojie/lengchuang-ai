import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createConnection, createServer as createRelay } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { isolatedUnits } from "./isolated-units.mjs";
import { callModel, compactMessages, safeModelReason, toolResultMessages } from "./lc-llm.mjs";
import { toolDefinitions } from "./lc-tools.mjs";

const projectId = randomUUID(), messageId = randomUUID();
const unitToken = "a".repeat(64);
const token = createHmac("sha256",unitToken).update("lingchuang-inference/v1").digest("hex");
const providers = { deepseek:"deepseek-flash", openai:"gpt-4.1-mini", moonshotai:"kimi-k2.5", zai:"glm-4.7" };
const frame = d => "data: " + (typeof d === "string" ? d : JSON.stringify(d)) + "\r\n\r\n";
const chunk = (delta,finish_reason=null) => ({ choices:[{ index:0,delta,finish_reason }] });
const chatJson = { choices:[{ message:{role:"assistant",content:"已完成"},finish_reason:"stop" }] };
const request = (origin,provider="deepseek",options={}) => callModel({ origin,provider,model:providers[provider],
  projectId,messageId,token,system:"系统约束",messages:[{role:"user",content:"生成页面"}],tools:toolDefinitions,
  signal:AbortSignal.timeout(12_000),...options });

async function serve(t, handler) {
  const server = createServer(async (req,res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    await handler(req,res,JSON.parse(Buffer.concat(parts).toString()));
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

const calls = ["read_files","write"].map((name,i) => ({
  id:"tool_" + i, name, input:i ? {file_path:"index.html",content:"测试"} : {files:[{path:"app.js"}]},
}));
const answerBlocks = [{type:"thinking",thinking:"审阅",signature:"签名"}, {type:"redacted_thinking",data:"opaque"},
  {type:"text",text:"准备修改"}, ...calls.map(c => ({type:"tool_use",...c}))];
function anthropicFrames() {
  const out = [{type:"message_start",message:{role:"assistant",usage:{input_tokens:42,cache_read_input_tokens:12}}}];
  for (const [index,block] of answerBlocks.entries()) {
    const initial = {...block}, deltas = [];
    if (block.type === "thinking") {
      initial.thinking = ""; initial.signature = "";
      deltas.push({type:"thinking_delta",thinking:"审阅"},{type:"signature_delta",signature:"签"},{type:"signature_delta",signature:"名"});
    } else if (block.type === "text") { initial.text = ""; deltas.push({type:"text_delta",text:"准备修改"}); }
    else if (block.type === "tool_use") {
      initial.input = {};
      const args = JSON.stringify(block.input);
      deltas.push({type:"input_json_delta",partial_json:args.slice(0,5)},{type:"input_json_delta",partial_json:args.slice(5)});
    }
    out.push({type:"content_block_start",index,content_block:initial},
      ...deltas.map(delta => ({type:"content_block_delta",index,delta})),{type:"content_block_stop",index});
  }
  return [...out,{type:"message_delta",delta:{stop_reason:"tool_use"},usage:{output_tokens:17}},{type:"message_stop"}].map(frame).join("");
}
test("Anthropic stream and JSON preserve signed blocks, multibyte text, multiple calls and result ordering", async t => {
  for (const stream of [true,false]) {
    const seen = [];
    const origin = await serve(t,(req,res,body) => {
      seen.push({headers:req.headers,path:req.url,body});
      if (stream) {
        const utf8 = Buffer.from(anthropicFrames());
        const split = utf8.indexOf(Buffer.from("审阅")) + 1;
        res.writeHead(200,{"content-type":"text/event-stream; charset=utf-8"});
        res.write(utf8.subarray(0,split)); res.end(utf8.subarray(split));
      } else res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({
        type:"message", role:"assistant", content:answerBlocks, stop_reason:"tool_use", usage:{input_tokens:42,output_tokens:17,cache_read_input_tokens:12},
      }));
    });
    const result = await request(origin,"deepseek",{stream});
    assert.deepEqual(result.toolCalls,calls);
    assert.deepEqual(result.assistant.content,answerBlocks);
    assert.equal(result.text,"准备修改");
    assert.deepEqual(result.usage,{inputTokens:42,outputTokens:17,cacheReadTokens:12,cacheWriteTokens:null});
    const answers = toolResultMessages("deepseek",calls.map((c,i) => ({id:c.id,content:"实际工具结果"+i,isError:Boolean(i)})));
    const messages = [{role:"user",content:"生成页面"},result.assistant,...answers];
    await request(origin,"deepseek",{messages,stream});
    assert.deepEqual(seen[1].body.messages,messages);
    assert.deepEqual(answers[0].content.map(c => c.tool_use_id),calls.map(c => c.id));
    assert.equal(answers[0].content.at(-1).is_error,true);
    assert.equal(seen[0].path,"/api/inference/"+projectId+"/v1/messages");
    assert.equal(seen[0].body.lingchuang_turn,messageId);
    assert.equal(seen[0].headers["x-api-key"],token);
    assert.equal(seen[0].headers["anthropic-version"],"2023-06-01");
    assert.deepEqual(seen[0].body.tools[0].input_schema,toolDefinitions[0].parameters);
  }
});

test("catalog and custom gateway models route through the real isolated unit proxy; JSON and interleaved streams round-trip", async t => {
  const seen = [];
  const tool_calls = calls.map(c => ({id:c.id,type:"function",function:{name:c.name,arguments:JSON.stringify(c.input)}}));
  const upstream = await serve(t,(req,res,body) => {
    seen.push({path:req.url,headers:req.headers,body});
    if (req.url.endsWith("/v1/messages")) return res.writeHead(200,{"content-type":"text/event-stream"}).end(anthropicFrames());
    if (req.url.endsWith("/openai/v1/responses")) return res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({
      status:"completed", output:[{type:"message", role:"assistant", content:[{type:"output_text",text:"已接通"}]}],
    }));
    const usage = {prompt_tokens:31,completion_tokens:7,prompt_tokens_details:{cached_tokens:5}};
    if (!body.stream) return res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({
      choices:[{message:{role:"assistant",content:null,tool_calls,reasoning_content:"思考"},finish_reason:"tool_calls"}],usage,
    }));
    const frames = [chunk({reasoning_content:"思考"})];
    for (const [index,c] of tool_calls.entries()) frames.push(chunk({tool_calls:[{index,...c,function:{ ...c.function,arguments:c.function.arguments.slice(0,3) }}]}));
    for (const [index,c] of [...tool_calls.entries()].reverse()) frames.push(chunk({tool_calls:[{index,function:{arguments:c.function.arguments.slice(3)}}]}));
    frames.push(chunk({},"tool_calls"),{choices:[],usage});
    res.writeHead(200,{"content-type":"text/event-stream"}).end(frames.map(frame).join("")+frame("[DONE]"));
  });
  const dir = await mkdtemp(join(tmpdir(),"lc-g-")); t.after(() => rm(dir,{recursive:true,force:true}));
  // A short socket pathname also works on macOS.
  const shortPath = process.platform === "darwin" ? await mkdtemp("/tmp/lc-g-") : dir;
  if (shortPath !== dir) t.after(() => rm(shortPath,{recursive:true,force:true}));
  await mkdir(join(shortPath,projectId,"gate"),{recursive:true});
  const old = process.env.LC_SITE_ORIGIN; process.env.LC_SITE_ORIGIN = upstream;
  const units = isolatedUnits(shortPath,upstream,() => unitToken);
  if (old === undefined) delete process.env.LC_SITE_ORIGIN; else process.env.LC_SITE_ORIGIN = old;
  await units.attach(projectId); t.after(() => units.detach(projectId));
  const relay = createRelay(client => {
    const outbound = createConnection(join(shortPath,projectId,"gate","inference.sock"));
    client.on("error",() => outbound.destroy()); outbound.on("error",() => client.destroy());
    client.on("close",() => outbound.destroy()); outbound.on("close",() => client.destroy());
    client.pipe(outbound).pipe(client);
  });
  relay.listen(0,"127.0.0.1"); await once(relay,"listening"); t.after(() => relay.close());
  const origin = "http://127.0.0.1:" + relay.address().port;
  for (const model of ["gpt-6.2-sol","gpt-6.2-astra","gpt-6.1-sol","gpt-6.1-terra"]) {
    const result = await request(origin,"openai",{model});
    assert.equal(result.text,"已接通");
    assert.equal(seen.at(-1).path,"/api/inference/"+projectId+"/openai/v1/responses");
    assert.equal(seen.at(-1).headers["x-lingchuang-turn"],messageId);
  }
  for (const model of ["deepseek-flash","deepseek-v4-pro"]) {
    const result = await request(origin,"deepseek",{model});
    assert.deepEqual(result.assistant.content,answerBlocks);
    const {path,headers,body} = seen.at(-1);
    assert.equal(path,"/api/inference/"+projectId+"/v1/messages");
    assert.equal(headers["x-api-key"],token);
    assert.equal(headers.authorization,"Bearer "+token);
    assert.equal(headers["anthropic-version"],"2023-06-01");
    assert.equal(body.model,model);
    assert.equal(body.lingchuang_turn,messageId);
  }
  for (const provider of ["openai","moonshotai","zai","custom-gateway.v2"]) for (const stream of [true,false]) {
    const model = providers[provider] ?? "publisher/qwen-code:free";
    const result = await request(origin,provider,{stream,model});
    assert.deepEqual(result.toolCalls,calls);
    assert.deepEqual(result.assistant,{ role:"assistant",content:null,tool_calls,reasoning_content:"思考" });
    assert.deepEqual(result.usage,{inputTokens:31,outputTokens:7,cacheReadTokens:5,cacheWriteTokens:null});
    const returned = toolResultMessages(provider,calls.map(c => ({id:c.id,content:"运行结果"})));
    const messages = [{role:"user",content:"继续"},result.assistant,...returned];
    await request(origin,provider,{stream,model,messages});
    const {path,headers,body} = seen.at(-1);
    assert.equal(path,"/api/inference/"+projectId+"/"+provider+"/v1/chat/completions");
    assert.equal(headers["x-lingchuang-turn"],messageId); assert.equal(headers.authorization,"Bearer "+token);
    assert.deepEqual(body.messages,[{role:"system",content:"系统约束"},...messages]);
    assert.deepEqual(returned.map(c => c.tool_call_id),calls.map(c => c.id));
    assert.equal(body.model,model);
    assert.equal(body.stream_options?.include_usage,stream || undefined);
  }
});

test("HTTP and transport retries are bounded and discard interrupted tool arguments",async t => {
  for (const status of [400,401,402,403,404,409,413,500,504,429,502,503]) {
    let attempts=0;
    const origin=await serve(t,(_req,res) => {
      if (++attempts === 1) return res.writeHead(status).end("sensitive upstream message");
      res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(chatJson));
    });
    if ([429,502,503].includes(status)) { assert.equal((await request(origin,"openai")).text,"已完成"); assert.equal(attempts,2); }
    else {
      await assert.rejects(request(origin,"openai"),e => e.status===status && !e.message.includes("sensitive"));
      assert.equal(attempts,1);
    }
  }
  let attempts=0;
  const dropped=await serve(t,(_req,res) => {
    if (++attempts === 1) return res.destroy();
    if (attempts === 2) {
      res.writeHead(200,{"content-type":"text/event-stream"}).write(
        frame(chunk({tool_calls:[{index:0,id:"stale",function:{name:"write",arguments:"{"}}]})));
      return setTimeout(() => res.destroy(),10);
    }
    res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(chatJson));
  });
  const result = await request(dropped,"openai"); assert.equal(attempts,3); assert.deepEqual(result.toolCalls,[]);
  let limited=0;
  const persistent=await serve(t,(_req,res) => { ++limited; res.writeHead(429).end(); });
  await assert.rejects(request(persistent,"openai"),{status:429}); assert.equal(limited,3);
});
test("cancellation aborts an in-flight stream and a scheduled retry",async t => {
  for (const status of [200,503]) {
    const abort = new AbortController(); let seen=0;
    const origin = await serve(t,(_req,res) => {
      ++seen;
      if (status === 503) res.writeHead(503).end();
      else res.writeHead(200,{"content-type":"text/event-stream"}).write(frame(chunk({content:"未完成"})));
      setTimeout(() => abort.abort(),20);
    });
    await assert.rejects(request(origin,"openai",{signal:abort.signal}),{name:"AbortError"});
    await wait(250); assert.equal(seen,1);
  }
});
test("reject protocol errors, incomplete and duplicate tool calls without executing any",async t => {
  for (const body of [
    {choices:[{message:{role:"assistant",content:"截断"},finish_reason:"length"}]},
    {choices:[{message:{role:"assistant",tool_calls:[{id:"1",type:"function",function:{name:"write",arguments:"{"}}]},finish_reason:"tool_calls"}]},
    {choices:[{message:{role:"assistant",tool_calls:[1,2].map(() => ({id:"1",type:"function",function:{name:"write",arguments:"{}"}}))},finish_reason:"tool_calls"}]},
    {error:{message:"secret"}},
  ]) {
    let count=0;
    const origin=await serve(t,(_req,res) => { ++count; res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(body)); });
    await assert.rejects(request(origin,"openai"),e => e.status === 200 && safeModelReason(e) !== null); assert.equal(count,1);
  }
  await assert.rejects(request("http://127.0.0.1:1","openai",{messageId:"missing"}),/轮次/);
  await assert.rejects(request("http://127.0.0.1:1","openai",{model:""}),/模型/);
  await assert.rejects(request("http://example.invalid","openai"),/网关/);
});
test("compression keeps the current requirement and recent complete signed tool exchanges within budget",() => {
  for (const provider of ["deepseek","moonshotai"]) {
    const history = [{role:"user",content:"历史需求"},{role:"assistant",content:"旧答复"},{role:"user",content:"最新目标"}];
    for (let n=0;n<8;++n) {
      const id = String(n), assistant = provider === "deepseek" ? {role:"assistant",content:[
        {type:"thinking",thinking:"想法",signature:"opaque"},{type:"tool_use",id,name:"write",input:{n}},
      ]} : {role:"assistant",content:null,reasoning_content:"私有推理",tool_calls:[{id,type:"function",function:{name:"write",arguments:"{}"}}]};
      history.push(assistant,...toolResultMessages(provider,[{id,content:"读".repeat(300)}]));
    }
    const compact=compactMessages(history,3000);
    assert.ok(Buffer.byteLength(JSON.stringify(compact)) <= 3000);
    assert.ok(compact[0].content.includes("最新目标"));
    assert.deepEqual(compact.slice(-2),history.slice(-2));
    assert.equal((compact.length-1)%2,0);
    assert.ok(compact.length < history.length);
  }
});

test("compressed context preserves private file inventory, recent check conclusions and signed calls with shortened read results", () => {
  const messages = [{role:"user",content:"修复项目的移动布局"}];
  function exchange(name,input,result,id) {
    const blocks = [{type:"thinking",thinking:"考虑布局",signature:"signature-"+id},{type:"tool_use",name,input,id}];
    messages.push({role:"assistant",content:blocks},...toolResultMessages("deepseek",[{id,content:result}]));
  }
  // Put an oversized immutable assistant payload near the end, forcing all older work into the summary.
  exchange("check_app",{mode:"browser",viewport:"mobile"},"手机浏览器 · 第 2/3 步。页面横向溢出。","check");
  exchange("search_files",{query:"min-width"},"src/styles.css:7: .old { min-width: 800px; }","find");
  exchange("write_files",{files:[{path:"src/styles.css",content:"x".repeat(4000)},{path:"index.html",content:"a"}]},"已更新","write");
  exchange("read_files",{files:[{path:"src/styles.css"}]},"x".repeat(9000),"read");
  const trimmed = compactMessages(messages,2100);
  assert.ok(Buffer.byteLength(JSON.stringify(trimmed)) <= 2100);
  for (const label of ["修复项目的移动布局","write_files","src/styles.css","index.html","min-width","check_app","页面横向溢出"])
    assert.ok(trimmed[0].content.includes(label),label);
  assert.deepEqual(trimmed.at(-2),messages.at(-2));
  assert.equal(trimmed.at(-1).content[0].tool_use_id,"read");
  assert.match(trimmed.at(-1).content[0].content,/折叠/);
  assert.equal(messages.at(-1).content[0].content.length,9000);
});

test("custom provider and model validation rejects unsafe route components before the gateway", async t => {
  let requests=0;
  const origin=await serve(t,(_req,res) => { ++requests; res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(chatJson)); });
  for (const provider of ["", ".", "..", "bad/v2", "%2fescape", "p?url", "a#fragment", "https://outside.example", "a\\b", "x".repeat(65), ["p"]])
    await assert.rejects(request(origin,provider,{model:"local/model"}), /模型/);
  for (const model of ["", " x", "x\npermission", "m".repeat(201), "层".repeat(67), {id:"a"}])
    await assert.rejects(request(origin,"custom",{model}), /模型/);
  assert.equal(requests,0);
});

test("four providers accept no-op deltas and a complete terminal SSE frame at EOF", async t => {
  for (const provider of Object.keys(providers)) {
    const anthropic = provider === "deepseek";
    for (const ending of ["", "\n", "\r"]) {
      const keepalive = ": keep-alive\r\n\r\nevent: ping\ndata: ping\n\n" + frame({type:"ping"});
      const events = anthropic ? [
        {type:"message_start",message:{role:"assistant"}},
        {type:"content_block_start",index:0,content_block:{type:"thinking",thinking:null,signature:null}},
        {type:"content_block_delta",index:0,delta:{type:"thinking_delta",thinking:null}},
        {type:"content_block_delta",index:0,delta:{type:"signature_delta",signature:null}},
        {type:"content_block_stop",index:0},
        {type:"content_block_start",index:1,content_block:{type:"text",text:null}},
        {type:"content_block_delta",index:1,delta:{}},
        {type:"content_block_delta",index:1,delta:{type:"signature_delta",signature:null}},
        {type:"content_block_delta",index:1,delta:{type:"citations_delta",citation:null}},
        {type:"content_block_delta",index:1,delta:{type:"vendor_trace_delta",metadata:{latency:3}}},
        {type:"content_block_delta",index:1,delta:{type:"text_delta",text:"回执"}},
        {type:"content_block_stop",index:1}, {type:"message_delta",delta:{stop_reason:"end_turn"}},
      ] : [chunk({role:"assistant",content:null,reasoning_content:null,tool_calls:null}),chunk(null),
        chunk({content:[{type:"text",text:"回执"}]}),chunk({},"stop"),{choices:[],usage:{completion_tokens:9}}];
      const terminal = anthropic ? '{"type":"message_stop"}' + (ending === "\r" ? "\n\ndata: [DONE]" : "") : "[DONE]";
      const origin = await serve(t,(_req,res) => res.writeHead(200,{"content-type":"text/event-stream"}).end(
        keepalive + frame({type:"vendor_progress",metadata:{sequence:3}}) + events.map(frame).join("") + "data: " + terminal + ending));
      const result = await request(origin,provider);
      assert.equal(result.text,"回执");
      if (anthropic) assert.deepEqual(result.assistant.content[0],{type:"thinking",thinking:""});
      else assert.equal(result.usage.outputTokens,9);
    }
  }
});

test("protocol diagnostics are recoverable, bounded and carry the received HTTP status", async t => {
  const sensitive = "arbitrary-private-provider-supplied-value";
  const json = value => ["application/json",JSON.stringify(value)];
  const chat = (message,finish_reason = "stop") => json({choices:[{message:{role:"assistant",...message},finish_reason}]});
  const message = (content,stop_reason) => json({role:"assistant",content,stop_reason});
  const sse = (...events) => ["text/event-stream",events.map(frame).join("")];
  const start = {type:"message_start",message:{role:"assistant"}};
  const partial = chunk({tool_calls:[{index:0,id:"discard",type:"function",function:{name:"write",arguments:'{"content":"incomplete'}}]});
  const cases = [
    ["deepseek", ...message([{type:"thinking",thinking:"private",signature:"opaque"}], "end_turn"), "empty_response"],
    ["deepseek", ...message([{type:"text",text:"partial"}], "max_tokens"), "truncated_max_tokens"],
    ["deepseek", ...message([{type:"tool_use",id:"1",name:"write",input:null}],"tool_use"), "tool_call_invalid"],
    ["deepseek", ...message([{type:"text",text:"partial"}],sensitive), "stop_reason"],
    ["deepseek", ...sse(start,{type:"content_block_start",index:0,content_block:{type:sensitive}}), "anthropic_blocks"],
    ["deepseek", ...sse(start,{type:"content_block_start",index:0,content_block:{type:"text"}},
      {type:"content_block_delta",index:0,delta:{type:sensitive,payload:"unrecognized data"}}), "delta_shape"],
    ["deepseek", ...sse(start,{type:"content_block_start",index:0,content_block:{type:"tool_use",id:"1",name:"write",input:{}}},
      {type:"content_block_delta",index:0,delta:{type:"input_json_delta",partial_json:"{"}},{type:"content_block_stop",index:0},
      {type:"message_delta",delta:{stop_reason:"tool_use"}},{type:"message_stop"}), "tool_json"],
    ["openai", ...chat({content:" \n "}), "empty_response"],
    ["openai", ...chat({reasoning_content:"thought",content:null}), "empty_response"],
    ["openai", ...chat({content:"partial"},"length"), "truncated_length"],
    ["moonshotai", ...chat({tool_calls:[null]},"tool_calls"), "chat_tool_shape"],
    ["moonshotai", ...chat({tool_calls:[{type:"function",function:{arguments:"{"}}]},"tool_calls"), "tool_json"],
    ["zai", ...sse(partial,chunk({},"tool_calls"),"[DONE]"), "tool_json"],
    ["zai", ...sse(partial,chunk({},"length"),"[DONE]"), "truncated_length"],
    ["zai", ...sse(chunk({},"stop"),chunk({content:"late"}),"[DONE]"), "after_stop"],
    ["zai", ...sse(chunk({tool_calls:{}})), "chat_tool_calls"],
    ["openai", ...sse({choices:[null]}), "chat_choice"],
    ["openai", ...sse({choices:{}}), "chat_choices"],
    ["openai", ...sse(chunk({content:{unexpected:true}})), "chat_content"],
    ["openai", ...sse(chunk({tool_calls:[{index:0,id:{},function:{}}]})), "chat_tool_shape"],
    ["openai", "application/json", Buffer.from([0xf0,0x9f]), "utf8"],
    ["deepseek", "text/event-stream", Buffer.from([0xf0,0x9f,0x20]), "utf8"],
    ["openai", "application/json", "x".repeat(8*1024*1024+1), "response_size"],
    ["openai", "text/event-stream", "data: {incomplete", "frame_json"],
  ];
  const unclassified = await serve(t,(_req,res) => res.writeHead(200,{"content-type":"text/event-stream"}).end(
    "event: error\ndata: " + JSON.stringify({error:{message:sensitive}}) + "\n\n"));
  await assert.rejects(request(unclassified,"deepseek"),{reason:"upstream_response",status:200,recoverable:true});
  for (const [provider,contentType,body,reason] of cases) {
    let attempts = 0;
    const origin = await serve(t,(_req,res) => {
      ++attempts;
      res.writeHead(200,{"content-type":contentType}).end(body);
    });
    await assert.rejects(request(origin,provider),e => {
      assert.equal(safeModelReason(e),"parse_"+reason);
      assert.equal(e.status,200);
      assert.equal(e.recoverable,true);
      assert.ok(!e.message.includes(sensitive));
      return true;
    });
    assert.equal(attempts,1);
  }
  assert.equal(safeModelReason({reason:"parse_"+sensitive}),null);
});

test("gateway envelopes and supplier error events distinguish platform, supplier and transport failures", async t => {
  const cases = [
    [403,{inferenceCode:"platform_auth"},"platform_auth",1],
    [409,{inferenceCode:"platform_conflict"},"platform_conflict",1],
    [503,{inferenceCode:"platform_unavailable"},"platform_unavailable",1],
    [403,{inferenceCode:"upstream_credentials",upstreamStatus:403},"upstream_credentials",1],
    [502,{inferenceCode:"upstream_response",upstreamStatus:200},"upstream_response",1],
    [502,{inferenceCode:"upstream_network",upstreamStatus:null},"upstream_network",3],
    [429,{inferenceCode:"upstream_rate_limit",upstreamStatus:429},"upstream_rate_limit",3],
    [401,{inferenceCode:"private-arbitrary-code",upstreamStatus:403},"gateway_http",1],
    [403,{inferenceCode:"upstream_credentials",padding:"x".repeat(8200)},"gateway_http",1],
    [200,{error:{type:"insufficient_quota"}},"upstream_credit",1],
  ];
  for (const [status,body,reason,attempts] of cases) {
    let count = 0;
    const origin = await serve(t,(_req,res) => {
      ++count;
      res.writeHead(status,{"content-type":"application/json"}).end(JSON.stringify({...body,error:body.error ?? "private message"}));
    });
    await assert.rejects(request(origin,"openai"),e => {
      assert.equal(safeModelReason(e),reason);
      assert.equal(e.status,status);
      if (reason === "gateway_http") assert.equal(e.upstreamStatus,undefined);
      if (reason === "upstream_response") assert.equal(e.recoverable,true);
      assert.ok(!e.message.includes("private"));
      return true;
    });
    assert.equal(count,attempts);
  }
  const error = {type:"error",error:{type:"authentication_error",message:"private"}};
  const errorEvent = await serve(t,(_req,res) => res.writeHead(200,{"content-type":"text/event-stream"}).end(
    "event: error\ndata: "+JSON.stringify(error)));
  await assert.rejects(request(errorEvent),{status:200,reason:"upstream_credentials"});
  let count = 0;
  const cut = await serve(t,(_req,res) => {
    ++count;
    res.writeHead(200,{"content-type":"text/event-stream"}).end(frame(chunk({content:"partial"})));
  });
  await assert.rejects(request(cut,"moonshotai"),{status:200,reason:"parse_incomplete_stream",recoverable:true});
  assert.equal(count,1);
  const reset = await serve(t,(_req,res) => res.destroy());
  await assert.rejects(request(reset,"openai"),e => e.reason === "transport_error" && e.status === undefined);
});

test("an oversized signed exchange folds as a whole without dropping this turn's original goal or recovery guidance", () => {
  for (const provider of Object.keys(providers)) {
    const anth = provider === "deepseek";
    const goal = "实际需求：请保留所有客户资料。";
    const oldHint = "上次工具返回不完整，请分两次写入。", latestHint = "请复核最终的移动版。";
    const history = [{role:"user",content:"上一个已归档需求"},{role:"assistant",content:"已完成"},{role:"user",content:goal}];
    const exchange = (id,thinking) => {
      const input = {file_path:id+".js"};
      const assistant = anth ? {role:"assistant",content:[{type:"thinking",thinking,signature:"signature-"+id},
        {type:"tool_use",id,name:"read_file",input}]} : {role:"assistant",content:null,reasoning_content:thinking,
        tool_calls:[{type:"function",id,function:{name:"read_file",arguments:JSON.stringify(input)}}]};
      history.push(assistant,...toolResultMessages(provider,[{id,content:"result-"+id}]));
    };
    exchange("large","private-thinking".repeat(9000));
    history.push({role:"user",content:oldHint});
    exchange("more","private-thinking".repeat(9000));
    if (anth) history.at(-1).content.push({type:"text",text:latestHint});
    else history.push({role:"user",content:latestHint});
    exchange("recent","recent-reasoning");
    const snapshot = structuredClone(history);
    const compact = compactMessages(history,2400,2);
    for (const needle of [goal,oldHint,latestHint,"large.js","more.js"]) assert.ok(compact[0].content.includes(needle),needle);
    assert.deepEqual(compact.slice(1),history.slice(-2));
    assert.ok(!JSON.stringify(compact).includes("private-thinking"));
    assert.deepEqual(history,snapshot);
    assert.ok(Buffer.byteLength(JSON.stringify(compact)) <= 2400);
  }
});

test("a context rejection supplies wire size for a smaller retry that preserves the whole current goal", async t => {
  const seen = [];
  const goal = "本轮要做的事情。".repeat(80);
  const messages = [{role:"user",content:"旧任务"},{role:"assistant",content:"已归档"},{role:"user",content:goal}];
  const previous = {role:"assistant",content:null,reasoning_content:"large".repeat(1200),
    tool_calls:[{id:"call",type:"function",function:{name:"read_file",arguments:'{"file_path":"a.js"}'}}]};
  messages.push(previous,...toolResultMessages("openai",[{id:"call",content:"read"}]));
  const origin = await serve(t,(_req,res,body) => {
    seen.push(body);
    if (seen.length === 1) return res.writeHead(400,{"content-type":"application/json"}).end(
      JSON.stringify({inferenceCode:"upstream_context",upstreamStatus:400}));
    res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(chatJson));
  });
  await assert.rejects(request(origin,"openai",{messages,goalIndex:2}),e => e.reason === "upstream_context" &&
    e.recoverable && e.status === 400 && e.historyBytes === Buffer.byteLength(JSON.stringify(messages)));
  const answer = await request(origin,"openai",{messages,goalIndex:2,contextBytes:64,maxTokens:1024,stream:false});
  assert.equal(answer.text,"已完成");
  assert.deepEqual(seen[1].messages,[{role:"system",content:"系统约束"},{role:"user",content:goal}]);
  assert.equal(seen[1].max_tokens,1024);
  assert.deepEqual(seen[0].messages.slice(1),messages);
});

test("repeated compaction keeps one goal anchor and earlier diagnostic context", () => {
  const goal = {role:"user",content:"一致的原始任务"};
  const oversized = id => [{role:"assistant",content:[
    {type:"thinking",thinking:"private".repeat(1200),signature:"opaque"},
    {type:"tool_use",name:"read_file",id,input:{file_path:id+".html"}}]},
    ...toolResultMessages("deepseek",[{id,content:"read"}])];
  let history = [goal,...oversized("first"),{role:"user",content:"必须检查手机宽度。"}];
  for (let turn = 0; turn < 8; turn++) {
    history = compactMessages([...history,...oversized("turn_"+turn)],1600,0);
    assert.ok(Buffer.byteLength(JSON.stringify(history)) <= 1600);
    assert.equal(history[0].content.split("本轮需求：").length-1,1);
    assert.equal(history[0].content.split(goal.content).length-1,1);
    assert.ok(history[0].content.includes("必须检查手机宽度。"));
  }
});
