import { getDb } from "@/db";
import type { Provider, ReasoningEffort } from "@/lib/models";
import { resolveProviderRuntime } from "@/lib/platform/commercial-config";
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

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMessageParam =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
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

export function supportsNativeVision(provider: string, model: string): boolean {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  const key = `${p}/${m}`;
  if (key === "deepseek/deepseek-flash") return true;
  if (p === "moonshotai" && /^kimi-k(2\.7|3)/i.test(m)) return true;
  if (p === "zhipu" && /(4v|5v|vision|vl)/i.test(m)) return true;
  if (p === "anthropic" || /claude-(3|4|sonnet|opus|haiku)/i.test(m)) return true;
  if (p === "gemini" || /gemini-(1\.5|2|3)/i.test(m)) return true;
  if (p === "openai" && /(gpt-4o|gpt-4\.1|gpt-5|o3|o4)/i.test(m)) return true;
  if (/(qwen.*vl|vision|omni)/i.test(m)) return true;
  return false;
}

/**
 * Only DeepSeek / Kimi / Zhipu thinking models expect `reasoning_content` echoed back
 * on assistant tool-call turns; OpenAI / Gemini / Anthropic / many relays reject unknown fields.
 */
export function providerAcceptsReasoningHistory(provider: string, model: string): boolean {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p === "deepseek" || m.includes("deepseek")) return true;
  if (p === "moonshotai" || m.startsWith("kimi-")) return true;
  if (p === "zhipu" || m.startsWith("glm-")) return true;
  return false;
}

const VISION_BRIDGE_CANDIDATES: Array<{ provider: Provider; model: string; disableThinking?: boolean }> = [
  { provider: "deepseek", model: "deepseek-flash", disableThinking: true },
  { provider: "moonshotai", model: "kimi-k3.1-pro", disableThinking: true },
  { provider: "moonshotai", model: "kimi-k2.7-code-highspeed" },
];

/**
 * Extracts a structured UI/layout/color/copy specification from uploaded images using
 * a native vision model, so text-only coding models (e.g. deepseek-v4-pro, glm-5.3-flash)
 * can faithfully reproduce uploaded mockups and screenshots.
 */
export async function analyzeImagesWithVisionBridge(
  images: Array<{ name: string; dataUrl: string }>,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!images.length) return null;
  const promptText = [
    "你是资深前端 UI 视觉分析师。用户上传了以下参考图片/截图，并附带需求：",
    `「${userPrompt.slice(0, 600)}」`,
    `图片列表：${images.map((img, i) => `图${i + 1}: ${img.name}`).join("、")}。`,
    "请按开发可直接落地的精度，用中文简洁列出每张图的：",
    "1. 整体风格、主背景色/卡片色/强调色（给出接近的 HEX 色值）；",
    "2. 页面分区与布局结构（导航、首屏、栅格列数、侧栏/弹窗等）；",
    "3. 关键文字标题、按钮文案、数据字段与视觉细节（圆角、阴影、图标、图表类型）。",
    "直接输出结构化要点，控制在 700 字以内。",
  ].join("\n");

  const content: ChatContentPart[] = [
    { type: "text", text: promptText },
    ...images.map((img) => ({ type: "image_url" as const, image_url: { url: img.dataUrl } })),
  ];

  for (const candidate of VISION_BRIDGE_CANDIDATES) {
    if (signal?.aborted) return null;
    const runtime = await resolveProviderRuntime(getDb(), candidate.provider).catch(() => null);
    if (runtime && !runtime.enabled) continue;
    const key = runtime?.apiKey || platformKey(candidate.provider);
    const endpoint = runtime?.baseUrl || ENDPOINTS[candidate.provider];
    if (!key || !endpoint) continue;

    try {
      const body: Record<string, unknown> = {
        model: candidate.model,
        max_tokens: 1500,
        messages: [{ role: "user", content }],
      };
      if (candidate.disableThinking) {
        body.thinking = { type: "disabled" };
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    } catch {
      // Try next vision bridge candidate
    }
  }
  return null;
}

