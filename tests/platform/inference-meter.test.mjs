import assert from "node:assert/strict";
import test from "node:test";
import { emptyUsage, measureJson, meteredStream } from "../../lib/platform/inference-meter.ts";

const encode = value => new TextEncoder().encode(value);
const frame = value => "data: " + JSON.stringify(value) + "\n\n";
const json = (value, protocol) => measureJson(encode(JSON.stringify(value)).buffer, protocol);

async function stream(text, protocol) {
  const bytes = encode(text);
  let offset = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(offset, ++offset));
    },
  });
  const records = [];
  const output = meteredStream(source, protocol, new AbortController().signal, async (success, usage) => {
    records.push({ success, usage });
  });
  assert.equal(await new Response(output).text(), text);
  assert.equal(records.length, 1);
  return records[0];
}

test("Messages preserves tool payload bytes and observes cumulative counts across split UTF-8 and CRLF", async () => {
  const events = [
    { type: "message_start", message: { usage: { input_tokens: 17, output_tokens: 0, cache_read_input_tokens: 4 } } },
    { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"title":"中文"}' } },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { input_tokens: 17, output_tokens: 5, cache_creation_input_tokens: 0 } },
    { type: "message_stop" },
  ];
  const raw = ": keepalive\r\n\r\n" + events.map(frame).join("").replaceAll("\n", "\r\n");
  assert.deepEqual(await stream(raw, "messages"), {
    success: true, usage: { inputTokens: 17, outputTokens: 5, cacheReadTokens: 4, cacheWriteTokens: 0 },
  });
});

test("OpenAI, Kimi and GLM usage may arrive after the final choice or be absent", async () => {
  const finished = frame({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  const usage = 'data: {"choices":[],\rdata: "usage":{"prompt_tokens":55,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":12}}}\r\r';
  assert.deepEqual(await stream(finished + usage + "data: [DONE]\n\n", "chat"), {
    success: true, usage: { inputTokens: 55, outputTokens: 7, cacheReadTokens: 12, cacheWriteTokens: null },
  });
  assert.deepEqual(await stream(finished + "data: [DONE]\n\n", "chat"), { success: true, usage: emptyUsage() });
  assert.equal(json({ choices: [{}], usage: { prompt_tokens: 0, cached_tokens: 3 } }, "chat").usage.cacheReadTokens, 3);
});

test("HTTP-200 provider errors, refusals and truncated streams keep only actual reported counts", async () => {
  const usage = frame({ choices: [], usage: { completion_tokens: 2, prompt_tokens: -2, cached_tokens: "9" } });
  for (const suffix of ["", "data: [DONE]", 'event: error\ndata: {"error":{"code":"failed"}}\n\ndata: [DONE]\n\n',
    frame({ choices: [{ finish_reason: "network_error" }] }) + "data: [DONE]\n\n"]) {
    assert.deepEqual(await stream(usage + suffix, "chat"), { success: false, usage: { ...emptyUsage(), outputTokens: 2 } });
  }
  const deepseek = frame({ type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 9 } }) +
    frame({ type: "message_stop" });
  assert.deepEqual(await stream(deepseek, "messages"), { success: false, usage: { ...emptyUsage(), outputTokens: 9 } });
});

test("a final complete terminal frame at EOF settles usage, while damaged or missing termination fails", async () => {
  const prefix = frame({ choices: [{ finish_reason: "stop" }], usage: { completion_tokens: 4 } });
  assert.equal((await stream("event: ping\ndata: ping\n\n" + prefix + "data: [DONE]", "chat")).success, true);
  for (const end of ["data: [DONE]", "data: [DONE]\r", "data: [DONE]\r\n"]) {
    assert.deepEqual(await stream(prefix + end, "chat"), { success: true, usage: { ...emptyUsage(), outputTokens: 4 } });
  }
  assert.equal((await stream(prefix + "data: [DON", "chat")).success, false);
  const message = frame({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } });
  assert.deepEqual(await stream(message + 'data: {"type":"message_stop"}', "messages"),
    { success: true, usage: { ...emptyUsage(), outputTokens: 4 } });
  assert.equal((await stream(message + frame({type:"message_stop"}) + "data: [DONE]", "messages")).success, true);
  assert.equal((await stream(message + 'data: {"type":"message_stop"', "messages")).success, false);
});

