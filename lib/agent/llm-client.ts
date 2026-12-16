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
  if (p === "openai" && /(gpt-4o|gpt-4\.1|gpt-[5-9]|o3|o4)/i.test(m)) return true;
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
  { provider: "gemini", model: "gemini-2.5-flash" },
  { provider: "openai", model: "gpt-6.1-sol" },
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
  cacheWriteTokens?: number | null;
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

// Models discovered at runtime to require /v1/responses when tools are attached (e.g. gpt-6.2-sol)
const responsesPreferredModels = new Set<string>();

function deriveResponsesEndpoint(endpoint: string): string | null {
  const trimmed = endpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/responses")) return trimmed;
  if (trimmed.endsWith("/chat/completions")) {
    return `${trimmed.slice(0, -"/chat/completions".length)}/responses`;
  }
  return null;
}

function isOpenAiReasoningModel(provider: string, model: string): boolean {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p !== "openai" && !/^(o1|o3|o4|gpt-[5-9]|codex)/i.test(m)) return false;
  return /^(o1|o3|o4|gpt-[5-9]|codex)/i.test(m) || m.includes("-codex");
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

function isHardUpstreamUnavailable(errBody: string): boolean {
  return /quota is not enough|insufficient_quota|余额不足|额度不足|无可用渠道|no available channel|no key capacity|您无权访问|model_not_found|does not exist/i.test(
    errBody,
  );
}

