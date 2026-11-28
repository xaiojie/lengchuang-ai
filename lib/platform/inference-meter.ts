export type InferenceProtocol = "messages" | "chat";

export type MeasuredUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
};

function object(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function count(value: unknown, previous: number | null) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : previous;
}

export function emptyUsage(): MeasuredUsage {
  return { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null };
}

// Both APIs report cumulative snapshots. In particular, message_start and message_delta
// can each contain the same input counts. Missing fields do not erase a previous report.
function readUsage(value: unknown, protocol: InferenceProtocol, usage: MeasuredUsage) {
  const data = object(value);
  if (!data) return;
  if (protocol === "messages") {
    usage.inputTokens = count(data.input_tokens, usage.inputTokens);
    usage.outputTokens = count(data.output_tokens, usage.outputTokens);
    usage.cacheReadTokens = count(data.cache_read_input_tokens, usage.cacheReadTokens);
    usage.cacheWriteTokens = count(data.cache_creation_input_tokens, usage.cacheWriteTokens);
  } else {
    usage.inputTokens = count(data.prompt_tokens, usage.inputTokens);
    usage.outputTokens = count(data.completion_tokens, usage.outputTokens);
    const details = object(data.prompt_tokens_details);
    usage.cacheReadTokens = count(details?.cached_tokens,
      count(data.cached_tokens, usage.cacheReadTokens));
    usage.cacheWriteTokens = count(details?.cache_write_tokens, usage.cacheWriteTokens);
  }
}

function providerFailure(data: Record<string, unknown>) {
  if (data.error || data.type === "error" || data.stop_reason === "refusal" || object(data.delta)?.stop_reason === "refusal")
    return true;
  return Array.isArray(data.choices) && data.choices.some(item => {
    const reason = object(item)?.finish_reason;
    return typeof reason === "string" && !["stop", "end", "length", "function_call", "tool_calls"].includes(reason);
  });
}

export function measureJson(bytes: ArrayBuffer, protocol: InferenceProtocol) {
  const usage = emptyUsage();
  let success = false, finalUsage = false;
  try {
    const data = object(JSON.parse(new TextDecoder().decode(bytes)));
    if (data) {
      readUsage(data.usage, protocol, usage);
      finalUsage = !data.error && (protocol === "messages" ? data.type === "message" : Array.isArray(data.choices));
      success = finalUsage && !providerFailure(data);
    }
  } catch { /* An incomplete JSON response can have no verified usage report. */ }
  return { usage, success, finalUsage };
}

/** Incremental SSE observer. Original response bytes always travel directly to the caller. */
class StreamMeter {
  readonly usage = emptyUsage();
  private readonly decoder = new TextDecoder();
  private line = "";
  private lastWasCR = false;
  private event = "";
  private data: string[] = [];
  private complete = false;
  private failed = false;
  private interrupted = false;
  private sawFinalUsage = false;

  private readonly protocol: InferenceProtocol;
  constructor(protocol: InferenceProtocol) { this.protocol = protocol; }

  get success() { return this.complete && !this.failed; }
  get finalUsage() { return this.complete && !this.interrupted && this.sawFinalUsage; }

  feed(bytes: Uint8Array) {
    this.lines(this.decoder.decode(bytes, { stream: true }));
  }

  end() {
    this.lines(this.decoder.decode());
    // A conforming event ends with a blank line. Never count a partial final frame.
  }

  private lines(text: string) {
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (this.lastWasCR && ch === 10) {
        this.lastWasCR = false;
        start = i + 1;
        continue;
      }
      this.lastWasCR = ch === 13;
      if (ch !== 10 && ch !== 13) continue;
      this.acceptLine(this.line + text.slice(start, i));
      this.line = "";
      start = i + 1;
    }
    this.line += text.slice(start);
  }

  private acceptLine(line: string) {
    if (!line) {
      this.frame();
      this.data = [];
      this.event = "";
      return;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const at = colon + 1;
    const value = colon === -1 ? "" : line.slice(line[at] === " " ? at + 1 : at);
    if (field === "event") this.event = value;
    if (field === "data") this.data.push(value);
  }

  private frame() {
    if (this.event === "error") this.interrupted = this.failed = true;
    if (!this.data.length) return;
    const raw = this.data.join("\n");
    if (this.protocol === "chat" && raw.trim() === "[DONE]") {
      this.complete = true;
      return;
    }
    try {
      const data = object(JSON.parse(raw));
      if (!data) { this.interrupted = this.failed = true; return; }
      if (data.error || data.type === "error") this.interrupted = true;
      if (providerFailure(data)) this.failed = true;
      if (this.protocol === "messages") {
        if (data.type === "message_start") readUsage(object(data.message)?.usage, "messages", this.usage);
        // message_start can contain a provisional output_tokens of zero even if the model generates content.
        if (data.type === "message_delta" && count(object(data.usage)?.output_tokens, null) !== null) this.sawFinalUsage = true;
        if (data.type === "message_stop") this.complete = true;
      } else if (count(object(data.usage)?.completion_tokens, null) !== null) {
        const choices = data.choices;
        if (choices === undefined || (Array.isArray(choices) &&
            (!choices.length || choices.some(choice => typeof object(choice)?.finish_reason === "string")))) this.sawFinalUsage = true;
      }
      readUsage(data.usage, this.protocol, this.usage);
    } catch { this.interrupted = this.failed = true; }
  }
}

/** The consumer drives the upstream reader, including backpressure and cancellation. */
export function meteredStream(
  source: ReadableStream<Uint8Array>,
  protocol: InferenceProtocol,
  signal: AbortSignal,
  record: (success: boolean, usage: MeasuredUsage, finalUsage: boolean) => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const meter = new StreamMeter(protocol);
  let settled: Promise<void> | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  function finish(success: boolean) {
    if (!settled) {
      signal.removeEventListener("abort", abort);
      settled = record(success, { ...meter.usage }, meter.finalUsage);
    }
    return settled;
  }
  function stop(reason?: unknown) {
    const saved = finish(meter.success);
    return Promise.all([saved, reader.cancel(reason)]).then(() => {});
  }
  function abort() {
    controller.error(new Error("推理请求已断开。"));
    void stop().catch(() => console.error("Inference stream cleanup failed"));
  }
  return new ReadableStream<Uint8Array>({
    start(target) {
      controller = target;
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    },
    async pull(target) {
      try {
        const { value, done } = await reader.read();
        if (settled) return;
        if (!done) {
          meter.feed(value);
          target.enqueue(value);
          return;
        }
        meter.end();
        await finish(meter.success);
        target.close();
      } catch {
        await finish(false);
        target.error(new Error("上游模型连接中断。"));
      }
    },
    cancel: stop,
  });
}
