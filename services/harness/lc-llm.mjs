import { setTimeout as delay } from "node:timers/promises";
import { embeddedInferenceCode } from "../../shared/inference-failure.mjs";
import { responsesRequest, responsesTurn } from "./lc-responses.mjs";
import { validateSourcePath } from "../../shared/web-bundle.mjs";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const invalid = (reason = "protocol", recoverable = true) =>
  Object.assign(Error("模型返回了无效或不完整的结果，请重试。"), { reason: "parse_" + reason, recoverable });
const interrupted = (reason = "stream_interrupted") => Object.assign(Error("模型连接意外中断。"), { transient: true, reason });
const maxResponseBytes = 8 * 1024 * 1024;
const byteSize = value => Buffer.byteLength(JSON.stringify(value));

export function gatewayBase(origin, projectId) {
  const url = new URL(origin);
  if (origin !== url.origin || !uuid.test(projectId) ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")))
    throw Error("无效的推理网关配置。");
  return origin + "/api/inference/" + projectId;
}

export function toolResultMessages(provider, results) {
  if (!results.length) return [];
  if (provider === "deepseek") return [{ role: "user", content: results.map(({ id, content, isError }) =>
    ({ type: "tool_result", tool_use_id: id, content, is_error: Boolean(isError) })) }];
  return results.map(({ id, content }) => ({ role: "tool", tool_call_id: id, content }));
}

const compactedGoals = new WeakMap();
const isGoal = message => message.role === "user" && typeof message.content === "string";

function toolRecords(group) {
  const [assistant, ...messages] = group;
  const replies = new Map();
  for (const message of messages) {
    if (message.role === "tool") replies.set(message.tool_call_id,message.content);
    else if (Array.isArray(message.content)) for (const b of message.content) {
      if (b.type === "tool_result") replies.set(b.tool_use_id,b.content);
    }
  }
  let calls;
  if (Array.isArray(assistant.content)) calls = assistant.content.filter(b => b.type === "tool_use");
  else {
    const chatCalls = assistant.responseOutput
      ? assistant.responseOutput.filter(item => item.type === "function_call").map(item => ({id:item.call_id, function:item}))
      : assistant.tool_calls ?? [];
    calls = chatCalls.map(c => {
      let input;
      try { input = JSON.parse(c.function.arguments); } catch { input = {}; }
      return { id:c.id, name:c.function.name, input };
    });
  }
  return calls.map(({id,name,input}) => {
    const paths = [input?.path,input?.file_path,...(Array.isArray(input?.files) ? input.files.map(f => f?.path) : [])]
      .filter(path => { try { validateSourcePath(path); return true; } catch { return false; } });
    const head = [name,...paths].join(" ");
    const result = replies.get(id);
    let detail = "";
    if (name === "check_app") detail = String(input?.mode ?? "") + " " + String(input?.viewport ?? "") + " " + String(result ?? "").slice(0,300);
    if (name === "search_files") detail = String(input?.query ?? "").slice(0,100) + " " + String(result ?? "").slice(0,200);
    return { id, paths, note:head + (detail ? " · " + detail : "") };
  });
}

function shortenResults(group, records) {
  const labels = new Map(records.map(r => [r.id,r.note]));
  const short = (value,id) => typeof value === "string" && Buffer.byteLength(value) > 1000 ?
    "已折叠较长的工具结果。" + (labels.get(id) ?? "") + "\n" + value.slice(0,160) : value;
  return [group[0], ...group.slice(1).map(m => {
    if (m.role === "tool") return {...m,content:short(m.content,m.tool_call_id)};
    if (!Array.isArray(m.content)) return m;
    return {...m,content:m.content.map(b => b.type === "tool_result" ? {...b,content:short(b.content,b.tool_use_id)} : b)};
  })];
}

// Preserve wire-level assistant/tool pairs. Signed thinking blocks are immutable.
// When a whole write payload is too large, retain the operation and its actual paths.
export function compactMessages(messages, maxBytes = 180_000, goalIndex) {
  if (byteSize(messages) <= maxBytes) return messages;
  const current = goalIndex ?? messages.findLastIndex(isGoal);
  if (!Number.isInteger(current) || !messages[current] || !isGoal(messages[current])) throw Error("缺少本轮需求。");
  const earlier = compactedGoals.get(messages[current]);
  const goal = earlier?.goal ?? messages[current];
  if (byteSize([goal]) > maxBytes) throw Error("本轮需求超出上下文预算。");
  const groups = [], initialHints = [];
  for (const message of messages.slice(current + 1)) {
    if (message.role === "assistant") groups.push([message]);
    else if (groups.length) groups.at(-1).push(message);
    else initialHints.push(message);
  }
  const records = groups.map(toolRecords);
  const kept = [];
  const room = maxBytes - byteSize([goal]);
  const reserve = Math.min(6000, Math.ceil(room / 4));
  let left = room - reserve, firstKept = groups.length;
  while (firstKept > 0) {
    const index = firstKept - 1;
    let group = groups[index];
    let size = byteSize(group) - 1;
    if (size > left) {
      group = shortenResults(group,records[index]);
      size = byteSize(group) - 1;
    }
    // Keep the most recent complete exchange if it fits alongside the goal.
    if (size > left && (index !== groups.length - 1 || size > left + reserve)) break;
    kept.unshift(...group);
    left -= size;
    firstKept--;
  }
  const previous = messages.slice(0,current).filter(isGoal).slice(-3).reverse();
  const omitted = records.slice(0,firstKept).flat().reverse();
  const paths = [...new Set(omitted.flatMap(r => r.paths))];
  // A recovery/review user message belongs to this turn, including text attached
  // to an Anthropic tool result. Retain its instruction when its exchange is folded.
  const hints = [...initialHints, ...groups.slice(0,firstKept).flat()].filter(m => m.role === "user")
    .flatMap(m => typeof m.content === "string" ? [m.content] : m.content.filter(b => b.type === "text").map(b => b.text))
    .map(h => h.startsWith(goal.content) ? h.slice(goal.content.length).trim() : h)
    .filter(Boolean).reverse();
  const notes = [
    ...[...new Set(hints)].slice(0,4).map(h => "本轮后续指示：" + h.slice(0,1200)),
    ...(earlier?.notes.filter(note => note.startsWith("本轮后续指示：")) ?? []),
    "较早的对话或工具结果已压缩。需要细节时重新读取当前源码。",
    ...(paths.length ? ["涉及文件：" + paths.slice(0,MAX_SUMMARY_FILES).join("、")] : []),
    ...omitted.slice(0,32).map(r => "已调用：" + r.note),
    ...previous.map(m => "此前需求：" + m.content.slice(0,180)),
    ...(earlier?.notes ?? []),
  ];
  const selected = [];
  const allowance = Math.min(6000,left + reserve);
  let used = Buffer.byteLength(JSON.stringify("本轮需求：\n")) - 2;
  for (const note of new Set(notes)) {
    const bytes = Buffer.byteLength(JSON.stringify(note + "\n")) - 2;
    if (used + bytes > allowance) continue;
    selected.push(note);
    used += bytes;
  }
  if (!selected.length) return [goal,...kept];
  const summary = {...goal, content:selected.join("\n") + "\n本轮需求：\n" + goal.content};
  // Repeated compaction must keep using the original requirement as its anchor.
  // This bookkeeping is private to the live process and never enters the wire history.
  compactedGoals.set(summary, { goal, notes:selected });
  return [summary,...kept];
}
const MAX_SUMMARY_FILES = 64;

function newUsage() {
  return { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null };
}

function mergeUsage(usage, data, anthropic) {
  if (!object(data)) return;
  const fields = anthropic ? [data.input_tokens, data.output_tokens, data.cache_read_input_tokens, data.cache_creation_input_tokens] :
    [data.prompt_tokens, data.completion_tokens, data.prompt_tokens_details?.cached_tokens ?? data.cached_tokens,
      data.prompt_tokens_details?.cache_write_tokens];
  for (const [index, key] of Object.keys(usage).entries()) {
    const n = fields[index];
    if (Number.isSafeInteger(n) && n >= 0) usage[key] = n;
  }
}

function stringOrEmpty(value, reason) {
  if (value == null) return "";
  if (typeof value !== "string") throw invalid(reason);
  return value;
}

function chatContent(value) {
  if (!Array.isArray(value)) return stringOrEmpty(value, "chat_content");
  return value.map(block => {
    if (!object(block) || block.type !== "text" || typeof block.text !== "string") throw invalid("chat_content");
    return block.text;
  }).join("");
}

function parseToolInput(raw) {
  try { return JSON.parse(raw); } catch { throw invalid("tool_json"); }
}

function anthropicBlock(block) {
  if (!object(block)) throw invalid("anthropic_blocks");
  switch (block.type) {
    case "text":
      return { ...block, text: stringOrEmpty(block.text, "anthropic_blocks") };
    case "thinking": {
      const { signature, ...rest } = block;
      if (signature != null && typeof signature !== "string") throw invalid("anthropic_blocks");
      return { ...rest, thinking: stringOrEmpty(block.thinking, "anthropic_blocks"), ...(signature != null && { signature }) };
    }
    case "redacted_thinking":
      if (typeof block.data === "string") return { ...block };
      break;
    case "tool_use":
      return { ...block };
  }
  throw invalid("anthropic_blocks");
}

// Only complete messages can leave the adapter. Each retry builds a fresh collector.
function normalize(assistant, stopReason, usage, anthropic) {
  if (!object(assistant) || assistant.role !== "assistant") throw invalid("missing_assistant");
  if (stopReason === "length") throw invalid("truncated_length");
  if (stopReason === "max_tokens") throw invalid("truncated_max_tokens");
  if (stopReason === "model_context_window_exceeded") throw invalid("context_limit");
  if (["refusal","content_filter","sensitive"].includes(stopReason)) throw invalid("refusal", false);
  if (!(anthropic ? ["end_turn", "tool_use", "stop_sequence"] : ["stop", "end", "tool_calls"]).includes(stopReason))
    throw invalid("stop_reason");
  let toolCalls, text, wire;
  if (anthropic) {
    if (!Array.isArray(assistant.content)) throw invalid("anthropic_blocks");
    const blocks = assistant.content.map(anthropicBlock);
    toolCalls = blocks.filter(b => b.type === "tool_use").map(({ id, name, input }) => ({ id, name, input }));
    text = blocks.filter(b => b.type === "text").map(b => b.text).join("");
    wire = { role: "assistant", content: blocks };
  } else {
    if (assistant.refusal) throw invalid("refusal", false);
    if (assistant.function_call != null) throw invalid("chat_tool_shape");
    text = chatContent(assistant.content);
    const calls = assistant.tool_calls ?? [];
    if (!Array.isArray(calls) || calls.length > 64) throw invalid("chat_tool_calls");
    toolCalls = calls.map(c => {
      if (!object(c) || c.type !== "function" || !object(c.function) || typeof c.function.arguments !== "string")
        throw invalid("chat_tool_shape");
      return { id: c.id, name: c.function.name, input: parseToolInput(c.function.arguments) };
    });
    const reasoning = stringOrEmpty(assistant.reasoning_content, "chat_reasoning");
    wire = { role: "assistant", content: assistant.content == null ? null : text,
      ...(calls.length && { tool_calls: calls.map(c => ({ id: c.id, type: "function",
        function: { name: c.function.name, arguments: c.function.arguments } })) }),
      ...(assistant.reasoning_content != null && { reasoning_content: reasoning }) };
  }
  if (toolCalls.length > 64 || toolCalls.some(c => typeof c.id !== "string" || !c.id.trim() || c.id.length > 256 ||
      typeof c.name !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(c.name) || !object(c.input)))
    throw invalid("tool_call_invalid");
  if (new Set(toolCalls.map(c => c.id)).size !== toolCalls.length) throw invalid("duplicate_tool_id");
  if ((["tool_calls", "tool_use"].includes(stopReason) && !toolCalls.length) || (!text.trim() && !toolCalls.length))
    throw invalid("empty_response");
  return { assistant: wire, toolCalls, text, usage, stopReason };
}

function checkEmbeddedError(data, isErrorEvent = false) {
  if (!object(data)) throw invalid("protocol");
  if (!isErrorEvent && !data.error && data.type !== "error") return;
  const reason = embeddedInferenceCode(data) ?? "upstream_response";
  throw Object.assign(Error("模型供应商返回了错误。"), {
    reason, inferenceCode:reason, upstreamStatus:200,
    recoverable:reason === "upstream_response",
    transient:["upstream_network","upstream_unavailable","upstream_rate_limit"].includes(reason),
  });
}

// Ignore vendor observations only when they cannot contribute content, a tool
// argument or a lifecycle transition. Unknown payload-bearing deltas still retry.
const observationFields = new Set(["type", "metadata", "metrics", "timestamp", "sequence"]);
function onlyObservation(data) {
  return object(data) && typeof data.type === "string" && Object.keys(data).every(key => observationFields.has(key));
}

function collector(protocol) {
  const anthropic = protocol === "messages";
  const responses = protocol === "responses";
  let responseTurn;
  const usage = newUsage(), slots = new Map(), active = new Set();
  let complete = false, started = false, stopReason = null, chatText = "", reasoning;
  function index(n) { if (!Number.isInteger(n) || n < 0 || n >= 128) throw invalid("block_index"); return n; }
  function stop(value) {
    if (value == null) return;
    if (typeof value !== "string" || (stopReason !== null && stopReason !== value)) throw invalid("stop_reason");
    stopReason = value;
  }
  function message(data) {
    switch (data.type) {
      case "message_start":
        if (started || data.message?.role !== "assistant" ||
            (data.message.content != null && (!Array.isArray(data.message.content) || data.message.content.length)))
          throw invalid("message_start");
        started = true;
        mergeUsage(usage, data.message.usage, true);
        break;
      case "content_block_start": {
        const i = index(data.index);
        if (!started || stopReason !== null || slots.has(i)) throw invalid("block_start");
        slots.set(i, { block: anthropicBlock(data.content_block), json: "" });
        active.add(i);
        break;
      }
      case "content_block_delta": {
        const i = index(data.index), delta = data.delta;
        if (!active.has(i)) throw invalid("delta_missing");
        if (delta == null) break;
        if (!object(delta)) throw invalid("delta_shape");
        // Compatibility bridges emit empty lifecycle and metadata deltas, sometimes
        // on a neighboring block. They carry no text, signature or tool arguments.
        if (Object.entries(delta).every(([key,value]) => key === "type" || value == null || value === "")) break;
        const slot = slots.get(i), block = slot.block;
        if (block.type === "tool_use" && delta.type === "input_json_delta")
          slot.json += stringOrEmpty(delta.partial_json, "tool_json");
        else if (block.type === "text" && delta.type === "text_delta") block.text += stringOrEmpty(delta.text, "delta_shape");
        else if (block.type === "thinking" && delta.type === "thinking_delta") block.thinking += stringOrEmpty(delta.thinking, "delta_shape");
        else if (block.type === "thinking" && delta.type === "signature_delta") {
          if (delta.signature != null) block.signature = (block.signature ?? "") + stringOrEmpty(delta.signature, "delta_shape");
        } else if (block.type === "text" && delta.type === "citations_delta") {
          if (delta.citation != null) {
            if (!object(delta.citation) || (block.citations != null && !Array.isArray(block.citations))) throw invalid("delta_shape");
            (block.citations ??= []).push(delta.citation);
          }
        } else if (!onlyObservation(delta)) throw invalid("delta_shape");
        break;
      }
      case "content_block_stop": {
        const i = index(data.index);
        if (!active.delete(i)) throw invalid("block_stop");
        const slot = slots.get(i);
        if (slot.json) slot.block.input = parseToolInput(slot.json);
        break;
      }
      case "message_delta":
        if (!started || (data.delta != null && !object(data.delta))) throw invalid("message_delta");
        stop(data.delta?.stop_reason);
        mergeUsage(usage, data.usage, true);
        break;
      case "message_stop":
        if (!started || active.size || !stopReason) throw invalid("message_stop");
        complete = true;
        break;
      default:
        if (!onlyObservation(data)) throw invalid("event_type");
    }
  }
  function chat(data) {
    mergeUsage(usage, data.usage, false);
    if (data.choices == null && (object(data.usage) || onlyObservation(data))) return;
    if (!Array.isArray(data.choices)) throw invalid("chat_choices");
    for (const choice of data.choices) {
      if (!object(choice)) throw invalid("chat_choice");
      if ((choice.index ?? 0) !== 0) continue;
      const d = choice.delta ?? {};
      if (d.refusal) throw invalid("refusal", false);
      if (d.function_call != null) throw invalid("chat_tool_shape");
      if (!object(d) || (d.role != null && d.role !== "assistant")) throw invalid("chat_delta");
      const calls = d.tool_calls ?? [];
      if (!Array.isArray(calls)) throw invalid("chat_tool_calls");
      const content = chatContent(d.content);
      const thought = stringOrEmpty(d.reasoning_content, "chat_reasoning");
      if (stopReason && (content || thought || calls.length)) throw invalid("after_stop");
      chatText += content;
      if (d.reasoning_content != null) reasoning = (reasoning ?? "") + thought;
      for (const part of calls) {
        if (!object(part) || (part.function != null && !object(part.function)) || (part.type != null && part.type !== "function"))
          throw invalid("chat_tool_shape");
        const implicit = calls.length === 1 && (slots.size === 0 || (slots.size === 1 && slots.has(0)));
        const i = index(part.index ?? (implicit ? 0 : undefined));
        const slot = slots.get(i) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
        const id = stringOrEmpty(part.id, "chat_tool_shape");
        if (id && part.index == null && slot.id && slot.id !== id) throw invalid("chat_tool_shape");
        if (id && slot.id !== id) slot.id += id;
        slot.function.name += stringOrEmpty(part.function?.name, "chat_tool_shape");
        slot.function.arguments += stringOrEmpty(part.function?.arguments, "chat_tool_shape");
        slots.set(i, slot);
      }
      stop(choice.finish_reason);
    }
  }
  return {
    frame(raw, event) {
      if (!raw) {
        if (event === "error") throw invalid("error_event");
        return;
      }
      if (raw.trim() === "[DONE]") {
        if (event === "error") throw invalid("error_event");
        if ((anthropic || responses) && !complete) throw invalid("incomplete_stream");
        complete = true;
        return;
      }
      if ((event === "ping" || event === "heartbeat") && /^(ping|heartbeat)$/i.test(raw.trim())) return;
      let data;
      try { data = JSON.parse(raw); } catch { throw invalid("frame_json"); }
      if (responses && data?.type === "error" && !data.error) checkEmbeddedError({error:data}, true);
      checkEmbeddedError(data, event === "error");
      if (["ping","heartbeat"].includes(data.type) ||
          (["ping","heartbeat"].includes(event) && !data.type && !data.choices)) return;
      if (complete) throw invalid("after_stop");
      if (responses) {
        // The terminal event carries the complete ordered output and usage. No
        // partial argument delta may execute, even if the stream then ends.
        if (data.type === "response.output_item.done" && data.item?.type === "reasoning" &&
            typeof data.item.id === "string" && typeof data.item.encrypted_content === "string") {
          slots.set(data.item.id, data.item.encrypted_content);
        } else if (["response.completed", "response.incomplete", "response.failed"].includes(data.type)) {
          const response = data.response;
          checkEmbeddedError(response);
          if (data.type !== "response." + response.status) throw invalid("stop_reason");
          // Providers may return the finished reasoning envelope on item.done
          // or response.completed. Never reuse the partial value on item.added.
          if (Array.isArray(response.output)) for (const item of response.output) {
            if (item?.type === "reasoning" && !item.encrypted_content && slots.has(item.id))
              item.encrypted_content = slots.get(item.id);
          }
          responseTurn = responsesTurn(response, invalid);
          complete = true;
        }
      } else if (anthropic) message(data); else chat(data);
    },
    finish() {
      if (!complete) throw invalid("incomplete_stream");
      if (responses) return responseTurn;
      const sorted = [...slots].sort(([a],[b]) => a-b).map(([,v]) => v);
      const assistant = anthropic ? { role: "assistant", content: sorted.map(s => s.block) } :
        { role: "assistant", content: chatText || null, tool_calls: sorted, reasoning_content: reasoning };
      return normalize(assistant, stopReason, usage, anthropic);
    },
  };
}

async function parseResponse(response, protocol) {
  const anthropic = protocol === "messages";
  const streaming = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === "text/event-stream";
  const blocks = collector(protocol), decoder = new TextDecoder("utf-8", { fatal: true });
  const pieces = [], data = [], lineParts = [];
  let event = "", lastCR = false, bytes = 0;
  function line(s) {
    if (!s) {
      blocks.frame(data.join("\n"), event);
      event = ""; data.length = 0; return;
    }
    const colon = s.indexOf(":");
    const field = colon < 0 ? s : s.slice(0, colon);
    const value = colon < 0 ? "" : s.slice(colon + 1).replace(/^ /, "");
    if (field === "data") data.push(value);
    if (field === "event") event = value;
  }
  function feed(s) {
    let start = 0;
    for (let i = 0; i < s.length; ++i) {
      const c = s[i];
      if (lastCR && c === "\n") { lastCR = false; start = i+1; continue; }
      lastCR = c === "\r";
      if (!lastCR && c !== "\n") continue;
      lineParts.push(s.slice(start, i)); line(lineParts.join("")); lineParts.length = 0;
      start = i+1;
    }
    if (start < s.length) lineParts.push(s.slice(start));
  }
  function decode(chunk) {
    try { return chunk ? decoder.decode(chunk, { stream:true }) : decoder.decode(); }
    catch { throw invalid("utf8"); }
  }
  if (!response.body) throw invalid("empty_response");
  const reader = response.body.getReader();
  let ended = false;
  try {
    while (!ended) {
      let part;
      try { part = await reader.read(); } catch { throw interrupted(); }
      ended = part.done;
      if (ended) break;
      bytes += part.value.length;
      if (bytes > maxResponseBytes) throw invalid("response_size");
      const s = decode(part.value);
      if (streaming) feed(s); else pieces.push(s);
    }
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (streaming) {
    feed(decode());
    // Some gateways omit the final SSE line break. A fully formed terminal
    // frame is still required; a partial tool payload cannot complete a turn.
    if (lineParts.length) line(lineParts.join(""));
    line("");
    return blocks.finish();
  }
  pieces.push(decode());
  let result;
  try { result = JSON.parse(pieces.join("")); } catch { throw invalid("response_json"); }
  checkEmbeddedError(result);
  if (protocol === "responses") return responsesTurn(result, invalid);
  const usage = newUsage();
  mergeUsage(usage, result.usage, anthropic);
  if (anthropic) return normalize(result, result.stop_reason, usage, true);
  if (!Array.isArray(result.choices)) throw invalid("chat_choices");
  const choice = result.choices[0];
  return normalize(choice?.message, choice?.finish_reason, usage, false);
}

const gatewayReasons = new Set([
  "platform_auth","platform_conflict","platform_request","platform_unavailable","platform_context","cancelled",
  "upstream_credentials","upstream_credit","upstream_rate_limit","upstream_unavailable","upstream_network","upstream_response","upstream_context",
]);
const protocolReasons = [
  "protocol","after_stop","anthropic_blocks","block_index","block_start","block_stop",
  "chat_choice","chat_choices","chat_content","chat_delta","chat_reasoning","chat_tool_calls","chat_tool_shape",
  "context_limit","delta_missing","delta_shape","duplicate_tool_id","empty_response","error_event","event_type","frame_json",
  "incomplete_stream","message_delta","message_start","message_stop","missing_assistant","refusal","response_json","response_size","stop_reason",
  "tool_call_invalid","tool_json","truncated_length","truncated_max_tokens","utf8",
];
const diagnosticReasons = new Set([...gatewayReasons, ...protocolReasons.map(reason => "parse_" + reason),
  "gateway_http","gateway_rate_limit","gateway_credit","transport_error","stream_interrupted"]);
export function safeModelReason(error) {
  return diagnosticReasons.has(error?.reason) ? error.reason : null;
}

const retryableReasons = new Set(["upstream_network","upstream_unavailable","upstream_rate_limit"]);
async function httpFailure(response) {
  const status = response.status;
  let payload;
  // Unknown bodies can be upstream HTML or include credentials. Only read a
  // small JSON envelope and pass through explicit, allowlisted diagnostics.
  if (response.headers.get("content-type")?.toLowerCase().includes("application/json") && response.body) {
    const parts = [];
    let size = 0;
    try {
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 8192) break;
        parts.push(chunk);
      }
      if (size <= 8192) payload = JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch { /* HTTP status remains authoritative if the error body is incomplete. */ }
  } else await response.body?.cancel();
  const code = gatewayReasons.has(payload?.inferenceCode) ? payload.inferenceCode : undefined;
  const upstream = payload?.upstreamStatus;
  const reason = code ?? (status === 429 ? "gateway_rate_limit" : status === 402 ? "gateway_credit" : "gateway_http");
  return Object.assign(Error("模型网关请求失败（HTTP " + status + "）。"), {
    status, reason, ...(code && { inferenceCode:code }),
    ...(code?.startsWith("upstream_") && (upstream === null || (Number.isInteger(upstream) && upstream >= 100 && upstream <= 599)) &&
      { upstreamStatus:upstream }),
    recoverable:code === "upstream_response" && (upstream === 200 || upstream === 400),
    transient:code ? retryableReasons.has(code) : [429,502,503].includes(status),
  });
}

export async function callModel({ origin, projectId, token, provider, model, messageId, system, messages, tools, signal,
  stream = true, maxTokens = 16_384, contextBytes = 180_000, goalIndex }) {
  signal.throwIfAborted();
  // Model selection is authorized at admission and again by the project gateway.
  // Here the provider is one path component. The model ID travels only in JSON.
  if (typeof provider !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(provider) ||
      typeof model !== "string" || !model || !model.isWellFormed() || Buffer.byteLength(model) > 200 ||
      model !== model.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(model) || !uuid.test(messageId) || !token)
    throw Error("无效的模型选择或生成轮次。");
  const anthropic = provider === "deepseek";
  const responses = provider === "openai" && /^gpt-6\.[12]-/.test(model);
  const protocol = responses ? "responses" : anthropic ? "messages" : "chat";
  const routes = {messages:"/v1/messages", responses:"/openai/v1/responses", chat:"/" + provider + "/v1/chat/completions"};
  const endpoint = gatewayBase(origin, projectId) + routes[protocol];
  const headers = { "content-type": "application/json", accept: stream ? "text/event-stream" : "application/json",
    authorization: "Bearer " + token,
    ...(anthropic ? { "x-api-key": token, "anthropic-version": "2023-06-01" } : { "x-lingchuang-turn": messageId }) };
  const anchor = messages[goalIndex ?? messages.findLastIndex(isGoal)];
  const originalGoal = compactedGoals.get(anchor)?.goal ?? anchor;
  const budget = Math.min(180_000, Math.max(contextBytes, byteSize([originalGoal])));
  const history = compactMessages(messages, budget, goalIndex);
  let payload;
  if (responses) payload = responsesRequest({model, stream, maxTokens, system, history, tools});
  else if (anthropic) payload = {
    model, stream, max_tokens:maxTokens,
    system, messages: history, lingchuang_turn: messageId,
    tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
  };
  else payload = {
    model, stream, max_tokens:maxTokens,
    messages: [{ role: "system", content: system }, ...history],
    tools: tools.map(t => ({ type: "function", function: t })), ...(stream && { stream_options: { include_usage: true } }),
  };
  const body = JSON.stringify(payload);
  for (let attempt = 0; ; ++attempt) {
    signal.throwIfAborted();
    let retryMs = 200 * (2 ** attempt);
    let response;
    try {
      response = await fetch(endpoint, { method: "POST", headers, body, signal, redirect: "error" });
      if (!response.ok) {
        const after = response.headers.get("retry-after");
        if (after && /^\d+$/.test(after)) retryMs = Math.min(3000, Math.max(retryMs, Number(after) * 1000));
        throw await httpFailure(response);
      }
      return await parseResponse(response, protocol);
    } catch (error) {
      signal.throwIfAborted();
      const failure = safeModelReason(error) ? error : response ? invalid("protocol") : interrupted("transport_error");
      if (response) failure.status = response.status;
      if (["upstream_context","platform_context","parse_context_limit"].includes(failure.reason) ||
          (failure.reason === "gateway_http" && failure.status === 413)) {
        failure.recoverable = true;
        failure.historyBytes = byteSize(history);
      }
      if (attempt >= 2 || !failure.transient) throw failure;
      await delay(retryMs, undefined, { signal });
    }
  }
}