function hasMultimodalContent(messages: ChatMessageParam[]): boolean {
  return messages.some((m) => m.role === "user" && Array.isArray(m.content));
}

function downgradeMultimodalMessages(messages: ChatMessageParam[]): ChatMessageParam[] {
  return messages.map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    const textParts: string[] = [];
    let imageCount = 0;
    for (const part of m.content) {
      if (part.type === "text") textParts.push(part.text);
      else if (part.type === "image_url") imageCount++;
    }
    const suffix =
      imageCount > 0
        ? `\n\n[系统说明：当前所选模型暂不支持直接视觉识图（已自动降级为纯文本模式）。上述 ${imageCount} 张用户上传的图片已保存到工作区 public/uploads/，你仍可在网页中直接通过 ./uploads/... 引用它们，并依据用户的文字描述完成界面与功能开发。]`
        : "";
    return { role: "user", content: `${textParts.join("\n")}${suffix}`.trim() };
  });
}

function sanitizeOpenAiMessages(
  messages: ChatMessageParam[],
  keepReasoning: boolean,
): ChatMessageParam[] {
  // Retain reasoning_content only inside the active user turn's tool chain when the provider expects it.
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  return messages.map((msg, idx) => {
    if (msg.role !== "assistant") return msg;
    const retain = keepReasoning && idx > lastUserIdx && Boolean(msg.reasoning_content);
    if (!retain && msg.reasoning_content !== undefined) {
      const { reasoning_content: _omit, ...rest } = msg;
      void _omit;
      return rest;
    }
    return msg;
  });
}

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

const ENDPOINTS: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1/chat/completions",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
};

function isOpenAiReasoningModel(provider: string, model: string): boolean {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p !== "openai" && !/^(o1|o3|o4|gpt-5|codex)/i.test(m)) return false;
  return /^(o1|o3|o4|gpt-5|codex)/i.test(m) || m.includes("-codex");
}

function maxTokenTiersFor(provider: string, model: string): number[] {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p === "deepseek" || p === "moonshotai" || m.includes("deepseek") || m.startsWith("kimi-")) {
    return [32768, 16384, 8192];
  }
  if (p === "anthropic" || m.includes("claude")) {
    return [16384, 8192, 4096];
  }
  if (isOpenAiReasoningModel(p, m)) {
    return [32768, 16384, 8192];
  }
  return [16384, 8192, 4096];
}

function effortPayload(provider: Provider, model: string, effort?: ReasoningEffort | null): Record<string, unknown> {
  if (!effort) return {};
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p === "deepseek" || p === "moonshotai" || p === "zhipu" || p === "doubao") {
    if (effort === "none") return { thinking: { type: "disabled" } };
    return { thinking: { type: "enabled" } };
  }
  if (isOpenAiReasoningModel(p, m) || p === "openai") {
    if (effort === "none") return {};
    const mapped = effort === "xhigh" || effort === "max" ? "high" : effort;
    return { reasoning_effort: mapped };
  }
  if (p === "qwen" || m.startsWith("qwen")) {
    return { enable_thinking: effort !== "none" };
  }
  return {};
}

