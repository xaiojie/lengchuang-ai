import type { TurnUsageSummary } from "@/lib/platform/usage-cost";

const tokens = new Intl.NumberFormat("zh-CN");
const count = (value: string | null) => value === null ? "未报告" : tokens.format(BigInt(value));
function cacheCount(value: string | null, reports: number | undefined, calls: number) {
  return count(value) + (value !== null && reports !== undefined && reports < calls ? "（" + reports + "/" + calls + " 次回报）" : "");
}

// Keep the exact decimal amount, including sub-cent calls that would otherwise appear free.
export function yuan(value: string) {
  const [whole, fraction = ""] = value.split(".");
  const places = fraction.replace(/0+$/, "");
  return "¥" + whole + (places ? "." + places : "");
}

function costs(label: string, source: TurnUsageSummary["personal"]) {
  if (!source) return null;
  const parts = [];
  if (source.costCny !== null) parts.push((source.priced < source.calls ? "已计价部分 " : "") + yuan(source.costCny));
  if (source.unpriced) parts.push(source.unpriced + " 次未定价");
  if (source.incomplete) parts.push(source.incomplete + " 次用量不完整");
  if (source.pending) parts.push(source.pending + " 次等待用量");
  return label + " · " + parts.join("，");
}

export function TurnUsage({usage}: {usage?: TurnUsageSummary | null}) {
  if (!usage?.calls) return null;
  const amounts = [costs("平台计价", usage.platform), costs("个人密钥参考成本", usage.personal)].filter(Boolean);
  const known = usage.inputTokens !== null || usage.outputTokens !== null;
  const pending = (usage.platform?.pending ?? 0) + (usage.personal?.pending ?? 0);
  const total = BigInt(usage.inputTokens ?? "0") + BigInt(usage.outputTokens ?? "0");
  return <details className="ws-turn-usage">
    <summary>本轮用量 · {known ? (usage.partial ? "已报告 " : "") + tokens.format(total) + " token" : pending ? "等待用量" : "供应商未报告 token"}
      {amounts.map(line => <span key={line}> · {line}</span>)}</summary>
    <p>模型调用 {usage.calls} 次{usage.failed > 0 && "，失败 " + usage.failed + " 次"}。已报告输入 {count(usage.inputTokens)}，输出 {count(usage.outputTokens)}，缓存命中 {cacheCount(usage.cacheReadTokens, usage.cacheReadReports, usage.calls)}，缓存写入 {cacheCount(usage.cacheWriteTokens, usage.cacheWriteReports, usage.calls)}。</p>
    {usage.partial > 0 && <p>其中 {usage.partial} 次回报尚不完整，已显示供应商返回的字段。</p>}
    {usage.personal && <p>个人密钥由供应商结算。</p>}
  </details>;
}
