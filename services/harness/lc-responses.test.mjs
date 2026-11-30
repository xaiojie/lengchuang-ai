import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {callModel, compactMessages, toolResultMessages} from "./lc-llm.mjs";

const params = {
  origin:"https://gateway.test", projectId:randomUUID(), messageId:randomUUID(), token:"project-token",
  provider:"openai", model:"gpt-6.1-sol", system:"系统约束", signal:new AbortController().signal,
  messages:[{role:"user",content:"新建页面"}],
  tools:[{name:"write_files",description:"写文件",parameters:{type:"object",properties:{files:{type:"array"}}}}],
};
const functionCall = {type:"function_call",id:"fc_1",call_id:"call_1",name:"write_files",arguments:'{"files":[{"path":"index.html","content":"hello"}]}'};
const reasoning = {type:"reasoning",id:"rs_1",summary:[],encrypted_content:"opaque-from-provider"};
const commentary = {type:"message",id:"msg_1",role:"assistant",phase:"commentary",status:"completed",
  content:[{type:"output_text",text:"开始写入",annotations:[]}]};
const reply = {id:"resp_1",status:"completed",output:[reasoning,commentary,functionCall],
  usage:{input_tokens:42,output_tokens:16,input_tokens_details:{cached_tokens:20},output_tokens_details:{reasoning_tokens:7}}};
const frame = e => "event: " + e.type + "\ndata: " + JSON.stringify(e);
const sse = events => new Response(events.map(frame).join("\n\n"),{headers:{"content-type":"text/event-stream"}});

test("stateless Responses replays encrypted reasoning, assistant phase and call IDs in order", async t => {
  const requests = [];
  t.mock.method(globalThis,"fetch",async (url,{body,headers}) => {
    assert.equal(url,params.origin + "/api/inference/" + params.projectId + "/openai/v1/responses");
    assert.equal(headers["x-lingchuang-turn"],params.messageId);
    requests.push(JSON.parse(body));
    return requests.length === 1 ? sse([
      {type:"response.created",response:{status:"in_progress"}},
      {type:"response.function_call_arguments.delta",delta:'{"files":['},
      {type:"response.output_item.done",output_index:0,item:reasoning},
      {type:"response.completed",response:{...reply,output:[{...reasoning,encrypted_content:null},commentary,functionCall]}},
    ]) : Response.json({status:"completed",output:[{...commentary,phase:"final_answer",content:[{type:"output_text",text:"已完成"}]}]});
  });
  const first = await callModel(params);
  assert.deepEqual(first.toolCalls,[{id:"call_1",name:"write_files",input:JSON.parse(functionCall.arguments)}]);
  assert.equal(first.text,"开始写入");
  assert.deepEqual(first.usage,{inputTokens:42,outputTokens:16,cacheReadTokens:20,cacheWriteTokens:null});
  const messages = [...params.messages,first.assistant,...toolResultMessages("openai",[{id:"call_1",content:"已写入"}])];
  assert.equal((await callModel({...params,messages,stream:false})).text,"已完成");
  assert.deepEqual(requests[0], {
    model:params.model,stream:true,instructions:params.system,max_output_tokens:16384,store:false,include:["reasoning.encrypted_content"],
    tools:[{type:"function", ...params.tools[0],strict:false}],input:params.messages,
  });
  assert.deepEqual(requests[1].input,[...params.messages,...reply.output,{type:"function_call_output",call_id:"call_1",output:"已写入"}]);
  const oversized = structuredClone(messages);
  oversized[1].responseOutput[0].encrypted_content = "z".repeat(6000);
  const compacted = compactMessages(oversized,1024,0);
  assert.match(compacted[0].content,/index.html/);
  assert.ok(!JSON.stringify(compacted).includes("call_1"),"compaction must retain or fold the whole tool exchange");
});

test("Responses partial, refused, malformed or failed replies never execute partial calls", async t => {
  let next;
  t.mock.method(globalThis,"fetch",async () => next);
  for (const [resp, reason] of [
    [sse([{type:"response.output_item.done",item:functionCall}]),"parse_incomplete_stream"],
    [sse([{type:"response.incomplete",response:{...reply,status:"incomplete",incomplete_details:{reason:"max_output_tokens"}}}]),"parse_truncated_max_tokens"],
    [sse([{type:"response.failed",response:{status:"failed",error:{code:"invalid_api_key"}}}]),"upstream_credentials"],
    [sse([{type:"error",code:"insufficient_quota",message:"private"}]),"upstream_credit"],
    [Response.json({...reply,output:[{...functionCall,arguments:"{"}]}),"parse_tool_json"],
    [Response.json({...reply,output:[functionCall,functionCall]}),"parse_duplicate_tool_id"],
    [Response.json({...reply,output:[{...commentary,content:[{type:"refusal",refusal:"declined"}]}]}),"parse_refusal"],
  ]) {
    next = resp;
    await assert.rejects(callModel(params),{reason});
  }
});
