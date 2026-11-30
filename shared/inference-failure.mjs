// Only classify machine-readable fields of a provider error envelope. Free text
// (including the assistant's answer or a provider's error message) can contain user data.
const embeddedCodes = new Map([
  ["context_length_exceeded", "upstream_context"],
  ["context_window_exceeded", "upstream_context"],
  ["max_context_length_exceeded", "upstream_context"],
  ["prompt_too_long", "upstream_context"],
  ["request_too_large", "upstream_context"],
  ["authentication_error", "upstream_credentials"],
  ["invalid_api_key", "upstream_credentials"],
  ["permission_error", "upstream_credentials"],
  ["permission_denied", "upstream_credentials"],
  ["insufficient_quota", "upstream_credit"],
  ["billing_error", "upstream_credit"],
  ["insufficient_balance", "upstream_credit"],
  ["rate_limit_error", "upstream_rate_limit"],
  ["rate_limit_exceeded", "upstream_rate_limit"],
  ["overloaded_error", "upstream_unavailable"],
  ["server_error", "upstream_unavailable"],
  ["api_error", "upstream_unavailable"],
]);

export function embeddedInferenceCode(data) {
  const error = data?.error;
  if (!error || typeof error !== "object" || Array.isArray(error)) return;
  return embeddedCodes.get(error.code) ?? embeddedCodes.get(error.type);
}

export const unattributedTurnFailure = "本轮生成未完成，请稍后重试。";

// Frozen receipts from both versions share a text-only wire contract. Emit and
// recognize our exact diagnostics without interpreting arbitrary runner prose.
export const upstreamFailures = Object.freeze({
  upstream_credentials: { cause:"credentials", text:"所选模型供应商拒绝了本次鉴权，请核对密钥和模型访问权限。" },
  upstream_credit: { cause:"credit", text:"所选模型供应商报告余额不足，请核对该供应商账户。" },
  upstream_rate_limit: { cause:"rate_limit", text:"模型供应商持续限流，可以稍后在本对话继续。" },
  upstream_network: { cause:"network", text:"与模型供应商的连接中断，可以稍后在本对话继续。" },
  upstream_unavailable: { cause:"provider", text:"模型供应商暂时不可用，可以稍后在本对话继续。" },
  upstream_context: { cause:"context", text:"请求超过模型供应商的上下文长度，已写入的草稿可在本对话继续修改。" },
  upstream_response: { cause:"response", text:"模型供应商没有接受请求或未返回可用答复，可以在本对话继续。" },
});
