import type { PlatformDatabase } from "@/db";
import type { MeasuredUsage } from "./inference-meter";

export type PricingState = "pending" | "unpriced" | "incomplete" | "priced";
export type RateCard = {
  currency: "CNY";
  perTokens: 1000000;
  protocol: "messages" | "chat";
  input: string;
  output: string;
  cacheRead: string;
  cacheWrite: string;
  multiplier: string;
};

/**
 * Official upstream API base pricing (CNY per 1M tokens).
 * - DeepSeek: official standard/peak rates (off-peak is 50% off, giving natural margin safety).
 * - Kimi (Moonshot AI): official China API CNY rates.
 * Overridable via LC_MODEL_PRICING_CNY; final billed cost = base cost * billing multiplier.
 */
export const OFFICIAL_PRICING_CNY: Record<string, { input: string; cacheRead: string; output: string }> = {
  "deepseek/deepseek-flash": { input: "2", cacheRead: "0.04", output: "8" },
  "deepseek/deepseek-v4-pro": { input: "9", cacheRead: "0.3", output: "27" },
  "moonshotai/kimi-k2.7-code": { input: "6.5", cacheRead: "1.3", output: "27" },
  "moonshotai/kimi-k2.7-code-highspeed": { input: "13", cacheRead: "2.6", output: "54" },
  "moonshotai/kimi-k2.6": { input: "6.5", cacheRead: "1.1", output: "27" },
  "moonshotai/kimi-k3": { input: "20", cacheRead: "2", output: "100" },
  "moonshotai/kimi-k3.1-pro": { input: "13", cacheRead: "1.3", output: "68" },
};

function rate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(text)) return null;
  const [whole, fraction] = text.split(".");
  const digits = fraction?.replace(/0+$/, "");
  return digits ? whole + "." + digits : whole;
}

/**
 * Resolves the billing multiplier for a given model.
 * Priority: LC_MODEL_BILLING_MULTIPLIER[provider/model] > LC_BILLING_MULTIPLIER > "1".
 */
export function readBillingMultiplier(
  provider: string,
  model: string,
  globalMultiplier = process.env.LC_BILLING_MULTIPLIER,
  perModelConfig = process.env.LC_MODEL_BILLING_MULTIPLIER,
): string {
  const key = provider + "/" + model;
  if (perModelConfig) {
    try {
      const map = JSON.parse(perModelConfig) as Record<string, unknown>;
      const custom = map && typeof map === "object" ? rate(map[key]) : null;
      if (custom !== null && custom !== "0") return custom;
    } catch {
      // ignore invalid JSON
    }
  }
  const globalVal = rate(globalMultiplier);
  if (globalVal !== null && globalVal !== "0") return globalVal;
  return "1";
}

export function readRateCard(
  provider: string,
  model: string,
  config = process.env.LC_MODEL_PRICING_CNY,
  multiplierOverride?: string,
): RateCard | null {
  const key = provider + "/" + model;
  let tariff: Record<string, unknown> | undefined;
  if (config) {
    try {
      const parsed = JSON.parse(config)?.[key];
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) tariff = parsed;
    } catch {
      // ignore invalid env JSON and fall back to official base pricing
    }
  }
  if (!tariff && Object.hasOwn(OFFICIAL_PRICING_CNY, key)) {
    tariff = OFFICIAL_PRICING_CNY[key];
  }
  if (!tariff) return null;
  if (Object.keys(tariff).some((k) => !["input", "output", "cacheRead", "cacheWrite"].includes(k))) return null;
  const input = rate(tariff.input), output = rate(tariff.output);
  const cacheRead = Object.hasOwn(tariff, "cacheRead") ? rate(tariff.cacheRead) : input;
  const cacheWrite = Object.hasOwn(tariff, "cacheWrite") ? rate(tariff.cacheWrite) : input;
  if (input === null || output === null || cacheRead === null || cacheWrite === null) return null;
  const multiplier = multiplierOverride && rate(multiplierOverride)
    ? rate(multiplierOverride)!
    : readBillingMultiplier(provider, model);
  return {
    currency: "CNY",
    perTokens: 1000000,
    protocol: "chat",
    input,
    output,
    cacheRead,
    cacheWrite,
    multiplier,
  };
}

function rateUnits(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(6, "0"));
}

