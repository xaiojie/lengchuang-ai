"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ExternalLink,
  Globe,
  LoaderCircle,
  Newspaper,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { PrismNewsDigest } from "@/lib/platform/prism-news";

export function WorkspaceNews({
  signedIn,
  onAskAiAnalyze,
  onRequireSignIn,
}: {
  signedIn: boolean;
  onAskAiAnalyze?: (prompt: string) => void;
  onRequireSignIn?: () => void;
}) {
  const [mode, setMode] = useState<"digest" | "portal">("digest");
  const [digest, setDigest] = useState<PrismNewsDigest | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [portalUrl, setPortalUrl] = useState("https://www.prism-ai.cn/prism_news/");
  const [ssoReady, setSsoReady] = useState(false);

  const loadDigest = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const data = await api<PrismNewsDigest>(`/api/ecosystem/news${force ? "?refresh=1" : ""}`);
      setDigest(data);
      if (data.portalUrl) setPortalUrl(data.portalUrl);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDigest(false);
  }, [loadDigest]);

  async function openFullPortal() {
    setMode("portal");
    if (!signedIn) return;
    try {
      const res = await api<{ ssoUrl: string }>("/api/ecosystem/sso-ticket", { target: "prism_news" });
      if (res.ssoUrl) {
        setPortalUrl(res.ssoUrl);
        setSsoReady(true);
      }
    } catch {
      setSsoReady(false);
    }
  }

  return (
    <section className="eco-page" aria-label="棱视资讯">
      <header className="eco-head">
        <div>
          <h1>
            <Newspaper size={20} />
            棱视资讯
            <span className="eco-pill">共享账号与积分 · 等 AI 干活刷热点</span>
          </h1>
          <p>
            深度整合棱视资讯全球快讯与 AI 每日摘要，支持一键将任意热点发回棱创 AI 对话做深度解读或创意延展。
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="eco-tabs" role="tablist" aria-label="棱视资讯模式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "digest"}
              className={`eco-tab${mode === "digest" ? " is-active" : ""}`}
              onClick={() => setMode("digest")}
            >
              <Sparkles size={14} /> AI 精选速览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "portal"}
              className={`eco-tab${mode === "portal" ? " is-active" : ""}`}
              onClick={() => void openFullPortal()}
            >
              <Globe size={14} /> 完整棱视资讯
            </button>
          </div>
          {mode === "digest" && (
            <button
              type="button"
              className="eco-btn-ghost"
              disabled={loading}
              onClick={() => void loadDigest(true)}
            >
              <RefreshCw size={14} className={loading ? "ws-spin" : ""} /> 刷新
            </button>
          )}
        </div>
      </header>

      {error && (
        <p role="alert" className="ws-error" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      {mode === "digest" ? (
        loading ? (
          <div className="ws-chat-mode-empty" style={{ minHeight: 240 }}>
            <LoaderCircle size={22} className="ws-spin" />
            <p>正在拉取棱视资讯最新热点与 AI 摘要…</p>
          </div>
        ) : (
          <>
            {digest?.dailySummary && (
              <div className="eco-news-summary">
                <strong style={{ display: "block", marginBottom: 6 }}>今日全球媒体 AI 摘要</strong>
                <div style={{ whiteSpace: "pre-wrap" }}>{digest.dailySummary}</div>
              </div>
            )}

            {digest?.categories && digest.categories.length > 0 && (
              <div className="eco-cats" aria-label="资讯分类">
                <button
                  type="button"
                  className={`eco-cat-chip${selectedCategory === "" ? " is-active" : ""}`}
                  onClick={() => setSelectedCategory("")}
                >
                  全部热点 ({digest.items.length})
                </button>
                {digest.categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`eco-cat-chip${selectedCategory === cat ? " is-active" : ""}`}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {digest && digest.items.length > 0 ? (
              <div className="eco-news-grid">
                {digest.items
                  .filter((item) => !selectedCategory || item.category === selectedCategory)
                  .map((item) => (
                  <article key={item.id} className="eco-news-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span className="eco-pill">{item.category}</span>
                      <small style={{ color: "var(--muted)" }}>{item.source}</small>
                    </div>
                    <h3>{item.title}</h3>
                    {item.summary && <p>{item.summary}</p>}
                    <div className="eco-news-foot">
                      <a href={item.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", textDecoration: "none" }}>
                        查看原文 <ExternalLink size={11} style={{ display: "inline" }} />
                      </a>
                      {onAskAiAnalyze && (
                        <button
                          type="button"
                          className="eco-btn-ghost"
                          style={{ padding: "4px 9px", fontSize: 11.5 }}
                          onClick={() =>
                            onAskAiAnalyze(
                              `请结合棱视资讯的这条热点帮我做深度解读，并分析它带来的商业或产品机会：\n「${item.title}」\n${item.summary}`,
                            )
                          }
                        >
                          <Sparkles size={12} /> 交给 AI 解读
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="eco-card" style={{ alignItems: "center", textAlign: "center", padding: 36 }}>
                <p style={{ margin: 0, color: "var(--muted)" }}>
                  精选快讯通道暂时繁忙，你可以直接切换到「完整棱视资讯」在工作台内完整浏览。
                </p>
                <button type="button" className="eco-btn-primary" onClick={() => void openFullPortal()}>
                  <Globe size={14} /> 打开完整棱视资讯
                </button>
              </div>
            )}
          </>
        )
      ) : (
        <div className="eco-iframe-wrap">
          <div className="eco-iframe-bar">
            <span>
              {ssoReady
                ? "已携带棱创统一账号免登票据接入棱视资讯"
                : signedIn
                  ? "正在工作台内无缝呈现棱视资讯（与棱创 AI 共享账号与积分体系）"
                  : "访客浏览模式，登录棱创 AI 账号后可共享积分与订阅"}
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              {!signedIn && onRequireSignIn && (
                <button type="button" className="eco-btn-primary" style={{ padding: "4px 10px", fontSize: 12 }} onClick={onRequireSignIn}>
                  登录同步积分
                </button>
              )}
              <a
                href={portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="eco-btn-ghost"
                style={{ padding: "4px 10px", fontSize: 12 }}
              >
                新标签打开 <ExternalLink size={12} />
              </a>
            </div>
          </div>
          <iframe src={portalUrl} title="棱视资讯" className="eco-iframe" />
        </div>
      )}
    </section>
  );
}
