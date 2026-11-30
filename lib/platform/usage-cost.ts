import type { PlatformDatabase } from "@/db";
import type { MeasuredUsage } from "./inference-meter";

export type PricingState = "pending" | "unpriced" | "incomplete" | "priced";
type RateCard = {
  currency: "CNY"; perTokens: 1000000; protocol: "messages" | "chat";
  input: string; output: string; cacheRead: string; cacheWrite: string;
};

function rate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(text)) return null;
  const [whole, fraction] = text.split(".");
  const digits = fraction?.replace(/0+$/, "");
  return digits ? whole + "." + digits : whole;
}

// Built-in default CNY rates per 1M tokens for domestic platform models (overridable via LC_MODEL_PRICING_CNY).
const DEFAULT_PRICING_CNY: Record<string, { input: string; cacheRead: string; output: string }> = {
  "deepseek/deepseek-flash": { input: "2", cacheRead: "0.2", output: "3" },
  "deepseek/deepseek-v4-pro": { input: "4", cacheRead: "0.4", output: "12" },
  "moonshotai/kimi-k2.7-code-highspeed": { input: "4", cacheRead: "1", output: "16" },
  "moonshotai/kimi-k2.7-code": { input: "4", cacheRead: "1", output: "16" },
  "moonshotai/kimi-k2.6": { input: "4", cacheRead: "1", output: "16" },
  "moonshotai/kimi-k3": { input: "6", cacheRead: "1.5", output: "24" },
  "moonshotai/kimi-k3.1-pro": { input: "6", cacheRead: "1.5", output: "24" },
};

export function readRateCard(provider: string, model: string, config = process.env.LC_MODEL_PRICING_CNY): RateCard | null {
  const key = provider + "/" + model;
  let tariff: Record<string, unknown> | undefined;
  if (config) {
    try {
      const parsed = JSON.parse(config)?.[key];
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) tariff = parsed;
    } catch {
      // ignore invalid env JSON and fall back to default card
    }
  }
  if (!tariff && Object.hasOwn(DEFAULT_PRICING_CNY, key)) {
    tariff = DEFAULT_PRICING_CNY[key];
  }
  if (!tariff) return null;
  if (Object.keys(tariff).some(k => !["input", "output", "cacheRead", "cacheWrite"].includes(k))) return null;
  const input = rate(tariff.input), output = rate(tariff.output);
  const cacheRead = Object.hasOwn(tariff, "cacheRead") ? rate(tariff.cacheRead) : input;
  const cacheWrite = Object.hasOwn(tariff, "cacheWrite") ? rate(tariff.cacheWrite) : input;
  if (input === null || output === null || cacheRead === null || cacheWrite === null) return null;
  return {currency: "CNY", perTokens: 1000000, protocol: "chat", input, output, cacheRead, cacheWrite};
}

function rateUnits(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(6, "0"));
}

export function priceUsage(card: RateCard | null, usage: MeasuredUsage, complete: boolean): {state: PricingState; costCny: string | null} {
  const {inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write} = usage;
  const incomplete = {state: "incomplete", costCny: null} as const;
  if (!complete || input === null || output === null) return incomplete;
  if (!card) return {state: "unpriced", costCny: null};
  let ordinary = BigInt(input);
  if (card.protocol === "chat") {
    // Chat prompt_tokens already includes reads and writes. A missing split is usable only at a flat rate,
    // or when the other reported buckets account for the entire input.
    ordinary -= BigInt(read ?? 0) + BigInt(write ?? 0);
    if (ordinary < BigInt(0) || (ordinary > BigInt(0) &&
        ((read === null && card.cacheRead !== card.input) || (write === null && card.cacheWrite !== card.input)))) return incomplete;
  } else if ((read === null && card.cacheRead !== "0") || (write === null && card.cacheWrite !== "0")) {
    // Messages reports three disjoint input buckets. Missing independent counts cannot be inferred from input_tokens.
    return incomplete;
  }
  // Rates have up to six decimal places per million tokens, so each unit is exactly one trillionth of a yuan.
  const amount = ordinary * rateUnits(card.input) + BigInt(read ?? 0) * rateUnits(card.cacheRead) +
    BigInt(write ?? 0) * rateUnits(card.cacheWrite) + BigInt(output) * rateUnits(card.output);
  const digits = amount.toString().padStart(13, "0"), fraction = digits.slice(-12).replace(/0+$/, "");
  return {state: "priced", costCny: digits.slice(0, -12) + (fraction ? "." + fraction : "")};
}