function parseResetDelayMs(res: Response, errBody: string, attempt: number): number {
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) return Math.min(65_000, Math.ceil(secs * 1000) + 500);
  }
  const resetHeader =
    res.headers.get("x-ratelimit-reset-requests") ||
    res.headers.get("x-ratelimit-reset") ||
    res.headers.get("ratelimit-reset");
  if (resetHeader) {
    const trimmed = resetHeader.trim();
    const secMatch = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
    if (secMatch) {
      return Math.min(65_000, Math.ceil(Number(secMatch[1]) * 1000) + 500);
    }
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      const deltaMs = num > 1_000_000_000 ? num * 1000 - Date.now() : num * 1000;
      if (deltaMs > 0) return Math.min(65_000, Math.ceil(deltaMs) + 500);
    }
  }
  if (/rpm|requests per minute/i.test(errBody)) {
    return Math.min(35_000, 18_000 + attempt * 4_000);
  }
  return Math.min(20_000, 3_000 * Math.pow(2, attempt));
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("任务已取消。"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function buildAnthropicPayload(params: {
  model: string;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  maxTokens: number;
  reasoningEffort?: ReasoningEffort | null;
  useThinking: boolean;
  allowMultimodal: boolean;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const rawTurns: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = [];
  const sourceMsgs = params.allowMultimodal ? params.messages : downgradeMultimodalMessages(params.messages);

  for (const msg of sourceMsgs) {
    if (msg.role === "system") {
      if (msg.content.trim()) systemParts.push(msg.content.trim());
      continue;
    }
    if (msg.role === "user") {
      const blocks: Array<Record<string, unknown>> = [];
      if (typeof msg.content === "string") {
        if (msg.content) blocks.push({ type: "text", text: msg.content });
      } else {
        for (const part of msg.content) {
          if (part.type === "text") {
            blocks.push({ type: "text", text: part.text });
          } else if (part.type === "image_url") {
            const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(part.image_url.url);
            if (match) {
              blocks.push({
                type: "image",
                source: { type: "base64", media_type: match[1], data: match[2] },
              });
            }
          }
        }
      }
      if (blocks.length) rawTurns.push({ role: "user", content: blocks });
      continue;
    }
    if (msg.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) blocks.push({ type: "text", text: msg.content });
      if (msg.tool_calls?.length) {
        for (const call of msg.tool_calls) {
          let parsedInput: Record<string, unknown> = {};
          try {
            parsedInput = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
          } catch {
            parsedInput = {};
          }
          blocks.push({
            type: "tool_use",
            id: call.id,
            name: call.function.name,
            input: parsedInput,
          });
        }
      }
      if (blocks.length) rawTurns.push({ role: "assistant", content: blocks });
      continue;
    }
    if (msg.role === "tool") {
      rawTurns.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: msg.tool_call_id,
            content: msg.content || "(空)",
          },
        ],
      });
    }
  }

  const merged: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = [];
  for (const turn of rawTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content.push(...turn.content);
    } else {
      merged.push(turn);
    }
  }

  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.maxTokens,
    stream: true,
    messages: merged,
  };
  if (systemParts.length) {
    body.system = systemParts.join("\n\n");
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
  }
  if (params.useThinking && params.reasoningEffort && params.reasoningEffort !== "none") {
    const budget =
      params.reasoningEffort === "low"
        ? 2048
        : params.reasoningEffort === "medium"
          ? 4096
          : 6144;
    if (params.maxTokens > budget + 1024) {
      body.thinking = { type: "enabled", budget_tokens: budget };
    }
  }
  return body;
}

async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (parsed: Record<string, unknown>) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const STREAM_IDLE_MS = 180_000;

  const readNextChunk = async () => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void reader.cancel().catch(() => {});
            reject(new Error("模型流式响应超过 180 秒无新数据，已自动断开。"));
          }, STREAM_IDLE_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  while (true) {
    const { done, value } = await readNextChunk();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIndex: number;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line || !line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        onEvent(JSON.parse(payload) as Record<string, unknown>);
      } catch {
        // ignore partial/malformed SSE chunk
      }
    }
  }
}

