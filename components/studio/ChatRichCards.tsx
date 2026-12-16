"use client";

import Link from "next/link";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Layers,
  Newspaper,
  ShoppingBag,
  Sparkles,
  Store,
} from "lucide-react";
import type { LcCardPayload } from "@/lib/agent/auto-router";
import { MessageText } from "./MessageText";

interface ParsedSegment {
  kind: "markdown" | "card";
  text?: string;
  card?: LcCardPayload;
}

export function splitRichMessageContent(raw: string): ParsedSegment[] {
  if (!raw || !raw.includes("```lc-card")) {
    return [{ kind: "markdown", text: raw }];
  }
  const segments: ParsedSegment[] = [];
  const regex = /```lc-card\s*\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const before = raw.slice(lastIndex, match.index).trim();
    if (before) segments.push({ kind: "markdown", text: before });
    try {
      const parsed = JSON.parse(match[1].trim()) as LcCardPayload;
      if (parsed && typeof parsed === "object" && "type" in parsed) {
        segments.push({ kind: "card", card: parsed });
      }
    } catch {
      // Incomplete JSON while streaming — hide raw block until valid
    }
    lastIndex = match.index + match[0].length;
  }
  const after = raw.slice(lastIndex).trim();
  if (after) {
    // Strip partial trailing unclosed ```lc-card block during streaming
    const openIdx = after.indexOf("```lc-card");
    const cleanAfter = openIdx >= 0 ? after.slice(0, openIdx).trim() : after;
    if (cleanAfter) segments.push({ kind: "markdown", text: cleanAfter });
  }
  return segments;
}