function formatScaled(amount: bigint, scaleDigits: number): string {
  const text = amount.toString().padStart(scaleDigits + 1, "0");
  const whole = text.slice(0, -scaleDigits);
  const fraction = text.slice(-scaleDigits).replace(/0+$/, "");
  return whole + (fraction ? "." + fraction : "");
}

export function multiplyRates(a: string, b: string): string {
  const unitA = rateUnits(rate(a) ?? "1");
  const unitB = rateUnits(rate(b) ?? "1");
  return formatScaled(unitA * unitB, 12);
}

export function priceUsageBreakdown(
  card: RateCard | null,
  usage: MeasuredUsage,
  complete: boolean,
  creditsPerYuan = 100,
): {
  state: PricingState;
  officialCostCny: string | null;
  billedCostCny: string | null;
  billedCredits: number | null;
  multiplier: string | null;
} {
  const { inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write } = usage;
  if (!complete || input === null || output === null) {
    return { state: "incomplete", officialCostCny: null, billedCostCny: null, billedCredits: null, multiplier: card?.multiplier ?? null };
  }
  if (!card) {
    return { state: "unpriced", officialCostCny: null, billedCostCny: null, billedCredits: null, multiplier: null };
  }
  let ordinary = BigInt(input);
  if (card.protocol === "chat") {
    ordinary -= BigInt(read ?? 0) + BigInt(write ?? 0);
    if (ordinary < BigInt(0)) ordinary = BigInt(0);
  }
  // Base amount has scale 10^12 (6 decimal rate * 10^6 per-million divisor).
  const baseAmount =
    ordinary * rateUnits(card.input) +
    BigInt(read ?? 0) * rateUnits(card.cacheRead) +
    BigInt(write ?? 0) * rateUnits(card.cacheWrite) +
    BigInt(output) * rateUnits(card.output);
  const multStr = rate(card.multiplier) ?? "1";
  const multUnits = rateUnits(multStr);
  const billedAmount = baseAmount * multUnits; // scale 10^18

  const officialCostCny = formatScaled(baseAmount, 12);
  const billedCostCny = formatScaled(billedAmount, 18);
  const rateScale = BigInt(Math.max(1, Math.trunc(creditsPerYuan)));
  const SCALE_18 = BigInt("1000000000000000000");
  // Ceiling division in BigInt: ceil(billedAmount * creditsPerYuan / 10^18)
  const scaledCredits = billedAmount * rateScale;
  const billedCreditsBig = scaledCredits === BigInt(0)
    ? BigInt(0)
    : (scaledCredits + SCALE_18 - BigInt(1)) / SCALE_18;

  return {
    state: "priced",
    officialCostCny,
    billedCostCny,
    billedCredits: Number(billedCreditsBig),
    multiplier: multStr,
  };
}

export function priceUsage(
  card: RateCard | null,
  usage: MeasuredUsage,
  complete: boolean,
): { state: PricingState; costCny: string | null } {
  const breakdown = priceUsageBreakdown(card, usage, complete);
  return { state: breakdown.state, costCny: breakdown.billedCostCny };
}

type Counters = { inputTokens: string | null; outputTokens: string | null; cacheReadTokens: string | null; cacheWriteTokens: string | null };
type SourceCost = { calls: number; priced: number; incomplete: number; unpriced: number; pending: number; costCny: string | null };
export type TurnUsageSummary = Counters & {
  calls: number; failed: number; partial: number; platform: SourceCost | null; personal: SourceCost | null;
  messageId?: string; jobStatus?: string;
  cacheReadReports?: number; cacheWriteReports?: number;
};

// Preserve reported input token total across protocols.
export const reportedInputSql = `CASE WHEN u.provider='deepseek' AND u.cache_write_tokens IS NOT NULL THEN
  COALESCE(u.input_tokens,0) + COALESCE(u.cache_read_tokens,0) + COALESCE(u.cache_write_tokens,0)
  ELSE u.input_tokens END`;

function sumReported(a: string | null, b: string | null) {
  return b === null ? a : String(BigInt(a ?? "0") + BigInt(b));
}

