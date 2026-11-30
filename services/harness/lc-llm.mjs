import { setTimeout as delay } from "node:timers/promises";
import { validateSourcePath } from "../../shared/web-bundle.mjs";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const invalid = (reason = "protocol", recoverable = false) =>
  Object.assign(Error("模型返回了无效或不完整的结果，请重试。"), { reason: "parse_" + reason, recoverable });
const interrupted = () => Object.assign(Error("模型连接意外中断。"), { transient: true, reason: "stream_interrupted" });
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
  else calls = (assistant.tool_calls ?? []).map(c => {
    let input;
    try { input = JSON.parse(c.function.arguments); } catch { input = {}; }
    return { id:c.id, name:c.function.name, input };
  });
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
  return [group[0], ...group.slice(1).map(m => m.role === "tool" ? {...m,content:short(m.content,m.tool_call_id)} :
    {...m,content:m.content.map(b => ({...b,content:short(b.content,b.tool_use_id)}))})];
}

// Preserve wire-level assistant/tool pairs. Signed thinking blocks are immutable.
// When a whole write payload is too large, retain the operation and its actual paths.
export function compactMessages(messages, maxBytes = 180_000) {
  if (byteSize(messages) <= maxBytes) return messages;
  const current = messages.findLastIndex(isGoal);
  if (current < 0) throw Error("缺少本轮需求。");
  const goal = messages[current];
  if (byteSize([goal]) > maxBytes) throw Error("本轮需求超出上下文预算。");
  const groups = [];
  for (const message of messages.slice(current + 1)) {
    if (message.role === "assistant") groups.push([message]);
    else if (groups.length) groups.at(-1).push(message);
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
    if (size > left) break;
    kept.unshift(...group);
    left -= size;
    firstKept--;
  }
  const previous = messages.slice(0,current).filter(isGoal).slice(-3).reverse();
  const omitted = records.slice(0,firstKept).flat().reverse();
  const paths = [...new Set(omitted.flatMap(r => r.paths))];
  const notes = [
    "较早的对话或工具结果已压缩。需要细节时重新读取当前源码。",
    ...(paths.length ? ["涉及文件：" + paths.slice(0,MAX_SUMMARY_FILES).join("、")] : []),
    ...omitted.slice(0,32).map(r => "已调用：" + r.note),
    ...previous.map(m => "此前需求：" + m.content.slice(0,180)),
  ];
  let header = "";
  for (const note of notes) {
    const next = header + note + "\n";
    const trial = {...goal,content:next + "本轮需求：\n" + goal.content};
    if (byteSize(trial) - byteSize(goal) <= left + reserve) header = next;
  }
  return [header ? {...goal,content:header + "本轮需求：\n" + goal.content} : goal, ...kept];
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

// Only complete messages can leave the adapter. Each retry builds a fresh collector.
function normalize(assistant, stopReason, usage, anthropic) {
  if (!assistant || assistant.role !== "assistant") throw invalid("missing_assistant");
  const truncated = anthropic ? stopReason === "max_tokens" : stopReason === "length";
  if (truncated) throw invalid("truncated_" + stopReason, true);
  if (!(anthropic ? ["end_turn", "tool_use", "stop_sequence"] : ["stop", "end", "tool_calls"]).includes(stopReason))
    throw invalid("stop_reason_" + String(stopReason));
  let toolCalls, text, wire;
  if (anthropic) {
    if (!Array.isArray(assistant.content) || !assistant.content.every(block => {
      if (!object(block)) return false;
      if (block.type === "text") return typeof block.text === "string";
      if (block.type === "thinking") return typeof block.thinking === "string" &&
        (block.signature == null || typeof block.signature === "string");
      if (block.type === "redacted_thinking") return typeof block.data === "string";
      return block.type === "tool_use";
    })) throw invalid("anthropic_blocks");
    const blocks = assistant.content.map(block => block.type === "thinking" && block.signature === null
      ? { type: "thinking", thinking: block.thinking } : block);
    toolCalls = blocks.filter(b => b.type === "tool_use").map(({ id, name, input }) => ({ id, name, input }));
    text = blocks.filter(b => b.type === "text").map(b => b.text).join("");
    wire = { role: "assistant", content: blocks };
  } else {
    if (assistant.content != null && typeof assistant.content !== "string") throw invalid("chat_content");
    if (assistant.tool_calls != null && !Array.isArray(assistant.tool_calls)) throw invalid("chat_tool_calls");
    const calls = assistant.tool_calls ?? [];
    toolCalls = calls.map(c => {
      if (c.type !== "function" || typeof c.function?.arguments !== "string") throw invalid("chat_tool_shape");
      let input;
      try { input = JSON.parse(c.function.arguments); } catch { throw invalid("tool_json", true); }
      return { id: c.id, name: c.function.name, input };
    });
    text = assistant.content ?? "";
    wire = { role: "assistant", content: assistant.content ?? null,
      ...(calls.length && { tool_calls: calls.map(c => ({ id: c.id, type: "function",
        function: { name: c.function.name, arguments: c.function.arguments } })) }),
      ...(typeof assistant.reasoning_content === "string" && { reasoning_content: assistant.reasoning_content }) };
  }
  if (toolCalls.length > 64 || toolCalls.some(c => typeof c.id !== "string" || !c.id || c.id.length > 256 ||
      typeof c.name !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(c.name) || !object(c.input)))
    throw invalid("tool_call_invalid", true);
  if (new Set(toolCalls.map(c => c.id)).size !== toolCalls.length) throw invalid("duplicate_tool_id");
  if ((["tool_calls", "tool_use"].includes(stopReason) && !toolCalls.length) || (!text && !toolCalls.length))
    throw invalid("empty_response", true);
  return { assistant: wire, toolCalls, text, usage, stopReason };
}

function collector(anthropic) {
  const usage = newUsage(), slots = new Map(), active = new Set();
  let complete = false, started = false, stopReason = null, chatText = "", reasoning;
  function index(n) { if (!Number.isInteger(n) || n < 0 || n >= 128) throw invalid(); return n; }
  function message(data) {
    switch (data.type) {
      case "message_start":
        if (started || data.message?.role !== "assistant") throw invalid();
        started = true;
        mergeUsage(usage, data.message.usage, true);
        break;
      case "content_block_start": {
        const i = index(data.index), block = data.content_block;
        if (!started || slots.has(i) || !object(block) || !["text","tool_use","thinking","redacted_thinking"].includes(block.type))
          throw invalid("block_start_" + String(block?.type));
        const normalized = { ...block };
        if (normalized.type === "text" && normalized.text == null) normalized.text = "";
        if (normalized.type === "thinking" && normalized.thinking == null) normalized.thinking = "";
        slots.set(i, { block: normalized, json: "" }); active.add(i);
        break;
      }
      case "content_block_delta": {
        const i = index(data.index), delta = data.delta;
        if (!active.has(i) || !object(delta)) throw invalid("delta_missing");
        const slot = slots.get(i), block = slot.block;
        if (block.type === "tool_use" && delta.type === "input_json_delta" && typeof delta.partial_json === "string")
          slot.json += delta.partial_json;
        else if (block.type === "text" && delta.type === "text_delta" && typeof delta.text === "string") block.text = (block.text ?? "") + delta.text;
        else if (block.type === "thinking" && delta.type === "thinking_delta" && typeof delta.thinking === "string") block.thinking = (block.thinking ?? "") + delta.thinking;
        else if (block.type === "thinking" && delta.type === "signature_delta" && typeof delta.signature === "string")
          block.signature = (block.signature ?? "") + delta.signature;
        else throw invalid("delta_" + block.type + "_" + String(delta.type));
        break;
      }
      case "content_block_stop": {
        const i = index(data.index);
        if (!active.delete(i)) throw invalid("block_stop");
        const slot = slots.get(i);
        if (slot.json) { try { slot.block.input = JSON.parse(slot.json); } catch { throw invalid("tool_json", true); } }
        break;
      }
      case "message_delta":
        if (data.delta?.stop_reason) stopReason = data.delta.stop_reason;
        mergeUsage(usage, data.usage, true);
        break;
      case "message_stop":
        if (!started || active.size || !stopReason) throw invalid();
        complete = true;
        break;
    }
  }
  function chat(data) {
    mergeUsage(usage, data.usage, false);
    for (const choice of data.choices ?? []) {
      if ((choice.index ?? 0) !== 0) continue;
      if (choice.finish_reason) stopReason = choice.finish_reason;
      const d = choice.delta ?? {};
      if (typeof d.content === "string") chatText += d.content;
      if (typeof d.reasoning_content === "string") reasoning = (reasoning ?? "") + d.reasoning_content;
      for (const part of d.tool_calls ?? []) {
        const i = index(part.index);
        const slot = slots.get(i) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
        if (part.type && part.type !== "function") throw invalid();
        if (part.id) slot.id += part.id;
        if (part.function?.name) slot.function.name += part.function.name;
        if (part.function?.arguments) slot.function.arguments += part.function.arguments;
        slots.set(i, slot);
      }
    }
  }
  return {
    frame(raw, event) {
      if (event === "error") throw invalid();
      if (!raw) return;
      if (!anthropic && raw.trim() === "[DONE]") { complete = true; return; }
      let data;
      try { data = JSON.parse(raw); } catch { throw invalid(); }
      if (!object(data) || data.error || data.type === "error" || (complete && data.type !== "ping")) throw invalid();
      if (anthropic) message(data); else chat(data);
    },
    finish() {
      if (!complete) throw interrupted();
      const sorted = [...slots].sort(([a],[b]) => a-b).map(([,v]) => v);
      const assistant = anthropic ? { role: "assistant", content: sorted.map(s => s.block) } :
        { role: "assistant", content: chatText || null, tool_calls: sorted, reasoning_content: reasoning };
      return normalize(assistant, stopReason, usage, anthropic);
    },
  };
}

async function parseResponse(response, anthropic) {
  const streaming = /^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") || "");
  const blocks = collector(anthropic), decoder = new TextDecoder("utf-8", { fatal: true });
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
  if (!response.body) throw invalid();
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxResponseBytes) throw invalid();
    const s = decoder.decode(chunk, { stream: true });
    if (streaming) feed(s); else pieces.push(s);
  }
  if (streaming) { feed(decoder.decode()); return blocks.finish(); }
  pieces.push(decoder.decode());
  let result;
  try { result = JSON.parse(pieces.join("")); } catch { throw invalid(); }
  if (!object(result) || result.error) throw invalid();
  const usage = newUsage();
  mergeUsage(usage, result.usage, anthropic);
  const choice = result.choices?.[0];
  return anthropic ? normalize(result, result.stop_reason, usage, true) : normalize(choice?.message, choice?.finish_reason, usage, false);
}

