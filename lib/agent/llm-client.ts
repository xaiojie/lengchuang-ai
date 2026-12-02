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
  const key = `${provider}/${model}`.toLowerCase();
  if (key === "deepseek/deepseek-flash") return true;
  if (provider === "moonshotai" && /^kimi-k(2\.7|3)/i.test(model)) return true;
  if (provider === "zhipu" && /(4v|5v|vision|vl)/i.test(model)) return true;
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

function effortPayload(provider: Provider, effort?: ReasoningEffort | null): Record<string, unknown> {
  if (!effort) return {};
  if (provider === "deepseek" || provider === "moonshotai" || provider === "zhipu") {
    if (effort === "none") return { thinking: { type: "disabled" } };
    return { thinking: { type: "enabled" } };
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
      // Epoch timestamp vs relative seconds
      const deltaMs = num > 1_000_000_000 ? num * 1000 - Date.now() : num * 1000;
      if (deltaMs > 0) return Math.min(65_000, Math.ceil(deltaMs) + 500);
    }
  }
  // RPM rate limits reset across a 60s rolling window; waiting ~22s per retry safely crosses the window
  if (/rpm|requests per minute/i.test(errBody)) {
    return Math.min(35_000, 18_000 + attempt * 4_000);
  }
  return Math.min(20_000, 3_000 * Math.pow(2, attempt));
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
    throw new Error(`平台尚未配置 ${runtime?.name || (params.provider === "deepseek" ? "DeepSeek" : "Kimi")} 模型密钥。`);
  }

  const endpoint = runtime?.baseUrl || ENDPOINTS[params.provider];
  const maxTokenTiers = [32768, 16384, 8192];
  let maxTokenIdx = 0;

  const extra = effortPayload(params.provider, params.reasoningEffort);
  let useExtra = Object.keys(extra).length > 0;
  let allowMultimodal = hasMultimodalContent(params.messages);
  let res!: Response;
  const MAX_RETRIES = 6;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (params.signal?.aborted) {
      throw new Error("任务已取消。");
    }
    const outboundMessages = allowMultimodal ? params.messages : downgradeMultimodalMessages(params.messages);
    const hasTools = Boolean(params.tools && params.tools.length > 0);
    const baseBody: Record<string, unknown> = {
      model: params.model,
      messages: outboundMessages,
      ...(hasTools ? { tools: params.tools, tool_choice: "auto" } : {}),
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: maxTokenTiers[maxTokenIdx],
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

    // Fallback on HTTP 400/422: downgrade multimodal image_url for text-only models, step down max_tokens, or drop thinking param
    if ((res.status === 400 || res.status === 422) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      if (
        allowMultimodal &&
        /image_url|image|vision|multimodal|content.*string|unknown variant|deserialize/i.test(errBody)
      ) {
        allowMultimodal = false;
        continue;
      }
      if (/max_tokens|max_completion_tokens|output.*token|token.*limit/i.test(errBody) && maxTokenIdx < maxTokenTiers.length - 1) {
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

    // Auto backoff on HTTP 429 (RPM / concurrency) or transient 502/503/504
    if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt < MAX_RETRIES) {
      const errBody = await res.text().catch(() => "");
      const backoffMs = parseResetDelayMs(res, errBody, attempt);
      const reason = /rpm/i.test(errBody)
        ? "每分钟请求上限 (RPM)"
        : /concurrency/i.test(errBody)
          ? "并发上限"
          : `HTTP ${res.status}`;
      params.onRetryWait?.({ status: res.status, attempt: attempt + 1, delayMs: backoffMs, reason });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          params.signal?.removeEventListener("abort", onAbort);
          resolve();
        }, backoffMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("任务已取消。"));
        };
        params.signal?.addEventListener("abort", onAbort, { once: true });
      });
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

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  let content = "";
  let reasoning = "";
  let finishReason: string | null = null;
  const usage: StreamTurnUsage = { inputTokens: null, outputTokens: null, cacheReadTokens: null };
  const toolCallsMap = new Map<number, ToolCallItem>();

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
            if (typeof fn.arguments === "string") {
              existing.function.arguments += fn.arguments;
              if (existing.function.name) params.onToolDelta?.(existing.function.name);
            }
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
