// Responses uses ordered output items. Keep each item once in the private
// journal so encrypted reasoning and its associated calls stay in order.
export function responsesRequest({ model, stream, maxTokens, system, history, tools }) {
  return {
    model, stream, store: false, include: ["reasoning.encrypted_content"],
    instructions: system, max_output_tokens: maxTokens,
    input: history.flatMap(message => {
      if (message.role === "tool") return [{type:"function_call_output", call_id:message.tool_call_id, output:message.content}];
      if (message.responseOutput) return message.responseOutput;
      return [{role:message.role, content:message.content}];
    }),
    tools: tools.map(({name, description, parameters}) => ({type:"function", name, description, parameters, strict:false})),
  };
}

export function responsesTurn(response, invalid) {
  if (response?.status === "incomplete") {
    if (response.incomplete_details?.reason === "max_output_tokens") throw invalid("truncated_max_tokens");
    if (response.incomplete_details?.reason === "content_filter") throw invalid("refusal", false);
    throw invalid("incomplete_stream");
  }
  if (response?.status !== "completed" || !Array.isArray(response.output)) throw invalid("incomplete_stream");
  const toolCalls = [], textParts = [], seen = new Set();
  for (const item of response.output) {
    if (!item || (item.status && item.status !== "completed")) throw invalid("incomplete_stream");
    if (item.type === "function_call") {
      if (typeof item.call_id !== "string" || !item.call_id.trim() || item.call_id.length > 256 ||
          typeof item.name !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.name) ||
          typeof item.arguments !== "string" || toolCalls.length >= 64) throw invalid("tool_call_invalid");
      if (seen.has(item.call_id)) throw invalid("duplicate_tool_id");
      seen.add(item.call_id);
      let input;
      try { input = JSON.parse(item.arguments); } catch { throw invalid("tool_json"); }
      if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid("tool_call_invalid");
      toolCalls.push({id:item.call_id, name:item.name, input});
    } else if (item.type === "message") {
      if (item.role !== "assistant" || !Array.isArray(item.content)) throw invalid("missing_assistant");
      for (const block of item.content) {
        if (block?.type === "refusal") throw invalid("refusal", false);
        if (block?.type !== "output_text" || typeof block.text !== "string") throw invalid("chat_content");
        textParts.push(block.text);
      }
    } else if (item.type === "reasoning") {
      // store:false precludes resolving an id-only reasoning item on the next request.
      if (typeof item.encrypted_content !== "string" || !item.encrypted_content) throw invalid("chat_reasoning");
    } else throw invalid("protocol");
  }
  const text = textParts.join("");
  if (!toolCalls.length && !text.trim()) throw invalid("empty_response");
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const data = response.usage;
  const usage = {inputTokens:count(data?.input_tokens), outputTokens:count(data?.output_tokens),
    cacheReadTokens:count(data?.input_tokens_details?.cached_tokens), cacheWriteTokens:count(data?.input_tokens_details?.cache_write_tokens)};
  return {assistant:{role:"assistant", responseOutput:response.output}, text, toolCalls, usage, stopReason:toolCalls.length ? "tool_calls" : "stop"};
}