function isSaturatedGroupError(errBody: string): boolean {
  return /负载已饱和|overload|overloaded_error/i.test(errBody);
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

function abortErrorFor(signal?: AbortSignal): Error {
  const reason = signal?.reason as { name?: string; message?: string } | undefined;
  if (reason?.name === "TimeoutError" || /timeout/i.test(String(reason?.message || ""))) {
    return new Error("上游模型响应超时，请稍后重试或切换模型。");
  }
  return new Error("任务已取消。");
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw abortErrorFor(signal);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortErrorFor(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

type AnthropicThinkingMode = "off" | "enabled" | "adaptive";

function prefersAdaptiveThinking(model: string): boolean {
  return /claude-fable/i.test(model);
}

function mapAdaptiveEffort(effort?: ReasoningEffort | null): "low" | "medium" | "high" | "max" {
  if (effort === "low") return "low";
  if (effort === "medium") return "medium";
  if (effort === "max" || effort === "xhigh") return "max";
  return "high";
}

function buildAnthropicPayload(params: {
  model: string;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  maxTokens: number;
  reasoningEffort?: ReasoningEffort | null;
  thinkingMode: AnthropicThinkingMode;
  allowMultimodal: boolean;
  usePromptCache: boolean;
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

  const EPHEMERAL_CACHE = { type: "ephemeral" as const };
  let remainingCacheBreakpoints = params.usePromptCache ? 4 : 0;

  let toolsPayload: Array<Record<string, unknown>> | undefined;
  if (params.tools && params.tools.length > 0) {
    toolsPayload = params.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
    if (remainingCacheBreakpoints > 0) {
      toolsPayload[toolsPayload.length - 1].cache_control = EPHEMERAL_CACHE;
      remainingCacheBreakpoints--;
    }
  }

  let systemPayload: string | Array<Record<string, unknown>> | undefined;
  if (systemParts.length) {
    if (remainingCacheBreakpoints > 0) {
      systemPayload = systemParts.map((text, idx) =>
        idx === systemParts.length - 1
          ? { type: "text", text, cache_control: EPHEMERAL_CACHE }
          : { type: "text", text },
      );
      remainingCacheBreakpoints--;
    } else {
      systemPayload = systemParts.join("\n\n");
    }
  }

  // Place up to 2 rolling cache breakpoints on the latest user turns so multi-step tool loops
  // reuse cached conversation prefix (tools + system + prior turns) at 1/10th read cost.
  if (remainingCacheBreakpoints > 0 && merged.length > 0) {
    const userTurnIndices: number[] = [];
    for (let i = merged.length - 1; i >= 0 && userTurnIndices.length < Math.min(2, remainingCacheBreakpoints); i--) {
      if (merged[i].role === "user" && merged[i].content.length > 0) {
        userTurnIndices.push(i);
      }
    }
    for (const turnIdx of userTurnIndices) {
      const blocks = merged[turnIdx].content;
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock && typeof lastBlock === "object") {
        lastBlock.cache_control = EPHEMERAL_CACHE;
        remainingCacheBreakpoints--;
      }
    }
  }

  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.maxTokens,
    stream: true,
    messages: merged,
  };
  if (systemPayload) {
    body.system = systemPayload;
  }
  if (toolsPayload) {
    body.tools = toolsPayload;
  }
  if (params.thinkingMode === "adaptive" && params.reasoningEffort && params.reasoningEffort !== "none") {
    body.thinking = { type: "adaptive" };
    body.output_config = { effort: mapAdaptiveEffort(params.reasoningEffort) };
  } else if (params.thinkingMode === "enabled" && params.reasoningEffort && params.reasoningEffort !== "none") {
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
  maxRetries?: number;
  onReasoningDelta?: (chunk: string) => void;
  onContentDelta?: (chunk: string) => void;
  onToolDelta?: (toolName: string) => void;
  onRetryWait?: (info: { status: number; attempt: number; delayMs: number; reason?: string }) => void;
}): Promise<StreamTurnResult> {
  const maxTokenTiers = maxTokenTiersFor("anthropic", params.model);
  let maxTokenIdx = 0;
  let thinkingMode: AnthropicThinkingMode =
    params.reasoningEffort && params.reasoningEffort !== "none"
      ? prefersAdaptiveThinking(params.model)
        ? "adaptive"
        : "enabled"
      : "off";
  let allowMultimodal = hasMultimodalContent(params.messages);
  let usePromptCache = true;
  let res!: Response;
  const MAX_RETRIES = typeof params.maxRetries === "number" ? Math.max(0, params.maxRetries) : 5;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) throw abortErrorFor(params.signal);
    const body = buildAnthropicPayload({
      model: params.model,
      messages: params.messages,
      tools: params.tools,
      maxTokens: maxTokenTiers[maxTokenIdx],
      reasoningEffort: params.reasoningEffort,
      thinkingMode,
      allowMultimodal,
      usePromptCache,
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
      if (usePromptCache && /cache_control|ephemeral|prompt.?cach/i.test(errBody)) {
        usePromptCache = false;
        continue;
      }
      if (allowMultimodal && /image|vision|media_type|multimodal/i.test(errBody)) {
        allowMultimodal = false;
        continue;
      }
      if (/max_tokens/i.test(errBody) && maxTokenIdx < maxTokenTiers.length - 1) {
        maxTokenIdx++;
        continue;
      }
      if (thinkingMode === "enabled" && /adaptive/i.test(errBody)) {
        thinkingMode = "adaptive";
        continue;
      }
      if (thinkingMode !== "off") {
        thinkingMode = "off";
        continue;
      }
      throw new Error(`Anthropic 模型请求失败（HTTP ${res.status}）：${errBody.slice(0, 300).replace(/\s+/g, " ")}`);
    }

    if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504 || res.status === 529) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (isHardUpstreamUnavailable(errBody) || (isSaturatedGroupError(errBody) && attempt >= 1)) {
        throw new Error(
          `Anthropic 模型请求失败（HTTP ${res.status}）：${errBody.slice(0, 300).replace(/\s+/g, " ") || res.statusText}`,
        );
      }
      const backoffMs = isSaturatedGroupError(errBody) ? 2500 : parseResetDelayMs(res, errBody, attempt);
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
  let rawInputTokens: number | null = null;
  const usage: StreamTurnUsage = {
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
  };
  const syncAnthropicTotalInput = () => {
    if (rawInputTokens !== null || usage.cacheReadTokens !== null || usage.cacheWriteTokens !== null) {
      usage.inputTokens =
        (rawInputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
    }
  };
  const toolBlocks = new Map<number, ToolCallItem>();

  await readSseStream(res.body, (parsed) => {
    const evtType = String(parsed.type || "");
    if (evtType === "message_start") {
      const msg = parsed.message as {
        usage?: {
          input_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
      } | undefined;
      if (typeof msg?.usage?.input_tokens === "number") rawInputTokens = msg.usage.input_tokens;
      if (typeof msg?.usage?.cache_read_input_tokens === "number") {
        usage.cacheReadTokens = msg.usage.cache_read_input_tokens;
      }
      if (typeof msg?.usage?.cache_creation_input_tokens === "number") {
        usage.cacheWriteTokens = msg.usage.cache_creation_input_tokens;
      }
      syncAnthropicTotalInput();
    } else if (evtType === "message_delta") {
      const delta = parsed.delta as { stop_reason?: string } | undefined;
      if (delta?.stop_reason) {
        finishReason = delta.stop_reason === "max_tokens" ? "length" : delta.stop_reason;
      }
      const u = parsed.usage as {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      } | undefined;
      if (typeof u?.input_tokens === "number") rawInputTokens = u.input_tokens;
      if (typeof u?.cache_read_input_tokens === "number") usage.cacheReadTokens = u.cache_read_input_tokens;
      if (typeof u?.cache_creation_input_tokens === "number") usage.cacheWriteTokens = u.cache_creation_input_tokens;
      if (typeof u?.output_tokens === "number") usage.outputTokens = u.output_tokens;
      syncAnthropicTotalInput();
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

class ResponsesEndpointUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResponsesEndpointUnsupportedError";
  }
}

function buildResponsesPayload(params: {
  model: string;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  maxOutputTokens: number;
  reasoningEffort?: ReasoningEffort | null;
  includeSummary: boolean;
  allowMultimodal: boolean;
}): Record<string, unknown> {
  const instructionsParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];
  const sourceMsgs = params.allowMultimodal ? params.messages : downgradeMultimodalMessages(params.messages);

  for (const msg of sourceMsgs) {
    if (msg.role === "system") {
      if (msg.content.trim()) instructionsParts.push(msg.content.trim());
      continue;
    }
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        input.push({ role: "user", content: msg.content });
      } else {
        const parts: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === "text") {
            parts.push({ type: "input_text", text: part.text });
          } else if (part.type === "image_url") {
            parts.push({ type: "input_image", image_url: part.image_url.url });
          }
        }
        if (parts.length) input.push({ role: "user", content: parts });
      }
      continue;
    }
    if (msg.role === "assistant") {
      if (msg.content) {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: msg.content }],
        });
      }
      if (msg.tool_calls?.length) {
        for (const call of msg.tool_calls) {
          input.push({
            type: "function_call",
            call_id: call.id,
            name: call.function.name,
            arguments: call.function.arguments || "{}",
          });
        }
      }
      continue;
    }
    if (msg.role === "tool") {
      input.push({
        type: "function_call_output",
        call_id: msg.tool_call_id,
        output: msg.content || "(空)",
      });
    }
  }

  const body: Record<string, unknown> = {
    model: params.model,
    input,
    max_output_tokens: params.maxOutputTokens,
    stream: true,
    store: false,
  };
  if (instructionsParts.length) {
    body.instructions = instructionsParts.join("\n\n");
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools.map((t) => ({
      type: "function",
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    }));
    body.tool_choice = "auto";
  }
  if (params.reasoningEffort && params.reasoningEffort !== "none") {
    const mapped =
      params.reasoningEffort === "xhigh" || params.reasoningEffort === "max"
        ? "high"
        : params.reasoningEffort;
    body.reasoning = {
      effort: mapped,
      ...(params.includeSummary ? { summary: "auto" } : {}),
    };
  }
  return body;
}