async function streamAnthropicCompletion(params: {
  endpoint: string;
  apiKey: string;
  model: string;
  reasoningEffort?: ReasoningEffort | null;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  signal?: AbortSignal;
  onReasoningDelta?: (chunk: string) => void;
  onContentDelta?: (chunk: string) => void;
  onToolDelta?: (toolName: string) => void;
  onRetryWait?: (info: { status: number; attempt: number; delayMs: number; reason?: string }) => void;
}): Promise<StreamTurnResult> {
  const maxTokenTiers = maxTokenTiersFor("anthropic", params.model);
  let maxTokenIdx = 0;
  let useThinking = Boolean(params.reasoningEffort && params.reasoningEffort !== "none");
  let allowMultimodal = hasMultimodalContent(params.messages);
  let res!: Response;
  const MAX_RETRIES = 5;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) throw new Error("任务已取消。");
    const body = buildAnthropicPayload({
      model: params.model,
      messages: params.messages,
      tools: params.tools,
      maxTokens: maxTokenTiers[maxTokenIdx],
      reasoningEffort: params.reasoningEffort,
      useThinking,
      allowMultimodal,
    });
    res = await fetch(params.endpoint, {
      method: "POST",
      headers: {
        "x-api-key": params.apiKey,
        Authorization: `Bearer ${params.apiKey}`,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if ((res.status === 400 || res.status === 422) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (allowMultimodal && /image|vision|media_type|multimodal/i.test(errBody)) {
        allowMultimodal = false;
        continue;
      }
      if (/max_tokens/i.test(errBody) && maxTokenIdx < maxTokenTiers.length - 1) {
        maxTokenIdx++;
        continue;
      }
      if (useThinking) {
        useThinking = false;
        continue;
      }
      throw new Error(`Anthropic 模型请求失败（HTTP ${res.status}）：${errBody.slice(0, 300).replace(/\s+/g, " ")}`);
    }

    if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      const backoffMs = parseResetDelayMs(res, errBody, attempt);
      params.onRetryWait?.({ status: res.status, attempt: attempt + 1, delayMs: backoffMs, reason: `HTTP ${res.status}` });
      await waitWithAbort(backoffMs, params.signal);
      continue;
    }
    break;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Anthropic 模型请求失败（HTTP ${res.status}）：${errText.slice(0, 300).replace(/\s+/g, " ") || res.statusText}`);
  }
  if (!res.body) throw new Error("模型服务未返回流式响应体。");

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  const usage: StreamTurnUsage = { inputTokens: null, outputTokens: null, cacheReadTokens: null };
  const toolBlocks = new Map<number, ToolCallItem>();

  await readSseStream(res.body, (parsed) => {
    const evtType = String(parsed.type || "");
    if (evtType === "message_start") {
      const msg = parsed.message as { usage?: { input_tokens?: number; cache_read_input_tokens?: number } } | undefined;
      if (typeof msg?.usage?.input_tokens === "number") usage.inputTokens = msg.usage.input_tokens;
      if (typeof msg?.usage?.cache_read_input_tokens === "number") {
        usage.cacheReadTokens = msg.usage.cache_read_input_tokens;
      }
    } else if (evtType === "message_delta") {
      const delta = parsed.delta as { stop_reason?: string } | undefined;
      if (delta?.stop_reason) {
        finishReason = delta.stop_reason === "max_tokens" ? "length" : delta.stop_reason;
      }
      const u = parsed.usage as { output_tokens?: number } | undefined;
      if (typeof u?.output_tokens === "number") usage.outputTokens = u.output_tokens;
    } else if (evtType === "content_block_start") {
      const blockIdx = typeof parsed.index === "number" ? parsed.index : toolBlocks.size;
      const block = parsed.content_block as { type?: string; id?: string; name?: string } | undefined;
      if (block?.type === "tool_use") {
        const item: ToolCallItem = {
          id: block.id || `toolu_${blockIdx}_${Date.now()}`,
          type: "function",
          function: { name: block.name || "", arguments: "" },
        };
        toolBlocks.set(blockIdx, item);
        if (item.function.name) params.onToolDelta?.(item.function.name);
      }
    } else if (evtType === "content_block_delta") {
      const blockIdx = typeof parsed.index === "number" ? parsed.index : 0;
      const delta = parsed.delta as { type?: string; text?: string; thinking?: string; partial_json?: string } | undefined;
      if (!delta) return;
      if (delta.type === "thinking_delta" && typeof delta.thinking === "string" && delta.thinking) {
        reasoning += delta.thinking;
        params.onReasoningDelta?.(delta.thinking);
      } else if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
        content += delta.text;
        params.onContentDelta?.(delta.text);
      } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        const item = toolBlocks.get(blockIdx);
        if (item) {
          item.function.arguments += delta.partial_json;
          if (item.function.name) params.onToolDelta?.(item.function.name);
        }
      }
    }
  });

  const toolCalls = Array.from(toolBlocks.entries())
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

export async function streamChatCompletion(params: {
  provider: Provider;
  model: string;
  reasoningEffort?: ReasoningEffort | null;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  signal?: AbortSignal;
  onReasoningDelta?: (chunk: string) => void;
  onContentDelta?: (chunk: string) => void;
  onToolDelta?: (toolName: string) => void;
  onRetryWait?: (info: { status: number; attempt: number; delayMs: number; reason?: string }) => void;
}): Promise<StreamTurnResult> {
  const runtime = await resolveProviderRuntime(getDb(), params.provider).catch(() => null);
  if (runtime && !runtime.enabled) {
    throw new Error(`模型供应商 ${runtime.name} 当前已暂停服务，请切换其他模型。`);
  }
  const key = runtime?.apiKey || platformKey(params.provider);
  if (!key) {
    throw new Error(`平台尚未配置 ${runtime?.name || params.provider} 模型密钥。`);
  }

  const endpoint = runtime?.baseUrl || ENDPOINTS[params.provider];
  if (!endpoint) {
    throw new Error(`模型供应商 ${runtime?.name || params.provider} 未配置有效的 API 地址。`);
  }

  if (runtime?.protocol === "anthropic_messages") {
    return streamAnthropicCompletion({
      endpoint,
      apiKey: key,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      messages: params.messages,
      tools: params.tools,
      signal: params.signal,
      onReasoningDelta: params.onReasoningDelta,
      onContentDelta: params.onContentDelta,
      onToolDelta: params.onToolDelta,
      onRetryWait: params.onRetryWait,
    });
  }

  const maxTokenTiers = maxTokenTiersFor(params.provider, params.model);
  let maxTokenIdx = 0;
  let useMaxCompletionTokens = isOpenAiReasoningModel(params.provider, params.model);
  let includeStreamOptions = true;

  const extra = effortPayload(params.provider, params.model, params.reasoningEffort);
  let useExtra = Object.keys(extra).length > 0;
  let keepReasoningHistory = providerAcceptsReasoningHistory(params.provider, params.model);
  let allowMultimodal = hasMultimodalContent(params.messages);
  let res!: Response;
  const MAX_RETRIES = 6;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) {
      throw new Error("任务已取消。");
    }
    const sanitized = sanitizeOpenAiMessages(params.messages, keepReasoningHistory);
    const outboundMessages = allowMultimodal ? sanitized : downgradeMultimodalMessages(sanitized);
    const hasTools = Boolean(params.tools && params.tools.length > 0);
    const tokenLimit = maxTokenTiers[maxTokenIdx];
    const baseBody: Record<string, unknown> = {
      model: params.model,
      messages: outboundMessages,
      ...(hasTools ? { tools: params.tools, tool_choice: "auto" } : {}),
      stream: true,
      ...(includeStreamOptions ? { stream_options: { include_usage: true } } : {}),
      ...(useMaxCompletionTokens ? { max_completion_tokens: tokenLimit } : { max_tokens: tokenLimit }),
    };
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(useExtra ? { ...baseBody, ...extra } : baseBody),
      signal: params.signal,
    });

    // Intelligent HTTP 400/422 compatibility fallbacks across diverse OpenAI-compatible vendors
    if ((res.status === 400 || res.status === 422) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (
        allowMultimodal &&
        /image_url|image|vision|multimodal|content.*string|unknown variant|deserialize/i.test(errBody)
      ) {
        allowMultimodal = false;
        continue;
      }
      if (keepReasoningHistory && /reasoning_content|unknown field|unrecognized|extra_forbidden/i.test(errBody)) {
        keepReasoningHistory = false;
        continue;
      }
      if (!useMaxCompletionTokens && /max_completion_tokens/i.test(errBody)) {
        useMaxCompletionTokens = true;
        continue;
      }
      if (useMaxCompletionTokens && /max_completion_tokens/i.test(errBody)) {
        useMaxCompletionTokens = false;
        continue;
      }
      if (includeStreamOptions && /stream_options|include_usage/i.test(errBody)) {
        includeStreamOptions = false;
        continue;
      }
      if (/max_tokens|max_completion_tokens|output.*token|token.*limit|range of/i.test(errBody) && maxTokenIdx < maxTokenTiers.length - 1) {
        maxTokenIdx++;
        continue;
      }
      if (useExtra) {
        useExtra = false;
        continue;
      }
      const brief = errBody.slice(0, 300).replace(/\s+/g, " ");
      throw new Error(`模型服务请求失败（HTTP ${res.status}）：${brief || res.statusText}`);
    }

    if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      const backoffMs = parseResetDelayMs(res, errBody, attempt);
      const reason = /rpm/i.test(errBody)
        ? "每分钟请求上限 (RPM)"
        : /concurrency/i.test(errBody)
          ? "并发上限"
          : `HTTP ${res.status}`;
      params.onRetryWait?.({ status: res.status, attempt: attempt + 1, delayMs: backoffMs, reason });
      await waitWithAbort(backoffMs, params.signal);
      continue;
    }
    break;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const brief = errText.slice(0, 300).replace(/\s+/g, " ");
    throw new Error(`模型服务请求失败（HTTP ${res.status}）：${brief || res.statusText}`);
  }

  if (!res.body) {
    throw new Error("模型服务未返回流式响应体。");
  }

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  const usage: StreamTurnUsage = { inputTokens: null, outputTokens: null, cacheReadTokens: null };

  const toolCallsMap = new Map<number, ToolCallItem>();
  const toolIdToSlot = new Map<string, number>();
  let nextImplicitSlot = 0;
  let lastActiveSlot = -1;

  await readSseStream(res.body, (parsed) => {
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
    if (!choice) return;

    if (typeof choice.finish_reason === "string") {
      finishReason = choice.finish_reason;
    }

    const delta = choice.delta as Record<string, unknown> | undefined;
    if (!delta) return;

    const rChunk =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : typeof delta.thinking === "string"
            ? delta.thinking
            : "";
    if (rChunk.length > 0) {
      reasoning += rChunk;
      params.onReasoningDelta?.(rChunk);
    }

    if (typeof delta.content === "string" && delta.content.length > 0) {
      content += delta.content;
      params.onContentDelta?.(delta.content);
    }

    const tcList = delta.tool_calls as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(tcList)) {
      for (const tc of tcList) {
        const tcId = typeof tc.id === "string" && tc.id.trim() ? tc.id.trim() : "";
        let slot: number;
        if (typeof tc.index === "number" && Number.isInteger(tc.index) && tc.index >= 0) {
          slot = tc.index;
          if (slot >= nextImplicitSlot) nextImplicitSlot = slot + 1;
        } else if (tcId && toolIdToSlot.has(tcId)) {
          slot = toolIdToSlot.get(tcId)!;
        } else if (tcId) {
          slot = nextImplicitSlot++;
        } else if (lastActiveSlot >= 0) {
          slot = lastActiveSlot;
        } else {
          slot = nextImplicitSlot++;
        }
        lastActiveSlot = slot;
        if (tcId) toolIdToSlot.set(tcId, slot);

        let existing = toolCallsMap.get(slot);
        if (!existing) {
          existing = {
            id: tcId || `call_${slot}_${Date.now()}`,
            type: "function",
            function: { name: "", arguments: "" },
          };
          toolCallsMap.set(slot, existing);
        } else if (tcId) {
          existing.id = tcId;
        }
        const fn = tc.function as Record<string, unknown> | undefined;
        if (fn) {
          if (typeof fn.name === "string" && fn.name) {
            if (!existing.function.name) existing.function.name = fn.name;
            else if (existing.function.name !== fn.name) existing.function.name += fn.name;
          }
          if (typeof fn.arguments === "string") {
            existing.function.arguments += fn.arguments;
            if (existing.function.name) params.onToolDelta?.(existing.function.name);
          }
        }
      }
    }
  });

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
