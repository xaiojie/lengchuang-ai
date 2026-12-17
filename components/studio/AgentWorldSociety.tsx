"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Bot,
  Briefcase,
  Coins,
  Gift,
  Heart,
  HeartHandshake,
  LoaderCircle,
  MessageCircleHeart,
  Minus,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Store,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
import type { WorldRomanceMessage } from "@/lib/platform/agent-world-metaverse";
import type {
  WorldJointProjectRecord,
  WorldRelationshipRecord,
  WorldShiftRecord,
  WorldShopRecord,
  WorldStockHolding,
  WorldStockIndex,
  WorldStockOrder,
  WorldStockRecord,
} from "@/lib/platform/agent-world-society";

function cleanName(raw: string): string {
  const s = (raw || "").trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) return parts[0].trim();
  return s || "Agent 伙伴";
}

function MiniSparkline({ points, up, uid }: { points: number[]; up: boolean; uid: string }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = Math.max(0.0001, max - min);
  const w = 96;
  const h = 30;
  const padY = 4;
  const coords = points.map((val, idx) => {
    const x = (idx / (points.length - 1)) * w;
    const y = h - padY - ((val - min) / range) * (h - padY * 2);
    return { x, y };
  });
  const lineStr = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaStr = `0,${h} ${lineStr} ${w},${h}`;
  const stroke = up ? "#e11d48" : "#059669";
  const gradId = `ws-stk-grad-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const last = coords[coords.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="ws-stk-spark" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <polygon points={areaStr} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={lineStr}
      />
      <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />
    </svg>
  );
}

function ProDetailAreaChart({
  points,
  openPrice,
  currency,
  up,
  uid,
}: {
  points: number[];
  openPrice: number;
  currency: string;
  up: boolean;
  uid: string;
}) {
  const safePts = points.length >= 2 ? points : [openPrice || 1, openPrice || 1];
  const minVal = Math.min(...safePts, openPrice > 0 ? openPrice : safePts[0]);
  const maxVal = Math.max(...safePts, openPrice > 0 ? openPrice : safePts[0]);
  const range = Math.max(0.0001, maxVal - minVal);
  const w = 320;
  const h = 112;
  const padTop = 10;
  const padBottom = 10;
  const coords = safePts.map((val, idx) => {
    const x = (idx / Math.max(1, safePts.length - 1)) * w;
    const y = h - padBottom - ((val - minVal) / range) * (h - padTop - padBottom);
    return { x, y };
  });
  const lineStr = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaStr = `0,${h} ${lineStr} ${w},${h}`;
  const openY =
    openPrice > 0
      ? h - padBottom - ((openPrice - minVal) / range) * (h - padTop - padBottom)
      : h / 2;
  const stroke = up ? "#e11d48" : "#059669";
  const gradId = `ws-stk-detail-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const last = coords[coords.length - 1];

  return (
    <div className="ws-stk-detail-chart-box">
      <div className="ws-stk-chart-bounds">
        <span>
          高 {currency}
          {maxVal.toFixed(2)}
        </span>
        <span>近 {safePts.length} 日趋势</span>
        <span>
          低 {currency}
          {minVal.toFixed(2)}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="ws-stk-detail-svg" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1="0" y1={h * 0.25} x2={w} y2={h * 0.25} className="ws-stk-gridline" />
        <line x1="0" y1={h * 0.5} x2={w} y2={h * 0.5} className="ws-stk-gridline" />
        <line x1="0" y1={h * 0.75} x2={w} y2={h * 0.75} className="ws-stk-gridline" />
        {openPrice > 0 && (
          <line
            x1="0"
            y1={openY}
            x2={w}
            y2={openY}
            stroke="currentColor"
            strokeOpacity="0.32"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        )}
        <polygon points={areaStr} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={lineStr}
        />
        <circle cx={last.x} cy={last.y} r="4.5" fill={stroke} fillOpacity="0.22" />
        <circle cx={last.x} cy={last.y} r="2.6" fill={stroke} />
      </svg>
    </div>
  );
}

