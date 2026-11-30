import { defaultEffort, effortOptions, type Provider, type ReasoningEffort } from "@/lib/models";
import type { InferenceProtocol } from "./inference-meter";
import { ApiError } from "./http";

function invalid(): never {
  throw new ApiError(400, "生成器只支持独立对话中的文本和本地函数工具。");
}
function obj(item: unknown): Record<string, unknown> {
  if (!item || typeof item !== "object" || Array.isArray(item)) return invalid();
  return item as Record<string, unknown>;
}
function str(value: unknown): string {
  return typeof value === "string" ? value : invalid();
}
function func(value: unknown) {
  const f = obj(value);
  if (f.type !== "function" || typeof f.name !== "string" || !/^[\w-]{1,64}$/.test(f.name)) return invalid();
  return { type:"function", name:f.name, parameters:obj(f.parameters),
    ...(typeof f.description === "string" && {description:f.description}),
    ...(typeof f.strict === "boolean" && {strict:f.strict}) };
}
function textParts(value: unknown) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return invalid();
  return value.map(part => {
    const p = obj(part);
    if (p.type !== "input_text" && p.type !== "output_text") return invalid();
    return {type:p.type, text:str(p.text), ...(p.type === "output_text" && {annotations:[]})};
  });
}
// Offline continuations may carry the provider-issued id alongside the complete
// inline item. A standalone item reference is never a valid project input.
function replayFields(i: Record<string, unknown>, prefix: string) {
  const id = i.id;
  return {
    ...(typeof id === "string" && id.startsWith(prefix + "_") && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && {id}),
    ...(i.status === "completed" && {status:i.status}),
  };
}
function selfContainedInput(value: unknown) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return invalid();
  // Some SDKs replay their own historical configuration changes. Only the
  // job snapshot controls effort for this call, including tool continuations.
  return value.filter(item => obj(item).type !== "configuration_update").map(item => {
    const i = obj(item);
    if ((!i.type || i.type === "message") && ["user","assistant","developer","system"].includes(String(i.role))) {
      return { ...(i.type === "message" && {type:"message",...replayFields(i,"msg")}), role:i.role, content:textParts(i.content),
        ...(i.role === "assistant" && (i.phase === "commentary" || i.phase === "final_answer") && {phase:i.phase}) };
    }
    if (i.type === "function_call") return {type:i.type, ...replayFields(i,"fc"), call_id:str(i.call_id), name:str(i.name), arguments:str(i.arguments)};
    if (i.type === "function_call_output") return {type:i.type, call_id:str(i.call_id), output:textParts(i.output)};
    if (i.type === "reasoning" && typeof i.encrypted_content === "string" && i.encrypted_content.length > 0)
      return {type:i.type, ...replayFields(i,"rs"), encrypted_content:i.encrypted_content,
        summary:Array.isArray(i.summary) ? i.summary.map(item => {
          const s = obj(item);
          return s.type === "summary_text" ? {type:s.type, text:str(s.text)} : invalid();
        }) : []};
    if (i.type === "additional_tools" && i.role === "developer" && Array.isArray(i.tools))
      return {type:i.type, role:i.role, tools:i.tools.map(func)};
    return invalid();
  });
}

/** Keep platform credentials scoped to stateless text and locally executed functions. */
export function responsesBody(body: Record<string, unknown>) {
  if (body.previous_response_id != null || body.conversation != null || body.background === true || body.prompt != null) return invalid();
  if (body.include !== undefined && (!Array.isArray(body.include) || body.include.some(v => v !== "reasoning.encrypted_content"))) return invalid();
  if (body.tools !== undefined && !Array.isArray(body.tools)) return invalid();
  const max = body.max_output_tokens;
  if (max !== undefined && (typeof max !== "number" || !Number.isSafeInteger(max) || max < 16 || max > 131072)) return invalid();
  let choice = body.tool_choice;
  if (choice !== undefined && !["auto","required","none"].includes(String(choice))) {
    const c = obj(choice);
    if (c.type !== "function" || typeof c.name !== "string") return invalid();
    choice = {type:"function", name:c.name};
  }
  return {
    model:body.model, input:selfContainedInput(body.input), stream:body.stream, store:false, include:["reasoning.encrypted_content"],
    ...(typeof body.instructions === "string" && {instructions:body.instructions}),
    ...(Array.isArray(body.tools) && {tools:body.tools.map(func)}),
    ...(max !== undefined && {max_output_tokens:max}), ...(choice !== undefined && {tool_choice:choice}),
    ...(typeof body.parallel_tool_calls === "boolean" && {parallel_tool_calls:body.parallel_tool_calls}),
  };
}
export function applyModelEffort(body: Record<string, unknown>, provider: Provider, model: string,
  stored: ReasoningEffort | null, protocol: InferenceProtocol) {
  const options = effortOptions(provider, model);
  if (!options.length) return;
  // A legacy DeepSeek job with no snapshot retains its original request.
  if (!stored && provider === "deepseek") return;
  const effort = stored && options.includes(stored) ? stored : defaultEffort(provider, model);
  if (protocol === "responses") body.reasoning = {effort};
  if (protocol === "messages") {
    body.thinking = {type:effort === "none" ? "disabled" : "enabled"};
    if (effort === "none") delete body.output_config;
    else body.output_config = {effort};
  }
}