type Counters = {inputTokens: string | null; outputTokens: string | null; cacheReadTokens: string | null; cacheWriteTokens: string | null};
type SourceCost = {calls: number; priced: number; incomplete: number; unpriced: number; pending: number; costCny: string | null};
export type TurnUsageSummary = Counters & {
  calls: number; failed: number; partial: number; platform: SourceCost | null; personal: SourceCost | null;
  messageId?: string; jobStatus?: string;
  cacheReadReports?: number; cacheWriteReports?: number;
};

// This is a lower bound when a Messages report omits a bucket. Preserve all-null legacy usage as unknown.
export const reportedInputSql = `CASE WHEN u.provider='deepseek' THEN
  CASE WHEN u.input_tokens IS NOT NULL OR u.cache_read_tokens IS NOT NULL OR u.cache_write_tokens IS NOT NULL
    THEN COALESCE(u.input_tokens,0) + COALESCE(u.cache_read_tokens,0) + COALESCE(u.cache_write_tokens,0) END
  ELSE u.input_tokens END`;

function sumReported(a: string | null, b: string | null) {
  return b === null ? a : String(BigInt(a ?? "0") + BigInt(b));
}

// The caller authorizes the selected thread. The join also excludes native and mismatched job associations.
export async function getTurnUsage(db: PlatformDatabase, projectId: string, threadId: string): Promise<Record<string, TurnUsageSummary>> {
  type Group = Counters & Omit<SourceCost, "unpriced"> & {jobId: string; messageId: string | null; jobStatus: string;
    source: "personal" | "platform"; failed: number; partial: number; cacheReads: number; cacheWrites: number};
  const rows = await db.prepare(`SELECT u.job_id AS jobId, MAX(j.message_id) AS messageId, MAX(j.status) AS jobStatus,
      u.key_source AS source, COUNT(*) AS calls,
      SUM(CASE WHEN u.status='failure' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN u.status='pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN u.pricing_state='priced' AND u.cost_cny IS NOT NULL THEN 1 ELSE 0 END) AS priced,
      SUM(CASE WHEN u.status<>'pending' AND (u.pricing_state='incomplete' OR
        (u.pricing_state IS NULL AND (u.status='failure' OR u.input_tokens IS NULL OR u.output_tokens IS NULL))) THEN 1 ELSE 0 END) AS incomplete,
      SUM(CASE WHEN u.status='pending' OR u.pricing_state='incomplete' OR (u.status='failure' AND u.pricing_state IS NULL) OR u.input_tokens IS NULL OR u.output_tokens IS NULL
        OR (u.provider='deepseek' AND (u.cache_read_tokens IS NULL OR u.cache_write_tokens IS NULL)) THEN 1 ELSE 0 END) AS partial,
      CAST(SUM(${reportedInputSql}) AS CHAR) AS inputTokens, CAST(SUM(u.output_tokens) AS CHAR) AS outputTokens,
      CAST(SUM(u.cache_read_tokens) AS CHAR) AS cacheReadTokens, CAST(SUM(u.cache_write_tokens) AS CHAR) AS cacheWriteTokens,
      COUNT(u.cache_read_tokens) AS cacheReads, COUNT(u.cache_write_tokens) AS cacheWrites,
      CAST(SUM(CASE WHEN u.pricing_state='priced' THEN u.cost_cny END) AS CHAR) AS costCny
    FROM model_usage u JOIN jobs j ON j.id=u.job_id AND j.project_id=u.project_id
      AND COALESCE(j.thread_id,j.project_id)=COALESCE(u.thread_id,u.project_id)
    WHERE u.project_id=? AND COALESCE(u.thread_id,u.project_id)=? GROUP BY u.job_id,u.key_source`).bind(projectId, threadId).all<Group>();
  const result: Record<string, TurnUsageSummary> = Object.create(null);
  for (const row of rows.results) {
    const summary = result[row.jobId] ??= {calls: 0, failed: 0, partial: 0, inputTokens: null, outputTokens: null,
      cacheReadTokens: null, cacheWriteTokens: null, platform: null, personal: null,
      ...(row.messageId ? {messageId: row.messageId} : {}), jobStatus: row.jobStatus};
    summary.calls += row.calls; summary.failed += row.failed; summary.partial += row.partial;
    summary.cacheReadReports = (summary.cacheReadReports ?? 0) + row.cacheReads;
    summary.cacheWriteReports = (summary.cacheWriteReports ?? 0) + row.cacheWrites;
    for (const field of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const)
      summary[field] = sumReported(summary[field], row[field]);
    summary[row.source] = {calls: row.calls, priced: row.priced, incomplete: row.incomplete, pending: row.pending,
      unpriced: row.calls - row.priced - row.incomplete - row.pending, costCny: row.costCny};
  }
  return result;
}