test("nonstream JSON records actual zero, cache and missing counters independently", () => {
  const compatible = {role:"assistant",content:[{type:"text",text:"完成"}],stop_reason:"end_turn",usage:{output_tokens:4}};
  assert.equal(json(compatible, "messages").success, true);
  assert.equal(json({...compatible, stop_reason:null}, "messages").success, false);
  assert.deepEqual(json({ type: "message", usage: { input_tokens: 0, cache_creation_input_tokens: 13 } }, "messages"),
    { success: true, finalUsage: true, usage: { ...emptyUsage(), inputTokens: 0, cacheWriteTokens: 13 } });
  assert.deepEqual(json({ error: { type: "api_error" }, usage: { prompt_tokens: 6 } }, "chat"),
    { success: false, finalUsage: false, failureCode: "upstream_unavailable", usage: { ...emptyUsage(), inputTokens: 6 } });
  assert.deepEqual(measureJson(encode('{"usage":').buffer, "messages"), { success: false, finalUsage: false, usage: emptyUsage() });
  assert.equal(json({type:"message",stop_reason:"refusal",usage:{input_tokens:2,output_tokens:3}}, "messages").finalUsage, true);
});

test("a complete stream with only provisional counters cannot be priced", async () => {
  const start = {type: "message_start", message: {usage: {input_tokens: 5, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0}}};
  const end = {type: "message_stop"};
  const final = {type: "message_delta", usage: {output_tokens: 19}};
  for (const [protocol, raw, expected] of [
    ["messages", frame(start) + frame(end), false],
    ["messages", frame(start) + frame(final) + frame(end), true],
    ["chat", frame({choices: [{delta: {content: "test"}}], usage: {prompt_tokens: 6, completion_tokens: 2}}) + "data: [DONE]\n\n", false],
    ["chat", frame({choices: [], usage: {prompt_tokens: 6, completion_tokens: 2}}) + "data: [DONE]\n\n", true],
  ]) {
    const recorded = [];
    const body = new Response(raw).body;
    const output = meteredStream(body, protocol, new AbortController().signal, async (ok, usage, finalUsage) => recorded.push([ok, finalUsage]));
    await new Response(output).text();
    assert.deepEqual(recorded, [[true, expected]]);
  }
});

test("early reader cancellation and request abortion cancel the upstream and record exactly once", async () => {
  for (const operation of ["client", "request", "upstream"]) {
    const signals = new AbortController();
    const records = [];
    let cancelled = false;
    let input;
    const source = new ReadableStream({
      start(controller) {
        input = controller;
        controller.enqueue(encode(frame({ type: "message_start", message: { usage: { input_tokens: 8 } } })));
      },
      cancel() { cancelled = true; },
    });
    const output = meteredStream(source, "messages", signals.signal, async (success, usage) => records.push({ success, usage }));
    const reader = output.getReader();
    assert.ok((await reader.read()).value);
    if (operation === "upstream") {
      input.error(new Error("fixture disconnected"));
      await assert.rejects(reader.read());
    } else if (operation === "client") {
      await reader.cancel();
      signals.abort();
    } else {
      signals.abort();
      await assert.rejects(reader.read());
    }
    assert.equal(cancelled, operation !== "upstream");
    assert.deepEqual(records, [{ success: false, usage: { ...emptyUsage(), inputTokens: 8 } }]);
  }
});

test("Responses counts inclusive cached input and reasoning output only from the terminal result", async () => {
  const usage = {input_tokens:20,input_tokens_details:{cached_tokens:4},output_tokens:8,output_tokens_details:{reasoning_tokens:6}};
  const expected = {inputTokens:20,cacheReadTokens:4,outputTokens:8,cacheWriteTokens:null};
  const prefix = frame({type:"response.created",response:{usage}});
  for (const [status, reason, success] of [["completed",null,true],["incomplete","max_output_tokens",true],
    ["incomplete","content_filter",false],["failed",null,false]]) {
    const response = {status,output:[],usage,incomplete_details:{reason}};
    assert.deepEqual(json(response,"responses"),{usage:expected,success,finalUsage:true});
    assert.deepEqual(await stream(prefix + frame({type:"response." + status,response}),"responses"),{usage:expected,success});
  }
  assert.deepEqual(await stream(prefix,"responses"),{usage:emptyUsage(),success:false});
  assert.equal(json({status:"completed",output:[]},"responses").finalUsage,false);
});