const transientCodes = new Set(["EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);
export async function callModel({ origin, projectId, token, provider, model, messageId, system, messages, tools, signal,
  stream = true, maxTokens = 16_384 }) {
  signal.throwIfAborted();
  // Model selection is authorized at admission and again by the project gateway.
  // Here the provider is one path component. The model ID travels only in JSON.
  if (typeof provider !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(provider) ||
      typeof model !== "string" || !model || !model.isWellFormed() || Buffer.byteLength(model) > 200 ||
      model !== model.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(model) || !uuid.test(messageId) || !token)
    throw Error("无效的模型选择或生成轮次。");
  const anthropic = provider === "deepseek";
  const endpoint = gatewayBase(origin, projectId) + (anthropic ? "/v1/messages" : "/" + provider + "/v1/chat/completions");
  const headers = { "content-type": "application/json", accept: stream ? "text/event-stream" : "application/json",
    authorization: "Bearer " + token,
    ...(anthropic ? { "x-api-key": token, "anthropic-version": "2023-06-01" } : { "x-lingchuang-turn": messageId }) };
  const history = compactMessages(messages);
  const body = JSON.stringify({ model, stream, max_tokens: maxTokens, ...(anthropic ? {
    system, messages: history, lingchuang_turn: messageId,
    tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })),
  } : {
    messages: [{ role: "system", content: system }, ...history],
    tools: tools.map(t => ({ type: "function", function: t })), ...(stream && { stream_options: { include_usage: true } }),
  }) });
  for (let attempt = 0; ; ++attempt) {
    signal.throwIfAborted();
    let retryMs = 200 * (2 ** attempt);
    try {
      const response = await fetch(endpoint, { method: "POST", headers, body, signal, redirect: "error" });
      if (!response.ok) {
        await response.body?.cancel();
        const after = response.headers.get("retry-after");
        if (after && /^\d+$/.test(after)) retryMs = Math.min(3000, Math.max(retryMs, Number(after) * 1000));
        throw Object.assign(Error("模型网关请求失败（HTTP " + response.status + "）。"), {
          status: response.status, transient: [429,502,503].includes(response.status),
        });
      }
      return await parseResponse(response, anthropic);
    } catch (error) {
      signal.throwIfAborted();
      if (attempt >= 2 || !(error.transient || transientCodes.has(error.cause?.code ?? error.code))) throw error;
      await delay(retryMs, undefined, { signal });
    }
  }
}
