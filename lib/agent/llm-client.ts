import type { Provider, ReasoningEffort } from "@/lib/models";
import { platformKey } from "@/lib/platform/model-key";

export interface ChatToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCallItem {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type ChatMessageParam =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      reasoning_content?: string;
      tool_calls?: ToolCallItem[];
    }
  | {
      role: "tool";
      tool_call_id: string;
      content: string;
    };

export interface StreamTurnUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
}

export interface StreamTurnResult {
  content: string;
  reasoning: string;
  toolCalls: ToolCallItem[];
  usage: StreamTurnUsage;
  finishReason: string | null;
  upstreamStatus: number;
}

const ENDPOINTS: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/v1/chat/completions",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
};

function effortPayload(provider: Provider, effort?: ReasoningEffort | null): Record<string, unknown> {
  if (!effort) return {};
  if (provider === "deepseek") {
    if (effort === "none") return { thinking: { type: "disabled" } };
    return { thinking: { type: "enabled" } };
  }
  if (provider === "moonshotai") {
    if (effort === "none") return { thinking: { type: "disabled" } };
    return { thinking: { type: "enabled" } };
  }
  return {};
}

export async function streamChatCompletion(params: {
  provider: Provider;
  model: string;
  reasoningEffort?: ReasoningEffort | null;
  messages: ChatMessageParam[];
  tools: ChatToolDefinition[];
  signal?: AbortSignal;
  onReasoningDelta?: (chunk: string) => void;
  onContentDelta?: (chunk: string) => void;
}): Promise<StreamTurnResult> {
  const key = platformKey(params.provider);
  if (!key) {
    throw new Error(`平台尚未配置 ${params.provider === "deepseek" ? "DeepSeek" : "Kimi"} 模型密钥。`);
  }

  const endpoint = ENDPOINTS[params.provider];
  const baseBody: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    tools: params.tools,
    tool_choice: "auto",
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 16384,
  };

  const extra = effortPayload(params.provider, params.reasoningEffort);
  let res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ ...baseBody, ...extra }),
    signal: params.signal,
  });

  // Fallback without provider-specific thinking parameter if upstream rejects it with 400
  if (res.status === 400 && Object.keys(extra).length > 0) {
    await res.text().catch(() => "");
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(baseBody),
      signal: params.signal,
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const brief = errText.slice(0, 300).replace(/\s+/g, " ");
    throw new Error(`模型服务请求失败（HTTP ${res.status}）：${brief || res.statusText}`);
  }

  if (!res.body) {
    throw new Error("模型服务未返回流式响应体。");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  const usage: StreamTurnUsage = { inputTokens: null, outputTokens: null, cacheReadTokens: null };
  const toolCallsMap = new Map<number, ToolCallItem>();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIndex: number;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line || !line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        continue;
      }

      const rawUsage = parsed.usage as Record<string, unknown> | undefined;
      if (rawUsage && typeof rawUsage === "object") {
        if (typeof rawUsage.prompt_tokens === "number") usage.inputTokens = rawUsage.prompt_tokens;
        if (typeof rawUsage.completion_tokens === "number") usage.outputTokens = rawUsage.completion_tokens;
        const details = rawUsage.prompt_tokens_details as Record<string, unknown> | undefined;
        if (details && typeof details.cached_tokens === "number") {
          usage.cacheReadTokens = details.cached_tokens;
        } else if (typeof rawUsage.prompt_cache_hit_tokens === "number") {
          usage.cacheReadTokens = rawUsage.prompt_cache_hit_tokens;
        }
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      const choice = choices?.[0];
      if (!choice) continue;

      if (typeof choice.finish_reason === "string") {
        finishReason = choice.finish_reason;
      }

      const delta = choice.delta as Record<string, unknown> | undefined;
      if (!delta) continue;

      if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        reasoning += delta.reasoning_content;
        params.onReasoningDelta?.(delta.reasoning_content);
      }

      if (typeof delta.content === "string" && delta.content.length > 0) {
        content += delta.content;
        params.onContentDelta?.(delta.content);
      }

      const tcList = delta.tool_calls as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(tcList)) {
        for (const tc of tcList) {
          const index = typeof tc.index === "number" ? tc.index : 0;
          let existing = toolCallsMap.get(index);
          if (!existing) {
            existing = {
              id: typeof tc.id === "string" && tc.id ? tc.id : `call_${index}_${Date.now()}`,
              type: "function",
              function: { name: "", arguments: "" },
            };
            toolCallsMap.set(index, existing);
          } else if (typeof tc.id === "string" && tc.id) {
            existing.id = tc.id;
          }
          const fn = tc.function as Record<string, unknown> | undefined;
          if (fn) {
            if (typeof fn.name === "string") existing.function.name += fn.name;
            if (typeof fn.arguments === "string") existing.function.arguments += fn.arguments;
          }
        }
      }
    }
  }

  const toolCalls = Array.from(toolCallsMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);

  return {
    content,
    reasoning,
    toolCalls,
    usage,
    finishReason,
    upstreamStatus: res.status,
  };
}
