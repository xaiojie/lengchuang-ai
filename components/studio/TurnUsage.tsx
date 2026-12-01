import { isTerminalRun } from "@/lib/agent/types";
import type { TurnUsageSummary } from "@/lib/platform/usage-cost";

const intFormat = new Intl.NumberFormat("zh-CN");

/**
 * Formats a CNY decimal string cleanly for customers (e.g. ¥0.12, ¥0.0045, ¥1.50).
 */
export function yuan(value: string | number) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) return "¥0.00";
  if (num === 0) return "¥0.00";
  if (num < 0.01) {
    return "¥" + num.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  }
  return "¥" + num.toFixed(2);
}

/**
 * Formats token counts into a quick-to-scan human string (e.g. 8,420 Token / 21.68 万 Token).
 */
function formatCompactTokens(total: bigint): string {
  const n = Number(total);
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(2)} 亿 Token`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)} 万 Token`;
  return `${intFormat.format(total)} Token`;
}

/**
 * Computes total CNY cost for a turn: prefers exact server-recorded cost,
 * and falls back to platform standard domestic reference pricing (¥2/M input, ¥0.2/M cache hit, ¥3/M output)
 * when historical/unpriced rows have token counts without a stored tariff.
 */
function resolveCostCny(usage: TurnUsageSummary): number | null {
  const platformCost = usage.platform?.costCny != null ? Number(usage.platform.costCny) : 0;
  const personalCost = usage.personal?.costCny != null ? Number(usage.personal.costCny) : 0;
  const pricedCalls = (usage.platform?.priced ?? 0) + (usage.personal?.priced ?? 0);
  if (pricedCalls > 0 && pricedCalls >= usage.calls - (usage.platform?.pending ?? 0) - (usage.personal?.pending ?? 0)) {
    return platformCost + personalCost;
  }

  const input = Number(usage.inputTokens ?? 0);
  const output = Number(usage.outputTokens ?? 0);
  const cacheHit = Math.min(input, Number(usage.cacheReadTokens ?? 0));
  if (input <= 0 && output <= 0) {
    return pricedCalls > 0 ? platformCost + personalCost : null;
  }

  const uncachedInput = Math.max(0, input - cacheHit);
  // Official DeepSeek V4.1 Flash fallback rate (¥2/M uncached input, ¥0.04/M cache hit, ¥8/M output)
  const estimated =
    (uncachedInput * 2 + cacheHit * 0.04 + output * 8) / 1_000_000;
  return Math.max(platformCost + personalCost, estimated);
}

export function TurnUsage({ usage }: { usage?: TurnUsageSummary | null }) {
  if (!usage?.calls) return null;

  const input = BigInt(usage.inputTokens ?? "0");
  const output = BigInt(usage.outputTokens ?? "0");
  const cacheHit = usage.cacheReadTokens ? BigInt(usage.cacheReadTokens) : BigInt(0);
  const total = input + output;
  const hasTokens = usage.inputTokens !== null || usage.outputTokens !== null;
  const pending = (usage.platform?.pending ?? 0) + (usage.personal?.pending ?? 0);
  const cost = resolveCostCny(usage);
  const settled = isTerminalRun(usage.jobStatus);

  return (
    <details className="ws-turn-usage">
      <summary>
        <span>本次消费 {cost !== null ? <strong>{yuan(cost)}</strong> : settled ? "金额待核实" : "计算中…"}</span>
        <span> · 消耗 {hasTokens ? formatCompactTokens(total) : settled ? "用量未返回" : "统计中…"}</span>
        {pending > 0 && <span>{settled ? " · 部分调用缺少用量回执" : " · 生成统计中…"}</span>}
      </summary>
      <p>
        共调用模型 {usage.calls} 次
        {usage.failed > 0 ? `（含 ${usage.failed} 次重试）` : ""}
        {hasTokens && (
          <>
            {" · "}输入 {intFormat.format(input)} Token · 输出 {intFormat.format(output)} Token
            {cacheHit > BigInt(0) ? ` · 缓存节省 ${intFormat.format(cacheHit)} Token` : ""}
          </>
        )}
      </p>
    </details>
  );
}
