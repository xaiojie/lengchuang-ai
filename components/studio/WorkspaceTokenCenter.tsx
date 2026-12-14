"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Network,
  Sparkles,
  Terminal,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { TrialApiTokenView } from "@/lib/platform/fastapi-tokens";

interface TokenStatusResp extends TrialApiTokenView {
  signedIn: boolean;
}

export function WorkspaceTokenCenter({
  onRequireSignIn,
}: {
  onRequireSignIn: () => void;
}) {
  const [data, setData] = useState<TokenStatusResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState("");
  const [revealKey, setRevealKey] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api<TokenStatusResp>("/api/ecosystem/api-token");
      setData(res);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleClaim() {
    if (!data?.signedIn) {
      onRequireSignIn();
      return;
    }
    setClaiming(true);
    setError("");
    try {
      const res = await api<TokenStatusResp>("/api/ecosystem/api-token", { method: "POST" });
      setData(res);
      setRevealKey(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setClaiming(false);
    }
  }

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(id);
      setTimeout(() => setCopied((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // ignore
    }
  }

  const baseUrl = data?.apiBaseUrl || "https://www.prism-ai.cn/fastapi/v1";
  const consoleUrl = data?.consoleUrl || "https://www.prism-ai.cn/fastapi/";
  const displayKey = data?.token?.tokenValue
    ? revealKey
      ? data.token.tokenValue
      : data.token.tokenPrefix
    : data?.token?.tokenPrefix || "sk-你的棱创API令牌";

  const curlSample = `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer ${data?.token?.tokenValue || "YOUR_API_KEY"}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "deepseek-chat",
    "messages": [{"role": "user", "content": "你好，棱创 AI"}]
  }'`;

  return (
    <section className="eco-page" aria-label="API 与 Token 申请中心">
      <header className="eco-head">
        <div>
          <h1>
            <KeyRound size={20} />
            API 与 Token 申请中心
            <span className="eco-pill">新用户免费领 {data?.trialQuotaUnits ?? 1} 试用额度</span>
          </h1>
          <p>
            把大模型 API Key（OpenAI 兼容网关）与跨端 MCP 共享记忆令牌集中在一个地方，一键申请、复制即用。
          </p>
        </div>
        <a href={consoleUrl} target="_blank" rel="noopener noreferrer" className="eco-btn-ghost">
          打开完整 API 控制台 <ExternalLink size={13} />
        </a>
      </header>

      {error && (
        <p role="alert" className="ws-error" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      {loading ? (
        <div className="ws-chat-mode-empty" style={{ minHeight: 220 }}>
          <LoaderCircle size={22} className="ws-spin" />
          <p>正在读取你的 API 令牌状态…</p>
        </div>
      ) : (
        <div className="eco-token-grid">
          <article className="eco-card">
            <h2>
              <Sparkles size={17} />
              大模型统一 API Token（OpenAI 兼容）
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>
              每个棱创 AI 注册账号可一键免费领取 <strong>1 额度</strong> 试用 API Key，可直接填入 Codex、Cursor、WorkBuddy、Orca 或你自己的应用中调用 DeepSeek / Claude / Gemini 等模型。
            </p>

            <div>
              <small style={{ color: "var(--muted)", display: "block", marginBottom: 6 }}>API Base URL</small>
              <div className="eco-secret-box">
                <span>{baseUrl}</span>
                <button type="button" className="eco-btn-ghost" style={{ padding: "4px 9px" }} onClick={() => void copyText("base", baseUrl)}>
                  {copied === "base" ? <Check size={13} /> : <Copy size={13} />}
                  {copied === "base" ? "已复制" : "复制"}
                </button>
              </div>
            </div>

            {data?.claimed && data.token ? (
              <>
                <div>
                  <small style={{ color: "var(--muted)", display: "block", marginBottom: 6 }}>
                    我的试用令牌（{data.token.name} · 额度 {data.token.quotaUnits}）
                  </small>
                  <div className="eco-secret-box">
                    <span>{displayKey}</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      {data.token.tokenValue && (
                        <button
                          type="button"
                          className="eco-btn-ghost"
                          style={{ padding: "4px 8px" }}
                          aria-label={revealKey ? "隐藏完整密钥" : "显示完整密钥"}
                          onClick={() => setRevealKey((v) => !v)}
                        >
                          {revealKey ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                      )}
                      {data.token.tokenValue && (
                        <button
                          type="button"
                          className="eco-btn-primary"
                          style={{ padding: "4px 10px" }}
                          onClick={() => void copyText("key", data.token!.tokenValue!)}
                        >
                          {copied === "key" ? <Check size={13} /> : <Copy size={13} />}
                          {copied === "key" ? "已复制" : "复制 Key"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {typeof data.token.liveRemainQuota === "number" && (
                  <p className="lc-compare-note" style={{ margin: 0 }}>
                    实时剩余额度：<strong>{(data.token.liveRemainQuota / 500_000).toFixed(4)}</strong>（已用{" "}
                    {((data.token.liveUsedQuota ?? 0) / 500_000).toFixed(4)}）
                  </p>
                )}
              </>
            ) : (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" className="eco-btn-primary" disabled={claiming} onClick={() => void handleClaim()}>
                  {claiming ? <LoaderCircle size={14} className="ws-spin" /> : <KeyRound size={14} />}
                  {data?.signedIn ? `一键领取免费 ${data.trialQuotaUnits} 额度 Token` : "登录后免费领取 1 额度 Token"}
                </button>
                <a href={consoleUrl} target="_blank" rel="noopener noreferrer" className="eco-btn-ghost">
                  前往控制台管理更多额度 <ExternalLink size={13} />
                </a>
              </div>
            )}

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <small style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                  <Terminal size={12} /> 快速调用示例（curl）
                </small>
                <button type="button" className="eco-btn-ghost" style={{ padding: "3px 8px", fontSize: 11.5 }} onClick={() => void copyText("curl", curlSample)}>
                  {copied === "curl" ? <Check size={12} /> : <Copy size={12} />}
                  {copied === "curl" ? "已复制" : "复制命令"}
                </button>
              </div>
              <pre className="eco-code-pre">{curlSample}</pre>
            </div>
          </article>

          <article className="eco-card">
            <h2>
              <Network size={17} />
              多 Agent 共享记忆 MCP 令牌
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>
              用于打通 <strong>Codex、WorkBuddy、Cursor、Claude Code 与 Orca</strong> 的跨端共享记忆协议（Streamable HTTP MCP），让外部 Agent 自动读写你在棱创 AI 上的项目进展与决策记录。
            </p>
            <div>
              <small style={{ color: "var(--muted)", display: "block", marginBottom: 6 }}>MCP 服务地址</small>
              <div className="eco-secret-box">
                <span>https://www.prism-ai.cn/ai/api/mcp/memory</span>
                <button
                  type="button"
                  className="eco-btn-ghost"
                  style={{ padding: "4px 9px" }}
                  onClick={() => void copyText("mcp", "https://www.prism-ai.cn/ai/api/mcp/memory")}
                >
                  {copied === "mcp" ? <Check size={13} /> : <Copy size={13} />}
                  {copied === "mcp" ? "已复制" : "复制"}
                </button>
              </div>
            </div>
            <div style={{ marginTop: "auto", display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link href="/workspace?view=agents" prefetch={false} className="eco-btn-primary">
                <Network size={14} /> 管理 MCP 令牌与 Orca 一键安装
              </Link>
              <Link href="/workspace?view=billing&tab=credits" prefetch={false} className="eco-btn-ghost">
                查看我的统一积分余额
              </Link>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}