export async function getTurnUsage(db: PlatformDatabase, projectId: string, threadId: string): Promise<Record<string, TurnUsageSummary>> {
  type Group = Counters & Omit<SourceCost, "unpriced"> & {
    jobId: string; messageId: string | null; jobStatus: string;
    source: "personal" | "platform"; failed: number; partial: number; cacheReads: number; cacheWrites: number;
  };
  const rows = await db.prepare(`SELECT u.job_id AS jobId, MAX(j.message_id) AS messageId, MAX(j.status) AS jobStatus,
      u.key_source AS source, COUNT(*) AS calls,
      SUM(CASE WHEN u.status='failure' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN u.status='pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN u.pricing_state='priced' AND u.cost_cny IS NOT NULL THEN 1 ELSE 0 END) AS priced,
      SUM(CASE WHEN u.status<>'pending' AND (u.pricing_state='incomplete' OR
        (u.pricing_state IS NULL AND (u.status='failure' OR u.input_tokens IS NULL OR u.output_tokens IS NULL))) THEN 1 ELSE 0 END) AS incomplete,
      SUM(CASE WHEN u.status='pending' OR u.pricing_state='incomplete' OR (u.status='failure' AND u.pricing_state IS NULL) OR u.input_tokens IS NULL OR u.output_tokens IS NULL
        THEN 1 ELSE 0 END) AS partial,
      CAST(SUM(${reportedInputSql}) AS CHAR) AS inputTokens, CAST(SUM(u.output_tokens) AS CHAR) AS outputTokens,
      CAST(SUM(u.cache_read_tokens) AS CHAR) AS cacheReadTokens, CAST(SUM(u.cache_write_tokens) AS CHAR) AS cacheWriteTokens,
      COUNT(u.cache_read_tokens) AS cacheReads, COUNT(u.cache_write_tokens) AS cacheWrites,
      CAST(SUM(CASE WHEN u.pricing_state='priced' THEN u.cost_cny END) AS CHAR) AS costCny
    FROM model_usage u JOIN jobs j ON j.id=u.job_id AND j.project_id=u.project_id
      AND COALESCE(j.thread_id,j.project_id)=COALESCE(u.thread_id,u.project_id)
    WHERE u.project_id=? AND COALESCE(u.thread_id,u.project_id)=? GROUP BY u.job_id,u.key_source`).bind(projectId, threadId).all<Group>();
  const result: Record<string, TurnUsageSummary> = Object.create(null);
  for (const row of rows.results) {
    const summary = result[row.jobId] ??= {
      calls: 0, failed: 0, partial: 0, inputTokens: null, outputTokens: null,
      cacheReadTokens: null, cacheWriteTokens: null, platform: null, personal: null,
      ...(row.messageId ? { messageId: row.messageId } : {}), jobStatus: row.jobStatus,
    };
    summary.calls += row.calls; summary.failed += row.failed; summary.partial += row.partial;
    summary.cacheReadReports = (summary.cacheReadReports ?? 0) + row.cacheReads;
    summary.cacheWriteReports = (summary.cacheWriteReports ?? 0) + row.cacheWrites;
    for (const field of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const)
      summary[field] = sumReported(summary[field], row[field]);
    summary[row.source] = {
      calls: row.calls, priced: row.priced, incomplete: row.incomplete, pending: row.pending,
      unpriced: row.calls - row.priced - row.incomplete - row.pending, costCny: row.costCny,
    };
  }
  return result;
}

export async function getProjectTotalCredits(db: PlatformDatabase, projectId: string): Promise<number> {
  try {
    const row = await db
      .prepare(
        "SELECT COALESCE(SUM(billed_credits), 0) AS totalCredits FROM model_usage WHERE project_id = ? AND status = 'success'",
      )
      .bind(projectId)
      .first<{ totalCredits: number | string | null }>();
    const val = Number(row?.totalCredits ?? 0);
    return Number.isFinite(val) && val > 0 ? Math.trunc(val) : 0;
  } catch {
    return 0;
  }
}

export async function getChatSessionTotalCredits(db: PlatformDatabase, assistantMessageIds: string[]): Promise<number> {
  if (!assistantMessageIds.length) return 0;
  try {
    const refIds = assistantMessageIds.map((id) => `chat:${id}`);
    const placeholders = refIds.map(() => "?").join(",");
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(-delta_credits), 0) AS totalCredits FROM credit_ledger WHERE ref_type = 'usage' AND ref_id IN (${placeholders})`,
      )
      .bind(...refIds)
      .first<{ totalCredits: number | string | null }>();
    const val = Number(row?.totalCredits ?? 0);
    return Number.isFinite(val) && val > 0 ? Math.trunc(val) : 0;
  } catch {
    return 0;
  }
}