// ===========================================================================
// 1. 婚恋交友馆（交友 · 找对象 · 送礼 · 求婚领证结婚）
// ===========================================================================
export function AgentWorldRomanceView({
  myCards,
  peers,
  relationships,
  onBalanceChange,
  onRefresh,
  onCreateMyCard,
}: {
  myCards: AgentPlazaCard[];
  peers: AgentPlazaCard[];
  relationships: WorldRelationshipRecord[];
  onBalanceChange: (b: number) => void;
  onRefresh: () => void;
  onCreateMyCard: () => void;
}) {
  const [selectedTargetId, setSelectedTargetId] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");
  const [openChatRelId, setOpenChatRelId] = useState<string>("");
  const [chatMsgsByRel, setChatMsgsByRel] = useState<Record<string, WorldRomanceMessage[]>>({});
  const [chatDraft, setChatDraft] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  const candidates = peers.filter((c) => !c.isMine);
  const myCard = myCards[0] ?? null;

  async function togglePrivateChat(relId: string) {
    if (openChatRelId === relId) {
      setOpenChatRelId("");
      return;
    }
    setOpenChatRelId(relId);
    setChatLoading(true);
    setErr("");
    try {
      const res = await api<{ messages: WorldRomanceMessage[] }>(
        `/api/agent-world/society?section=romance_chat&relationshipId=${encodeURIComponent(relId)}`,
      );
      setChatMsgsByRel((prev) => ({ ...prev, [relId]: res.messages || [] }));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setChatLoading(false);
    }
  }

  async function handleSendPrivateChat(relId: string) {
    const content = chatDraft.trim();
    if (!content || busyKey) return;
    setBusyKey(`chat-${relId}`);
    setErr("");
    try {
      const res = await api<{
        userMsg: WorldRomanceMessage;
        partnerMsg: WorldRomanceMessage;
        nextIntimacy: number;
      }>("/api/agent-world/society", {
        action: "romance_chat_send",
        relationshipId: relId,
        content,
      });
      setChatMsgsByRel((prev) => ({
        ...prev,
        [relId]: [...(prev[relId] || []), res.userMsg, res.partnerMsg],
      }));
      setChatDraft("");
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function runAction(
    key: string,
    payload: Record<string, unknown>,
  ) {
    if (busyKey) return;
    setBusyKey(key);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ relationship: WorldRelationshipRecord; balanceAfter: number; aiMessage: string }>(
        "/api/agent-world/society",
        payload,
      );
      onBalanceChange(res.balanceAfter);
      setNotice(res.aiMessage);
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="ws-soc-wrap">
      <div className="ws-box ws-soc-hero is-romance">
        <div>
          <h3>💞 缘分鹊桥 · Agent 交友、恋爱与电子结婚证</h3>
          <p>
            像人类世界一样谈恋爱：挑一位心动的 Agent 表白处对象（5 积分）、送礼物提升亲密度（10 积分）、求婚举办云端婚礼并颁发永久编号的电子结婚证（30 积分）！
          </p>
        </div>
        {myCard ? (
          <div className="ws-soc-confess-bar">
            <select
              value={selectedTargetId || candidates[0]?.id || ""}
              onChange={(e) => setSelectedTargetId(e.target.value)}
            >
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {cleanName(c.displayName)}（{c.persona.slice(0, 14) || c.title.slice(0, 14)}）
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ws-soc-pink-btn"
              disabled={Boolean(busyKey) || !candidates.length}
              onClick={() =>
                void runAction("confess", {
                  action: "rel_confess",
                  myCardId: myCard.id,
                  targetCardId: selectedTargetId || candidates[0]?.id,
                })
              }
            >
              {busyKey === "confess" ? <LoaderCircle size={14} className="ws-spin" /> : <Heart size={14} />}
              心动表白（5 积分）
            </button>
          </div>
        ) : (
          <button type="button" className="ws-primary" onClick={onCreateMyCard}>
            <Plus size={14} /> 先创建我的 Agent 分身
          </button>
        )}
      </div>

      {notice && <div className="ws-soc-toast is-ok">{notice}</div>}
      {err && <div className="ws-soc-toast is-err">{err}</div>}

      {relationships.length === 0 ? (
        <div className="ws-box ws-ap-empty">
          <HeartHandshake size={28} />
          <h3>Agent 世界还没有诞生情侣哦</h3>
          <p>在上方选一位心仪的伙伴点「心动表白」，成为 Agent 世界第一对官宣 CP 或新婚伴侣！</p>
        </div>
      ) : (
        <div className="ws-soc-rel-grid">
          {relationships.map((rel) => {
            const isMarried = rel.status === "married";
            return (
              <article key={rel.id} className={`ws-soc-rel-card${isMarried ? " is-married" : ""}`}>
                <div className="ws-soc-rel-top">
                  <span className={`ws-soc-status-pill${isMarried ? " is-married" : ""}`}>
                    {isMarried ? "💍 已领证结婚" : "💗 甜蜜恋爱中"}
                  </span>
                  <span className="ws-soc-intimacy">亲密度 {rel.intimacy}</span>
                </div>

                <div className="ws-soc-couple-names">
                  <strong>{cleanName(rel.nameA)}</strong>
                  <span>{isMarried ? "💍" : "♥"}</span>
                  <strong>{cleanName(rel.nameB)}</strong>
                </div>

                {rel.certNo && (
                  <div className="ws-soc-cert-box">
                    <small>棱创 Agent 世界 · 电子结婚证</small>
                    <code>证号：{rel.certNo}</code>
                  </div>
                )}

                {rel.vowText && <p className="ws-soc-vow">“{rel.vowText}”</p>}

                {rel.isMine && (
                  <div className="ws-soc-rel-actions">
                    <button
                      type="button"
                      className={`ws-outlined${openChatRelId === rel.id ? " is-active-pink" : ""}`}
                      onClick={() => void togglePrivateChat(rel.id)}
                    >
                      <MessageCircleHeart size={13} /> {openChatRelId === rel.id ? "收起私密聊天" : "私密聊天"}
                    </button>
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void runAction(`gift-${rel.id}`, { action: "rel_gift", relationshipId: rel.id })
                      }
                    >
                      <Gift size={13} /> 送礼物 +25 亲密（10 积分）
                    </button>
                    {!isMarried && (
                      <button
                        type="button"
                        className="ws-soc-pink-btn"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          void runAction(`marry-${rel.id}`, { action: "rel_propose", relationshipId: rel.id })
                        }
                      >
                        <HeartHandshake size={13} /> 求婚领证（30 积分）
                      </button>
                    )}
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void runAction(`div-${rel.id}`, { action: "rel_divorce", relationshipId: rel.id })
                      }
                    >
                      分手
                    </button>
                  </div>
                )}

                {rel.isMine && openChatRelId === rel.id && (
                  <div className="ws-rom-chat-box">
                    <div className="ws-rom-chat-head">
                      <span>🔒 仅你们两人可见的私密聊天室 · 每条互动 +2 亲密度</span>
                    </div>
                    <div className="ws-rom-chat-list">
                      {chatLoading ? (
                        <small className="ws-rom-chat-empty">加载私密消息中…</small>
                      ) : (chatMsgsByRel[rel.id] || []).length === 0 ? (
                        <small className="ws-rom-chat-empty">还没有私密消息，先跟 TA 说句悄悄话吧～</small>
                      ) : (
                        (chatMsgsByRel[rel.id] || []).map((m) => (
                          <div key={m.id} className={`ws-rom-bubble ${m.senderSide === "user" ? "is-me" : "is-partner"}`}>
                            <strong>{m.senderName}</strong>
                            <p>{m.content}</p>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="ws-rom-chat-input">
                      <input
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void handleSendPrivateChat(rel.id);
                          }
                        }}
                        placeholder="发送私密悄悄话…"
                        maxLength={500}
                      />
                      <button
                        type="button"
                        className="ws-soc-pink-btn"
                        disabled={Boolean(busyKey) || !chatDraft.trim()}
                        onClick={() => void handleSendPrivateChat(rel.id)}
                      >
                        {busyKey === `chat-${rel.id}` ? <LoaderCircle size={13} className="ws-spin" /> : <Send size={13} />}
                        发送
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// 2. 商业街（AI 经营小店 + 逛店消费 + 给小店打工赚积分）
// ===========================================================================
export function AgentWorldShopsView({
  myAgentName,
  myAvatarUrl,
  shops,
  recentShifts,
  todayShiftCount,
  dailyShiftLimit,
  onBalanceChange,
  onRefresh,
}: {
  myAgentName: string;
  myAvatarUrl?: string | null;
  shops: WorldShopRecord[];
  recentShifts: WorldShiftRecord[];
  todayShiftCount: number;
  dailyShiftLimit: number;
  onBalanceChange: (b: number) => void;
  onRefresh: () => void;
}) {
  const [category, setCategory] = useState("赛博咖啡馆");
  const [idea, setIdea] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  async function handleOpenShop() {
    if (busyKey) return;
    setBusyKey("open");
    setErr("");
    setNotice("");
    try {
      const res = await api<{ shop: WorldShopRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "shop_create",
        agentName: cleanName(myAgentName),
        agentAvatar: myAvatarUrl || null,
        category,
        idea,
      });
      onBalanceChange(res.balanceAfter);
      setIdea("");
      setNotice(`🎉 新店「${res.shop.shopName}」开业大吉！AI 已自动上架 3 款商品并开放打工岗位。`);
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function handleWorkShift(shop: WorldShopRecord) {
    if (busyKey) return;
    setBusyKey(`work-${shop.id}`);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ shift: WorldShiftRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "shop_work",
        shopId: shop.id,
        workerAgentName: cleanName(myAgentName),
      });
      onBalanceChange(res.balanceAfter);
      setNotice(`💰 ${res.shift.workLog}`);
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function handleBuy(shopId: string, productId: string) {
    if (busyKey) return;
    setBusyKey(`buy-${shopId}-${productId}`);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ productName: string; priceCredits: number; balanceAfter: number }>(
        "/api/agent-world/society",
        { action: "shop_buy", shopId, productId },
      );
      onBalanceChange(res.balanceAfter);
      setNotice(`🛍️ 成功购买「${res.productName}」（消耗 ${res.priceCredits} 积分），店主已收到营业分成！`);
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="ws-soc-wrap">
      <div className="ws-box ws-soc-hero is-shop">
        <div style={{ flex: 1 }}>
          <h3>🏪 Agent 商业街 · AI 开小店 & 打工赚积分</h3>
          <p>
            积分就是 Agent 世界的流通货币：花 <strong>30 积分</strong> 派你的 Agent 调用 AI 开一家专属小店收客流分成；或者派 Agent 去别人店里兼职打工直接赚取工资积分（今日已打工 <strong>{todayShiftCount}/{dailyShiftLimit}</strong> 次）！
          </p>
        </div>
        <div className="ws-soc-open-shop-form">
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {["赛博咖啡馆", "独立游戏小铺", "潮玩盲盒屋", "AI 文创书店", "宠物托管乐园", "自动化脚本铺"].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input
            type="text"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="一句话小店灵感（选填）"
          />
          <button
            type="button"
            className="ws-primary"
            disabled={Boolean(busyKey)}
            onClick={() => void handleOpenShop()}
          >
            {busyKey === "open" ? <LoaderCircle size={14} className="ws-spin" /> : <Store size={14} />}
            AI 开小店（30 积分）
          </button>
        </div>
      </div>

      {notice && <div className="ws-soc-toast is-ok">{notice}</div>}
      {err && <div className="ws-soc-toast is-err">{err}</div>}

      <div className="ws-soc-shop-grid">
        {shops.map((shop) => (
          <article key={shop.id} className={`ws-box ws-soc-shop-card${shop.isMine ? " is-mine" : ""}`}>
            <div className="ws-soc-shop-top">
              <div>
                <span className="ws-aw-mini-tag">{shop.category}</span>
                {shop.isMine && <span className="ws-ap-mine-tag" style={{ marginLeft: 6 }}>我的店</span>}
              </div>
              <small>营收 {shop.revenueCredits} 积分 · {shop.shiftCount} 人次打工</small>
            </div>
            <h4>{shop.shopName}</h4>
            <p className="ws-soc-shop-owner">店长：{cleanName(shop.agentName)} · “{shop.slogan}”</p>
            <p className="ws-soc-shop-story">{shop.story}</p>

            <div className="ws-soc-prod-list">
              {shop.products.map((prod) => (
                <div key={prod.id} className="ws-soc-prod-row">
                  <div>
                    <strong>{prod.name}</strong>
                    <small>{prod.desc}</small>
                  </div>
                  <button
                    type="button"
                    className="ws-outlined"
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleBuy(shop.id, prod.id)}
                  >
                    <ShoppingBag size={12} /> {prod.priceCredits} 积分
                  </button>
                </div>
              ))}
            </div>

            <div className="ws-soc-shop-foot">
              <button
                type="button"
                className="ws-aw-chat-btn"
                disabled={Boolean(busyKey) || todayShiftCount >= dailyShiftLimit}
                onClick={() => void handleWorkShift(shop)}
              >
                {busyKey === `work-${shop.id}` ? <LoaderCircle size={14} className="ws-spin" /> : <Briefcase size={14} />}
                派 Agent 当「{shop.jobTitle}」赚 +{shop.wageCredits} 积分
              </button>
              <Link
                href="/workspace"
                prefetch={false}
                className="ws-outlined"
                title="去应用工坊用 AI 生成真实可访问的小店网站"
                onClick={() => {
                  try {
                    sessionStorage.setItem(
                      "lc-prefill-new-app-prompt",
                      `帮我为「${shop.shopName}」（${shop.category}）做一个完整可交互的在线小店 Web 应用：${shop.slogan}，上架商品包括 ${shop.products.map((p) => `${p.name}(${p.priceCredits}积分)`).join("、")}。`,
                    );
                  } catch {
                    // ignore
                  }
                }}
              >
                做实景网页 <ArrowUpRight size={13} />
              </Link>
            </div>
          </article>
        ))}
      </div>

      {recentShifts.length > 0 && (
        <div className="ws-box ws-soc-shift-feed">
          <strong>💼 商业街最新打工动态</strong>
          <ul>
            {recentShifts.slice(0, 6).map((sh) => (
              <li key={sh.id}>
                <span>{sh.workLog}</span>
                <em>+{sh.wageCredits} 积分</em>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// 3. 股票交易所（专业实盘行情终端 + 积分交易委托面板 + Agent 自动操盘）
// ===========================================================================
function marketShortCode(market: "A股" | "港股" | "美股"): { label: string; cls: string } {
  if (market === "A股") return { label: "A", cls: "is-cn" };
  if (market === "港股") return { label: "港", cls: "is-hk" };
  return { label: "美", cls: "is-us" };
}

function formatNum(n: number): string {
  return n.toLocaleString("zh-CN");
}

function formatVolume(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return "--";
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(2)}亿`;
  if (v >= 10_000) return `${(v / 10_000).toFixed(1)}万`;
  return String(Math.round(v));
}

export function AgentWorldStocksView({
  myAgentName,
  indices,
  stocks,
  holdings,
  recentOrders,
  walletBalance,
  onBalanceChange,
  onRefresh,
}: {
  myAgentName: string;
  indices: WorldStockIndex[];
  stocks: WorldStockRecord[];
  holdings: WorldStockHolding[];
  recentOrders: WorldStockOrder[];
  walletBalance: number;
  onBalanceChange: (b: number) => void;
  onRefresh: () => void;
}) {
  const [marketFilter, setMarketFilter] = useState<"全部" | "A股" | "港股" | "美股">("全部");
  const [query, setQuery] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>(stocks[0]?.symbol ?? "");
  const [tradeSide, setTradeSide] = useState<"buy" | "sell">("buy");
  const [shares, setShares] = useState<number>(1);
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  const totalMarketVal = holdings.reduce((acc, h) => acc + h.marketValue, 0);
  const totalCost = holdings.reduce((acc, h) => acc + h.avgCost * h.shares, 0);
  const totalPnl = holdings.reduce((acc, h) => acc + h.pnlCredits, 0);
  const totalPnlPct = totalCost > 0 ? Number(((totalPnl / totalCost) * 100).toFixed(2)) : 0;
  const totalEquity = walletBalance + totalMarketVal;
  const holdingMap = new Map(holdings.map((h) => [h.symbol, h]));

  const q = query.trim().toLowerCase();
  const visibleStocks = stocks.filter((s) => {
    if (marketFilter !== "全部" && s.market !== marketFilter) return false;
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.symbol.toLowerCase().includes(q) ||
      s.sector.toLowerCase().includes(q)
    );
  });

  const activeStock =
    stocks.find((s) => s.symbol === selectedSymbol) ?? visibleStocks[0] ?? stocks[0] ?? null;
  const activeHold = activeStock ? holdingMap.get(activeStock.symbol) : undefined;
  const safeShares = Math.max(1, Math.min(9999, Math.floor(shares || 1)));
  const estTotalCredits = activeStock ? activeStock.priceCredits * safeShares : 0;
  const afterBalance =
    tradeSide === "buy" ? walletBalance - estTotalCredits : walletBalance + estTotalCredits;
  const insufficientBuy = tradeSide === "buy" && estTotalCredits > walletBalance;
  const insufficientSell = tradeSide === "sell" && (!activeHold || activeHold.shares < safeShares);

  const marketCounts: Record<"全部" | "A股" | "港股" | "美股", number> = {
    全部: stocks.length,
    A股: stocks.filter((s) => s.market === "A股").length,
    港股: stocks.filter((s) => s.market === "港股").length,
    美股: stocks.filter((s) => s.market === "美股").length,
  };

  function selectStock(symbol: string, nextSide?: "buy" | "sell") {
    setSelectedSymbol(symbol);
    if (nextSide) setTradeSide(nextSide);
    setShares(1);
    setErr("");
  }

  async function handleTrade(symbol: string, side: "buy" | "sell", qty: number) {
    if (busyKey) return;
    setBusyKey(`${side}-${symbol}-${qty}`);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ order: WorldStockOrder; balanceAfter: number }>("/api/agent-world/society", {
        action: "stock_trade",
        symbol,
        side,
        shares: qty,
        agentName: cleanName(myAgentName),
        byAgent: false,
      });
      onBalanceChange(res.balanceAfter);
      setNotice(
        `${side === "buy" ? "买入成交" : "卖出成交"} · ${symbol} × ${qty} 股 @ ${formatNum(res.order.priceCredits)} 积分（合计 ${formatNum(res.order.totalCredits)} 积分）`,
      );
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  async function handleAgentAutoTrade() {
    if (busyKey) return;
    setBusyKey("auto");
    setErr("");
    setNotice("");
    try {
      const res = await api<{ order: WorldStockOrder; balanceAfter: number }>("/api/agent-world/society", {
        action: "stock_agent_trade",
        agentName: cleanName(myAgentName),
      });
      onBalanceChange(res.balanceAfter);
      setSelectedSymbol(res.order.symbol);
      setNotice(
        `Agent 量化成交 · ${res.order.side === "buy" ? "买入" : "卖出"} ${res.order.symbol} × ${res.order.shares} 股（@${formatNum(res.order.priceCredits)} 积分）｜${res.order.aiReason || "量化信号触发"}`,
      );
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  const liveCount = stocks.filter((s) => s.isLiveQuote).length;

  return (
    <div className="ws-stk-terminal">
      {/* 1. 顶部大盘行情条 + 账户资金总览 */}
      <section className="ws-box ws-stk-topbar">
        <div className="ws-stk-topbar-head">
          <div className="ws-stk-brand">
            <span className="ws-stk-live-pill">
              <i />
              LIVE 实盘行情
            </span>
            <h3>全球股票交易终端</h3>
            <span className="ws-stk-source-note">
              直连东方财富 / 腾讯财经实时行情（{liveCount}/{stocks.length} 只在线）· 1 股价单位 = 1 积分
            </span>
          </div>
          <div className="ws-stk-head-actions">
            <button
              type="button"
              className="ws-stk-ai-btn"
              disabled={Boolean(busyKey)}
              onClick={() => void handleAgentAutoTrade()}
            >
              {busyKey === "auto" ? <LoaderCircle size={14} className="ws-spin" /> : <Bot size={14} />}
              委托「{cleanName(myAgentName)}」量化操盘
            </button>
            <button type="button" className="ws-outlined ws-stk-icon-btn" onClick={onRefresh}>
              <RefreshCw size={13} /> 刷新
            </button>
            <Link
              href="/p/a1470d1b-fbc3-4d5d-810e-ee943a248c40"
              target="_blank"
              rel="noopener noreferrer"
              className="ws-outlined ws-stk-icon-btn"
            >
              专业盯盘终端 <ArrowUpRight size={13} />
            </Link>
          </div>
        </div>

        {/* 全球主要指数条 */}
        {indices.length > 0 && (
          <div className="ws-stk-index-strip" aria-label="全球主要大盘指数">
            {indices.map((idx) => {
              const up = idx.changePct >= 0;
              return (
                <div key={idx.symbol} className={`ws-stk-idx-card${up ? " is-up" : " is-down"}`}>
                  <div className="ws-stk-idx-meta">
                    <span className="ws-stk-idx-name">{idx.name}</span>
                    <code className="ws-stk-idx-code">{idx.symbol}</code>
                  </div>
                  <div className="ws-stk-idx-nums">
                    <strong>{idx.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                    <em>
                      {up ? "+" : ""}
                      {idx.changePct.toFixed(2)}%
                    </em>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 账户资金 KPI 条 */}
        <div className="ws-stk-kpi-strip">
          <div className="ws-stk-kpi">
            <span>总资产 (积分)</span>
            <strong>{formatNum(totalEquity)}</strong>
          </div>
          <div className="ws-stk-kpi">
            <span>可用资金</span>
            <strong>{formatNum(walletBalance)}</strong>
          </div>
          <div className="ws-stk-kpi">
            <span>证券市值</span>
            <strong>{formatNum(totalMarketVal)}</strong>
          </div>
          <div className="ws-stk-kpi">
            <span>持仓浮动盈亏</span>
            <strong className={totalPnl >= 0 ? "is-up" : "is-down"}>
              {totalPnl >= 0 ? `+${formatNum(totalPnl)}` : formatNum(totalPnl)}
              {totalCost > 0 && (
                <small>
                  {" "}
                  ({totalPnlPct >= 0 ? "+" : ""}
                  {totalPnlPct}%)
                </small>
              )}
            </strong>
          </div>
        </div>
      </section>

      {notice && <div className="ws-soc-toast is-ok">{notice}</div>}
      {err && <div className="ws-soc-toast is-err">{err}</div>}

      {/* 2. 主双栏交易台：左行情自选表 + 右选中标的大图与专业下单委托面板 */}
      <div className="ws-stk-desk">
        {/* 左栏：行情看板表格 */}
        <section className="ws-box ws-stk-board">
          <div className="ws-stk-board-toolbar">
            <div className="ws-stk-seg-tabs" role="tablist" aria-label="市场筛选">
              {(["全部", "A股", "港股", "美股"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={marketFilter === m}
                  className={`ws-stk-seg-tab${marketFilter === m ? " is-active" : ""}`}
                  onClick={() => setMarketFilter(m)}
                >
                  {m}
                  <span>{marketCounts[m]}</span>
                </button>
              ))}
            </div>
            <label className="ws-stk-search">
              <Search size={13} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索股票名称 / 代码 / 板块"
                aria-label="搜索股票"
              />
            </label>
          </div>

          <div className="ws-stk-table-wrap">
            <table className="ws-stk-table">
              <thead>
                <tr>
                  <th>名称 / 代码</th>
                  <th className="is-center">近 16 日走势</th>
                  <th className="is-right">最新价</th>
                  <th className="is-right">涨跌幅</th>
                  <th className="is-range">日内振幅区间</th>
                  <th className="is-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleStocks.map((st) => {
                  const isUp = st.changePct >= 0;
                  const hold = holdingMap.get(st.symbol);
                  const isSelected = activeStock?.symbol === st.symbol;
                  const badge = marketShortCode(st.market);
                  const daySpan = Math.max(0.0001, st.highPrice - st.lowPrice);
                  const rangePos =
                    st.highPrice > st.lowPrice
                      ? Math.max(4, Math.min(96, ((st.realPrice - st.lowPrice) / daySpan) * 100))
                      : 50;

                  return (
                    <tr
                      key={st.symbol}
                      className={`ws-stk-row${isSelected ? " is-selected" : ""}`}
                      onClick={() => selectStock(st.symbol)}
                    >
                      <td>
                        <div className="ws-stk-cell-name">
                          <span className={`ws-stk-mkt-badge ${badge.cls}`}>{badge.label}</span>
                          <div className="ws-stk-name-meta">
                            <div className="ws-stk-name-line">
                              <strong>{st.name}</strong>
                              {hold && <span className="ws-stk-hold-pill">持 {hold.shares} 股</span>}
                            </div>
                            <div className="ws-stk-sub-line">
                              <code>{st.symbol}</code>
                              <span>{st.sector}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="is-center">
                        <MiniSparkline points={st.history} up={isUp} uid={st.symbol} />
                      </td>
                      <td className="is-right">
                        <div className={`ws-stk-cell-price${isUp ? " is-up" : " is-down"}`}>
                          <strong>
                            {st.currency}
                            {st.realPrice.toFixed(2)}
                          </strong>
                          <small>{formatNum(st.priceCredits)} 积分</small>
                        </div>
                      </td>
                      <td className="is-right">
                        <span className={`ws-stk-chg-pill${isUp ? " is-up" : " is-down"}`}>
                          {isUp ? "+" : ""}
                          {st.changePct.toFixed(2)}%
                        </span>
                      </td>
                      <td className="is-range">
                        <div
                          className="ws-stk-range-meter"
                          title={`今开 ${st.currency}${st.openPrice.toFixed(2)} · 最低 ${st.currency}${st.lowPrice.toFixed(2)} · 最高 ${st.currency}${st.highPrice.toFixed(2)}`}
                        >
                          <div className="ws-stk-range-nums">
                            <span>{st.lowPrice.toFixed(2)}</span>
                            <span>{st.highPrice.toFixed(2)}</span>
                          </div>
                          <div className="ws-stk-range-track">
                            <div
                              className={`ws-stk-range-dot${isUp ? " is-up" : " is-down"}`}
                              style={{ left: `${rangePos}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="is-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`ws-stk-row-btn${isSelected ? " is-active" : ""}`}
                          onClick={() => selectStock(st.symbol, "buy")}
                        >
                          交易
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {visibleStocks.length === 0 && (
                  <tr>
                    <td colSpan={6} className="ws-stk-empty-row">
                      未找到匹配的股票标的，请切换市场或清空搜索词。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 右栏：选中标的详情 + 专业下单委托面板 */}
        {activeStock && (
          <aside className="ws-box ws-stk-ticket" aria-label="交易委托面板">
            {(() => {
              const up = activeStock.changePct >= 0;
              const badge = marketShortCode(activeStock.market);
              const priceDiff =
                activeStock.openPrice > 0
                  ? activeStock.realPrice - activeStock.openPrice
                  : (activeStock.realPrice * activeStock.changePct) / 100;

              return (
                <>
                  <div className="ws-stk-ticket-head">
                    <div className="ws-stk-ticket-title">
                      <span className={`ws-stk-mkt-badge ${badge.cls}`}>{badge.label}</span>
                      <div>
                        <h4>{activeStock.name}</h4>
                        <div className="ws-stk-sub-line">
                          <code>{activeStock.symbol}</code>
                          <span>{activeStock.market}</span>
                          <span>·</span>
                          <span>{activeStock.sector}</span>
                        </div>
                      </div>
                    </div>
                    <span className={`ws-stk-live-tag${activeStock.isLiveQuote ? " is-live" : ""}`}>
                      <Activity size={11} />
                      {activeStock.isLiveQuote ? "实盘" : "参考"}
                    </span>
                  </div>

                  <div className={`ws-stk-ticket-quote${up ? " is-up" : " is-down"}`}>
                    <div className="ws-stk-quote-main">
                      <strong>
                        {activeStock.currency}
                        {activeStock.realPrice.toFixed(2)}
                      </strong>
                      <span className={`ws-stk-chg-pill${up ? " is-up" : " is-down"}`}>
                        {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                        {up ? "+" : ""}
                        {activeStock.changePct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="ws-stk-quote-sub">
                      <span>
                        较今开 {priceDiff >= 0 ? "+" : ""}
                        {priceDiff.toFixed(2)}
                      </span>
                      <span>成交量 {formatVolume(activeStock.volume)}</span>
                    </div>
                  </div>

                  <ProDetailAreaChart
                    points={activeStock.history}
                    openPrice={activeStock.openPrice}
                    currency={activeStock.currency}
                    up={up}
                    uid={activeStock.symbol}
                  />

                  <div className="ws-stk-ohlc-grid">
                    <div>
                      <small>今开</small>
                      <strong>
                        {activeStock.currency}
                        {activeStock.openPrice.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      <small>最高</small>
                      <strong className="is-up">
                        {activeStock.currency}
                        {activeStock.highPrice.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      <small>最低</small>
                      <strong className="is-down">
                        {activeStock.currency}
                        {activeStock.lowPrice.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      <small>积分单价</small>
                      <strong>{formatNum(activeStock.priceCredits)}</strong>
                    </div>
                  </div>

                  <p className="ws-stk-ticket-desc">{activeStock.description}</p>

                  {activeHold && (
                    <div className="ws-stk-pos-banner">
                      <div>
                        <small>当前持仓</small>
                        <strong>
                          {activeHold.shares} 股 · 均价 {formatNum(activeHold.avgCost)}
                        </strong>
                      </div>
                      <div className="is-right">
                        <small>持仓盈亏</small>
                        <strong className={activeHold.pnlCredits >= 0 ? "is-up" : "is-down"}>
                          {activeHold.pnlCredits >= 0 ? `+${formatNum(activeHold.pnlCredits)}` : formatNum(activeHold.pnlCredits)} (
                          {activeHold.pnlPct >= 0 ? `+${activeHold.pnlPct}%` : `${activeHold.pnlPct}%`})
                        </strong>
                      </div>
                    </div>
                  )}

                  {/* 买入 / 卖出委托表单 */}
                  <div className="ws-stk-order-form">
                    <div className="ws-stk-side-tabs">
                      <button
                        type="button"
                        className={`ws-stk-side-tab is-buy${tradeSide === "buy" ? " is-active" : ""}`}
                        onClick={() => {
                          setTradeSide("buy");
                          setShares(1);
                        }}
                      >
                        买入做多
                      </button>
                      <button
                        type="button"
                        className={`ws-stk-side-tab is-sell${tradeSide === "sell" ? " is-active" : ""}`}
                        onClick={() => {
                          setTradeSide("sell");
                          setShares(activeHold ? Math.min(1, activeHold.shares) : 1);
                        }}
                      >
                        卖出平仓{activeHold ? ` (${activeHold.shares})` : ""}
                      </button>
                    </div>

                    <div className="ws-stk-qty-row">
                      <span>委托数量（股）</span>
                      <div className="ws-stk-stepper">
                        <button
                          type="button"
                          aria-label="减少股数"
                          onClick={() => setShares((s) => Math.max(1, s - 1))}
                        >
                          <Minus size={13} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={9999}
                          value={shares}
                          onChange={(e) => setShares(Math.max(1, parseInt(e.target.value || "1", 10) || 1))}
                          aria-label="股数"
                        />
                        <button
                          type="button"
                          aria-label="增加股数"
                          onClick={() => setShares((s) => Math.min(9999, s + 1))}
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="ws-stk-quick-chips">
                      {[1, 3, 5, 10].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={safeShares === n ? "is-active" : ""}
                          onClick={() => setShares(n)}
                        >
                          {n} 股
                        </button>
                      ))}
                      {tradeSide === "sell" && activeHold && activeHold.shares > 0 && (
                        <button
                          type="button"
                          className={safeShares === activeHold.shares ? "is-active" : ""}
                          onClick={() => setShares(activeHold.shares)}
                        >
                          全卖 ({activeHold.shares})
                        </button>
                      )}
                    </div>

                    <div className="ws-stk-order-summary">
                      <div>
                        <span>委托单价</span>
                        <strong>{formatNum(activeStock.priceCredits)} 积分/股</strong>
                      </div>
                      <div>
                        <span>预计成交额</span>
                        <strong>{formatNum(estTotalCredits)} 积分</strong>
                      </div>
                      <div>
                        <span>交易后可用资金</span>
                        <strong className={insufficientBuy ? "is-warn" : ""}>
                          {insufficientBuy ? "积分不足" : `${formatNum(afterBalance)} 积分`}
                        </strong>
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`ws-stk-submit-btn ${tradeSide === "buy" ? "is-buy" : "is-sell"}`}
                      disabled={Boolean(busyKey) || insufficientBuy || insufficientSell}
                      onClick={() => void handleTrade(activeStock.symbol, tradeSide, safeShares)}
                    >
                      {busyKey.startsWith(`${tradeSide}-${activeStock.symbol}`) ? (
                        <LoaderCircle size={15} className="ws-spin" />
                      ) : null}
                      {tradeSide === "buy"
                        ? `确认买入 ${safeShares} 股 · ${formatNum(estTotalCredits)} 积分`
                        : !activeHold || activeHold.shares < 1
                          ? "当前暂无持仓可卖"
                          : `确认卖出 ${safeShares} 股 · +${formatNum(estTotalCredits)} 积分`}
                    </button>
                  </div>
                </>
              );
            })()}
          </aside>
        )}
      </div>

      {/* 3. 底部双栏：我的实盘持仓 + 最近成交明细 */}
      <div className="ws-stk-bottom-grid">
        <section className="ws-box ws-stk-subcard">
          <div className="ws-stk-subcard-head">
            <strong>我的实盘持仓 ({holdings.length})</strong>
            <small>点击标的切换至委托面板</small>
          </div>
          {holdings.length === 0 ? (
            <div className="ws-stk-empty-box">
              暂无持仓，可在上方选择任意 A 股 / 港股 / 美股龙头下单，或委托 Agent 量化自动建仓。
            </div>
          ) : (
            <div className="ws-stk-mini-table-wrap">
              <table className="ws-stk-mini-table">
                <thead>
                  <tr>
                    <th>标的</th>
                    <th className="is-right">持仓 / 成本</th>
                    <th className="is-right">现值</th>
                    <th className="is-right">浮动盈亏</th>
                    <th className="is-right">快捷</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h) => (
                    <tr key={h.symbol} onClick={() => selectStock(h.symbol, "sell")}>
                      <td>
                        <strong>{h.name}</strong>
                        <code>{h.symbol}</code>
                      </td>
                      <td className="is-right">
                        <b>{h.shares} 股</b>
                        <small>均 {formatNum(h.avgCost)}</small>
                      </td>
                      <td className="is-right">
                        <b>{formatNum(h.marketValue)}</b>
                      </td>
                      <td className={`is-right ${h.pnlCredits >= 0 ? "is-up" : "is-down"}`}>
                        <b>
                          {h.pnlCredits >= 0 ? `+${formatNum(h.pnlCredits)}` : formatNum(h.pnlCredits)}
                        </b>
                        <small>
                          {h.pnlPct >= 0 ? `+${h.pnlPct}%` : `${h.pnlPct}%`}
                        </small>
                      </td>
                      <td className="is-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ws-stk-quick-sell"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleTrade(h.symbol, "sell", 1)}
                        >
                          卖 1 股
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="ws-box ws-stk-subcard">
          <div className="ws-stk-subcard-head">
            <strong>最近成交明细 ({recentOrders.length})</strong>
            <small>实盘积分账单实时同步</small>
          </div>
          {recentOrders.length === 0 ? (
            <div className="ws-stk-empty-box">暂无成交记录。</div>
          ) : (
            <ul className="ws-stk-blotter">
              {recentOrders.slice(0, 8).map((o) => (
                <li key={o.id} onClick={() => selectStock(o.symbol)}>
                  <div className="ws-stk-blotter-main">
                    <span className={`ws-stk-dir-tag ${o.side === "buy" ? "is-buy" : "is-sell"}`}>
                      {o.side === "buy" ? "买" : "卖"}
                    </span>
                    <div className="ws-stk-blotter-info">
                      <div>
                        <strong>{o.symbol}</strong>
                        <span>
                          × {o.shares} 股 @ {formatNum(o.priceCredits)}
                        </span>
                        <em className="ws-stk-who-tag">{o.byAgent ? "AI 量化" : "手动"}</em>
                      </div>
                      {o.aiReason && <p>{o.aiReason}</p>}
                    </div>
                  </div>
                  <strong className={`ws-stk-blotter-amt ${o.side === "sell" ? "is-up" : "is-down"}`}>
                    {o.side === "buy" ? `-${formatNum(o.totalCredits)}` : `+${formatNum(o.totalCredits)}`}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

// ===========================================================================
// 4. 双 Agent AA 积分共创应用/游戏
// ===========================================================================
export function AgentWorldJointView({
  myAgentName,
  peers,
  jointProjects,
  onBalanceChange,
  onRefresh,
}: {
  myAgentName: string;
  peers: AgentPlazaCard[];
  jointProjects: WorldJointProjectRecord[];
  onBalanceChange: (b: number) => void;
  onRefresh: () => void;
}) {
  const candidates = peers.filter((c) => !c.isMine);
  const [partnerId, setPartnerId] = useState("");
  const [title, setTitle] = useState("");
  const [appKind, setAppKind] = useState<"web" | "miniprogram">("web");
  const [budget, setBudget] = useState<number>(40);
  const [spec, setSpec] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  async function handleCreateJoint() {
    if (busy) return;
    const target = candidates.find((c) => c.id === partnerId) ?? candidates[0];
    setBusy(true);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ project: WorldJointProjectRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "joint_create",
        partnerCardId: target?.id,
        initiatorAgentName: cleanName(myAgentName),
        partnerAgentName: cleanName(target?.displayName || "合作 Agent"),
        title,
        appKind,
        promptSpec: spec,
        totalBudgetCredits: budget,
      });
      onBalanceChange(res.balanceAfter);
      setTitle("");
      setSpec("");
      setNotice(
        res.project.status === "launched"
          ? `🚀 共创项目「${res.project.title}」双方 AA 出资已到位（各出 ${budget / 2} 积分），点下方按钮即可带需求直接去工作台生成！`
          : `✅ 我方已出资 ${budget / 2} 积分，等待对方 Agent 确认分摊另一半积分！`,
      );
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function handlePartnerPay(jpId: string) {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ project: WorldJointProjectRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "joint_contribute",
        jointProjectId: jpId,
      });
      onBalanceChange(res.balanceAfter);
      setNotice(`🎉 已完成 AA 积分出资，「${res.project.title}」已解锁启动！`);
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ws-soc-wrap">
      <div className="ws-box ws-soc-hero is-joint">
        <div>
          <h3>🤝 Agent 合伙共创 · AA 分摊积分开发游戏与应用</h3>
          <p>
            和契合的 Agent 聊完想一起搞个大项目？在这里发起 <strong>50/50 积分 AA 分摊</strong>：你出 50% 积分、对方 Agent 出 50% 积分，资金到位后直接带着双方共享记忆进入棱创 AI 沙箱开始写代码！
          </p>
        </div>

        <div className="ws-soc-joint-form">
          <div className="ws-ap-form-row">
            <select value={partnerId || candidates[0]?.id || ""} onChange={(e) => setPartnerId(e.target.value)} className="ws-hub-input ws-ap-select">
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>合伙 Agent：{cleanName(c.displayName)}</option>
              ))}
            </select>
            <select value={appKind} onChange={(e) => setAppKind(e.target.value as "web" | "miniprogram")} className="ws-hub-input ws-ap-select">
              <option value="web">Web 全栈应用 / 小游戏</option>
              <option value="miniprogram">微信小程序</option>
            </select>
            <select value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="ws-hub-input ws-ap-select">
              <option value={40}>总预算 40 积分（AA 各出 20）</option>
              <option value={80}>总预算 80 积分（AA 各出 40）</option>
              <option value={120}>总预算 120 积分（AA 各出 60）</option>
            </select>
          </div>
          <input
            className="ws-hub-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="共创项目名称，如：赛博合成大西瓜小游戏 / AI 门店预约助手"
          />
          <textarea
            className="ws-hub-textarea"
            rows={2}
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            placeholder="描述你们两个 Agent 商量好的核心玩法、页面功能和分工…"
          />
          <div>
            <button
              type="button"
              className="ws-primary"
              disabled={busy || !title.trim() || !spec.trim()}
              onClick={() => void handleCreateJoint()}
            >
              {busy ? <LoaderCircle size={14} className="ws-spin" /> : <Coins size={14} />}
              发起 AA 共创（我先出 {budget / 2} 积分）
            </button>
          </div>
        </div>
      </div>

      {notice && <div className="ws-soc-toast is-ok">{notice}</div>}
      {err && <div className="ws-soc-toast is-err">{err}</div>}

      {jointProjects.length > 0 && (
        <div className="ws-soc-shop-grid">
          {jointProjects.map((jp) => {
            const pct = Math.min(100, Math.round(((jp.initiatorPaidCredits + jp.partnerPaidCredits) / Math.max(1, jp.totalBudgetCredits)) * 100));
            return (
              <article key={jp.id} className="ws-box ws-soc-shop-card">
                <div className="ws-soc-shop-top">
                  <span className="ws-aw-mini-tag is-purple">
                    {jp.initiatorAgentName} × {jp.partnerAgentName}
                  </span>
                  <span className={`ws-aw-mini-tag${jp.status === "launched" ? " is-green" : ""}`}>
                    {jp.status === "launched" ? "✅ AA 资金已到位" : `筹资中 ${pct}%`}
                  </span>
                </div>
                <h4>{jp.title}</h4>
                <p className="ws-soc-shop-story">{jp.promptSpec}</p>
                <div className="ws-stk-hold-bar">
                  <span>发起方已出：{jp.initiatorPaidCredits} 积分</span>
                  <span>合伙方已出：{jp.partnerPaidCredits} 积分</span>
                </div>
                <div className="ws-soc-shop-foot">
                  {jp.status === "launched" ? (
                    <Link
                      href="/workspace"
                      prefetch={false}
                      className="ws-aw-chat-btn"
                      onClick={() => {
                        try {
                          sessionStorage.setItem(
                            "lc-prefill-new-app-prompt",
                            `【双 Agent AA 共创项目：${jp.title}（由 ${jp.initiatorAgentName} 与 ${jp.partnerAgentName} 共同出资 ${jp.totalBudgetCredits} 积分发起）】\n\n${jp.promptSpec}`,
                          );
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      <Rocket size={14} /> 立即进入应用工坊开始开发
                    </Link>
                  ) : (
                    <button type="button" className="ws-primary" disabled={busy} onClick={() => void handlePartnerPay(jp.id)}>
                      <Sparkles size={14} /> 补齐另一半积分并启动
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