async function streamOpenAiResponsesCompletion(params: {
  endpoint: string;
  apiKey: string;
  provider: Provider;
  model: string;
  reasoningEffort?: ReasoningEffort | null;
  messages: ChatMessageParam[];
  tools?: ChatToolDefinition[];
  signal?: AbortSignal;
  maxRetries?: number;
  onReasoningDelta?: (chunk: string) => void;
  onContentDelta?: (chunk: string) => void;
  onToolDelta?: (toolName: string) => void;
  onRetryWait?: (info: { status: number; attempt: number; delayMs: number; reason?: string }) => void;
}): Promise<StreamTurnResult> {
  const maxTokenTiers = maxTokenTiersFor(params.provider, params.model);
  let maxTokenIdx = 0;
  let includeSummary = true;
  let allowMultimodal = hasMultimodalContent(params.messages);
  let res!: Response;
  const MAX_RETRIES = typeof params.maxRetries === "number" ? Math.max(0, params.maxRetries) : 5;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) throw abortErrorFor(params.signal);
    const body = buildResponsesPayload({
      model: params.model,
      messages: params.messages,
      tools: params.tools,
      maxOutputTokens: maxTokenTiers[maxTokenIdx],
      reasoningEffort: params.reasoningEffort,
      includeSummary,
      allowMultimodal,
    });
    res = await fetch(params.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      const errBody = await res.text().catch(() => "");
      throw new ResponsesEndpointUnsupportedError(
        `Responses API 不可用（HTTP ${res.status}）：${errBody.slice(0, 200)}`,
      );
    }

    if ((res.status === 400 || res.status === 422) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (allowMultimodal && /input_image|image|vision|multimodal/i.test(errBody)) {
        allowMultimodal = false;
        continue;
      }
      if (includeSummary && /reasoning\.summary|summary|verified|organization/i.test(errBody)) {
        includeSummary = false;
        continue;
      }
      if (/max_output_tokens|output.*token|token.*limit/i.test(errBody) && maxTokenIdx < maxTokenTiers.length - 1) {
        maxTokenIdx++;
        continue;
      }
      if (/unsupported|not found|invalid.*url|unknown endpoint/i.test(errBody)) {
        throw new ResponsesEndpointUnsupportedError(errBody.slice(0, 240));
      }
      throw new Error(`Responses API 请求失败（HTTP ${res.status}）：${errBody.slice(0, 300).replace(/\s+/g, " ")}`);
    }

    if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (isHardUpstreamUnavailable(errBody) || (isSaturatedGroupError(errBody) && attempt >= 1)) {
        throw new Error(
          `Responses API 请求失败（HTTP ${res.status}）：${errBody.slice(0, 300).replace(/\s+/g, " ") || res.statusText}`,
        );
      }
      const backoffMs = isSaturatedGroupError(errBody) ? 2500 : parseResetDelayMs(res, errBody, attempt);
      params.onRetryWait?.({ status: res.status, attempt: attempt + 1, delayMs: backoffMs, reason: `HTTP ${res.status}` });
      await waitWithAbort(backoffMs, params.signal);
      continue;
    }
    break;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Responses API 请求失败（HTTP ${res.status}）：${errText.slice(0, 300).replace(/\s+/g, " ") || res.statusText}`);
  }
  if (!res.body) throw new Error("模型服务未返回流式响应体。");

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  const usage: StreamTurnUsage = { inputTokens: null, outputTokens: null, cacheReadTokens: null };
  const toolSlots = new Map<number, ToolCallItem>();
  const itemIdToSlot = new Map<string, number>();
  let nextSlot = 0;

  await readSseStream(res.body, (parsed) => {
    const evtType = String(parsed.type || "");
    if (evtType === "response.reasoning_summary_text.delta" || evtType === "response.reasoning_text.delta") {
      if (typeof parsed.delta === "string" && parsed.delta) {
        reasoning += parsed.delta;
        params.onReasoningDelta?.(parsed.delta);
      }
    } else if (evtType === "response.output_text.delta") {
      if (typeof parsed.delta === "string" && parsed.delta) {
        content += parsed.delta;
        params.onContentDelta?.(parsed.delta);
      }
    } else if (evtType === "response.output_item.added") {
      const item = parsed.item as { type?: string; id?: string; call_id?: string; name?: string; arguments?: string } | undefined;
      if (item?.type === "function_call") {
        const slot = typeof parsed.output_index === "number" ? parsed.output_index : nextSlot++;
        if (slot >= nextSlot) nextSlot = slot + 1;
        const toolItem: ToolCallItem = {
          id: item.call_id || item.id || `fc_${slot}_${Date.now()}`,
          type: "function",
          function: {
            name: item.name || "",
            arguments: typeof item.arguments === "string" ? item.arguments : "",
          },
        };
        toolSlots.set(slot, toolItem);
        if (item.id) itemIdToSlot.set(item.id, slot);
        if (toolItem.function.name) params.onToolDelta?.(toolItem.function.name);
      }
    } else if (evtType === "response.function_call_arguments.delta") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : "";
      const slot =
        typeof parsed.output_index === "number"
          ? parsed.output_index
          : itemId && itemIdToSlot.has(itemId)
            ? itemIdToSlot.get(itemId)!
            : Math.max(0, nextSlot - 1);
      const toolItem = toolSlots.get(slot);
      if (toolItem && typeof parsed.delta === "string") {
        toolItem.function.arguments += parsed.delta;
        if (toolItem.function.name) params.onToolDelta?.(toolItem.function.name);
      }
    } else if (evtType === "response.function_call_arguments.done") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : "";
      const slot =
        typeof parsed.output_index === "number"
          ? parsed.output_index
          : itemId && itemIdToSlot.has(itemId)
            ? itemIdToSlot.get(itemId)!
            : -1;
      const toolItem = slot >= 0 ? toolSlots.get(slot) : undefined;
      if (toolItem && !toolItem.function.arguments && typeof parsed.arguments === "string") {
        toolItem.function.arguments = parsed.arguments;
      }
    } else if (evtType === "response.completed" || evtType === "response.incomplete") {
      const resp = parsed.response as {
        status?: string;
        incomplete_details?: { reason?: string };
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          input_tokens_details?: { cached_tokens?: number };
        };
      } | undefined;
      if (resp?.usage) {
        if (typeof resp.usage.input_tokens === "number") usage.inputTokens = resp.usage.input_tokens;
        if (typeof resp.usage.output_tokens === "number") usage.outputTokens = resp.usage.output_tokens;
        if (typeof resp.usage.input_tokens_details?.cached_tokens === "number") {
          usage.cacheReadTokens = resp.usage.input_tokens_details.cached_tokens;
        }
      }
      if (evtType === "response.incomplete") {
        finishReason = resp?.incomplete_details?.reason === "max_output_tokens" ? "length" : "incomplete";
      } else {
        finishReason = toolSlots.size > 0 ? "tool_calls" : "stop";
      }
    } else if (evtType === "error" || evtType === "response.failed") {
      const errObj = (parsed.error || (parsed.response as { error?: { message?: string } } | undefined)?.error) as
        | { message?: string }
        | undefined;
      if (errObj?.message) {
        throw new Error(`Responses API 错误：${errObj.message}`);
      }
    }
  });

  const toolCalls = Array.from(toolSlots.entries())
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
  maxRetries?: number;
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

  const rawEndpoint = runtime?.baseUrl || ENDPOINTS[params.provider];
  if (!rawEndpoint) {
    throw new Error(`模型供应商 ${runtime?.name || params.provider} 未配置有效的 API 地址。`);
  }

  const cleanBase = rawEndpoint.trim().replace(/\/+$/, "");
  const isAnthropic = runtime?.protocol === "anthropic_messages";
  const endpoint = isAnthropic
    ? cleanBase.endsWith("/messages")
      ? cleanBase
      : /\/v\d+(?:[a-z0-9_-]*)?$/i.test(cleanBase)
        ? `${cleanBase}/messages`
        : `${cleanBase}/v1/messages`
    : cleanBase.endsWith("/chat/completions") || cleanBase.endsWith("/responses")
      ? cleanBase
      : /\/v\d+(?:[a-z0-9_-]*)?$/i.test(cleanBase)
        ? `${cleanBase}/chat/completions`
        : `${cleanBase}/v1/chat/completions`;

  if (isAnthropic) {
    return streamAnthropicCompletion({
      endpoint,
      apiKey: key,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      messages: params.messages,
      tools: params.tools,
      signal: params.signal,
      maxRetries: params.maxRetries,
      onReasoningDelta: params.onReasoningDelta,
      onContentDelta: params.onContentDelta,
      onToolDelta: params.onToolDelta,
      onRetryWait: params.onRetryWait,
    });
  }

  const modelKey = `${params.provider}/${params.model}`.toLowerCase();
  const hasTools = Boolean(params.tools && params.tools.length > 0);
  const responsesEndpoint = deriveResponsesEndpoint(endpoint);
  let triedResponses = false;
  let forceReasoningNone = false;

  if (endpoint.trim().replace(/\/+$/, "").endsWith("/responses")) {
    return streamOpenAiResponsesCompletion({
      endpoint,
      apiKey: key,
      provider: params.provider,
      model: params.model,
      reasoningEffort: params.reasoningEffort,
      messages: params.messages,
      tools: params.tools,
      signal: params.signal,
      maxRetries: params.maxRetries,
      onReasoningDelta: params.onReasoningDelta,
      onContentDelta: params.onContentDelta,
      onToolDelta: params.onToolDelta,
      onRetryWait: params.onRetryWait,
    });
  }

  if (hasTools && responsesEndpoint && responsesPreferredModels.has(modelKey)) {
    triedResponses = true;
    try {
      return await streamOpenAiResponsesCompletion({
        endpoint: responsesEndpoint,
        apiKey: key,
        provider: params.provider,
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
    } catch (err) {
      if (!(err instanceof ResponsesEndpointUnsupportedError)) throw err;
      responsesPreferredModels.delete(modelKey);
      forceReasoningNone = true;
    }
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
  const MAX_RETRIES = typeof params.maxRetries === "number" ? Math.max(0, params.maxRetries) : 6;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) {
      throw abortErrorFor(params.signal);
    }
    const sanitized = sanitizeOpenAiMessages(params.messages, keepReasoningHistory);
    const outboundMessages = allowMultimodal ? sanitized : downgradeMultimodalMessages(sanitized);
    const tokenLimit = maxTokenTiers[maxTokenIdx];
    const effectiveExtra = forceReasoningNone
      ? { reasoning_effort: "none" }
      : useExtra
        ? extra
        : {};
    const baseBody: Record<string, unknown> = {
      model: params.model,
      messages: outboundMessages,
      ...(hasTools ? { tools: params.tools, tool_choice: "auto" } : {}),
      stream: true,
      ...(includeStreamOptions ? { stream_options: { include_usage: true } } : {}),
      ...(useMaxCompletionTokens ? { max_completion_tokens: tokenLimit } : { max_tokens: tokenLimit }),
      ...effectiveExtra,
    };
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

    // Intelligent HTTP 400/422 compatibility fallbacks across diverse OpenAI-compatible vendors
    if ((res.status === 400 || res.status === 422) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (
        hasTools &&
        !forceReasoningNone &&
        /use \/v1\/responses|Function tools with reasoning_effort are not supported|set reasoning_effort to ['"]?none/i.test(errBody)
      ) {
        if (!triedResponses && responsesEndpoint) {
          triedResponses = true;
          try {
            const respResult = await streamOpenAiResponsesCompletion({
              endpoint: responsesEndpoint,
              apiKey: key,
              provider: params.provider,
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
            responsesPreferredModels.add(modelKey);
            return respResult;
          } catch (err) {
            if (!(err instanceof ResponsesEndpointUnsupportedError)) throw err;
          }
        }
        forceReasoningNone = true;
        useExtra = false;
        continue;
      }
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
      if (isHardUpstreamUnavailable(errBody) || (isSaturatedGroupError(errBody) && attempt >= 1)) {
        const brief = errBody.slice(0, 300).replace(/\s+/g, " ");
        throw new Error(`模型服务请求失败（HTTP ${res.status}）：${brief || res.statusText}`);
      }
      const backoffMs = isSaturatedGroupError(errBody) ? 2500 : parseResetDelayMs(res, errBody, attempt);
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