function RichCardBlock({ card }: { card: LcCardPayload }) {
  if (card.type === "shopping_compare") {
    const { query, shippingCents, mallItems, jdOffers, taobaoOffers, pddOffers = [], disclaimer } = card.data;
    return (
      <section className="lc-rich-card" aria-label={`四平台比价：${query}`}>
        <div className="lc-rich-card-head">
          <div className="lc-rich-card-title">
            <ShoppingBag size={15} />
            <span>四平台智能比价 · 「{query}」</span>
          </div>
          <Link href={`/workspace?view=mall&q=${encodeURIComponent(query)}`} prefetch={false} className="eco-btn-primary">
            <Store size={13} />
            在棱创商城逛更多
          </Link>
        </div>

        <div className="lc-compare-cols">
          <div className="lc-compare-col is-highlight">
            <h4>
              <span>棱创商城（免登直购）</span>
              <span className="eco-pill">运费 ¥{(shippingCents / 100).toFixed(0)}</span>
            </h4>
            {mallItems.length === 0 ? (
              <p className="lc-compare-note">暂未匹配到完全同名现货，可点击上方进入商城按分类浏览。</p>
            ) : (
              mallItems.slice(0, 4).map((item) => (
                <div key={item.sku} className="lc-compare-item">
                  <Link href={`/workspace?view=mall&q=${encodeURIComponent(item.sku)}`} prefetch={false}>
                    {item.name}
                  </Link>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ color: "#e11d48" }}>¥{item.priceYuan}</strong>
                    <span className="lc-compare-note">
                      货号 {item.sku}{item.stock !== null ? ` · 余 ${item.stock}` : ""}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="lc-compare-col">
            <h4>
              <span>京东参考</span>
              <span className="lc-compare-note">外部比价</span>
            </h4>
            {jdOffers.map((offer, idx) => (
              <div key={`jd-${idx}`} className="lc-compare-item">
                <a href={offer.url} target="_blank" rel="noopener noreferrer">
                  {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                </a>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <strong>{offer.priceText}</strong>
                  <span className="lc-compare-note">{offer.merchant || "京东"}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="lc-compare-col">
            <h4>
              <span>淘宝 / 天猫参考</span>
              <span className="lc-compare-note">外部比价</span>
            </h4>
            {taobaoOffers.map((offer, idx) => (
              <div key={`tb-${idx}`} className="lc-compare-item">
                <a href={offer.url} target="_blank" rel="noopener noreferrer">
                  {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                </a>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <strong>{offer.priceText}</strong>
                  <span className="lc-compare-note">{offer.merchant || "淘宝/天猫"}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="lc-compare-col">
            <h4>
              <span>拼多多参考</span>
              <span className="lc-compare-note">外部比价</span>
            </h4>
            {pddOffers.map((offer, idx) => (
              <div key={`pdd-${idx}`} className="lc-compare-item">
                <a href={offer.url} target="_blank" rel="noopener noreferrer">
                  {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                </a>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <strong>{offer.priceText}</strong>
                  <span className="lc-compare-note">{offer.merchant || "拼多多"}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="lc-compare-note" style={{ margin: 0 }}>{disclaimer}</p>
      </section>
    );
  }

  if (card.type === "news_digest") {
    const { items, dailySummary } = card.data;
    return (
      <section className="lc-rich-card" aria-label="棱视资讯速览">
        <div className="lc-rich-card-head">
          <div className="lc-rich-card-title">
            <Newspaper size={15} />
            <span>棱视资讯 · 实时热点</span>
          </div>
          <Link href="/workspace?view=news" prefetch={false} className="eco-btn-ghost">
            打开完整棱视资讯 <ArrowRight size={13} />
          </Link>
        </div>
        {dailySummary && (
          <div className="eco-news-summary" style={{ padding: "10px 12px", fontSize: 12.5 }}>
            {dailySummary.slice(0, 260)}
          </div>
        )}
        <div className="lc-agent-tree">
          {items.slice(0, 5).map((item) => (
            <div key={item.id} className="lc-agent-node">
              <div>
                <strong>{item.title}</strong>
                <span>{item.source} · {item.category}</span>
              </div>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="eco-btn-ghost"
                style={{ padding: "4px 8px", fontSize: 11.5 }}
              >
                原文 <ExternalLink size={11} />
              </a>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (card.type === "multi_agent_plan") {
    return (
      <section className="lc-rich-card" aria-label="多 Agent 并行协调记录">
        <div className="lc-rich-card-head">
          <div className="lc-rich-card-title">
            <Layers size={15} />
            <span>{card.data.coordinator}</span>
          </div>
          <span className="eco-pill">并行调度 {card.data.subtasks.length} 路 Agent</span>
        </div>
        <div className="lc-agent-tree">
          {card.data.subtasks.map((sub) => (
            <div key={sub.id} className="lc-agent-node">
              <div>
                <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Bot size={13} />
                  {sub.agentName} · {sub.role}
                </strong>
                <span>{sub.summary}</span>
              </div>
              <span className="eco-pill" style={{ whiteSpace: "nowrap" }}>
                <CheckCircle2 size={11} /> {sub.durationMs}ms
              </span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (card.type === "action_handoff") {
    const { kind, title, description, ctaLabel, href } = card.data;
    const Icon = kind === "video" ? Film : kind === "image" ? ImageIcon : Sparkles;
    return (
      <section className="lc-rich-card lc-handoff-card" aria-label={title}>
        <div>
          <div className="lc-rich-card-title">
            <Icon size={15} />
            <span>{title}</span>
          </div>
          <p className="lc-compare-note" style={{ margin: "4px 0 0" }}>{description}</p>
        </div>
        <Link href={href} prefetch={false} className="eco-btn-primary">
          {ctaLabel} <ArrowRight size={13} />
        </Link>
      </section>
    );
  }

  return null;
}

export function RichMessageContent({ text }: { text: string }) {
  const segments = splitRichMessageContent(text);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === "card" && seg.card ? (
          <RichCardBlock key={`card-${idx}`} card={seg.card} />
        ) : seg.text ? (
          <MessageText key={`md-${idx}`} text={seg.text} />
        ) : null,
      )}
    </>
  );
}
