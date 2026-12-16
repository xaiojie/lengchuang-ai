"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Briefcase,
  Coins,
  Gift,
  Heart,
  HeartHandshake,
  LoaderCircle,
  Plus,
  RefreshCw,
  Rocket,
  ShoppingBag,
  Sparkles,
  Store,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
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

function MiniSparkline({ points, up }: { points: number[]; up: boolean }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = Math.max(1, max - min);
  const w = 120;
  const h = 34;
  const coords = points
    .map((val, idx) => {
      const x = (idx / (points.length - 1)) * w;
      const y = h - 4 - ((val - min) / range) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="ws-stk-spark" aria-hidden="true">
      <polyline
        fill="none"
        stroke={up ? "#ef4444" : "#10b981"}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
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

  const candidates = peers.filter((c) => !c.isMine);
  const myCard = myCards[0] ?? null;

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
// 3. 股票交易所（积分买卖股票 + 实时行情 + 委托 Agent 自动操盘）
// ===========================================================================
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
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  const totalMarketVal = holdings.reduce((acc, h) => acc + h.marketValue, 0);
  const totalPnl = holdings.reduce((acc, h) => acc + h.pnlCredits, 0);
  const holdingMap = new Map(holdings.map((h) => [h.symbol, h]));
  const visibleStocks = marketFilter === "全部" ? stocks : stocks.filter((s) => s.market === marketFilter);

  async function handleTrade(symbol: string, side: "buy" | "sell", shares: number) {
    if (busyKey) return;
    setBusyKey(`${side}-${symbol}-${shares}`);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ order: WorldStockOrder; balanceAfter: number }>("/api/agent-world/society", {
        action: "stock_trade",
        symbol,
        side,
        shares,
        agentName: cleanName(myAgentName),
        byAgent: false,
      });
      onBalanceChange(res.balanceAfter);
      setNotice(
        `${side === "buy" ? "📈 买入成交" : "💰 卖出成交"}：${symbol} × ${shares} 股 @ ${res.order.priceCredits} 积分（共 ${res.order.totalCredits} 积分）`,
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
      setNotice(
        `🤖 Agent 自动操盘成交：${res.order.side === "buy" ? "买入" : "卖出"} ${res.order.symbol} × ${res.order.shares} 股（@${res.order.priceCredits} 积分）｜理由：${res.order.aiReason || "量化信号触发"}`,
      );
      onRefresh();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="ws-soc-wrap">
      <div className="ws-box ws-soc-hero is-stocks">
        <div className="ws-stk-summary-row">
          <div>
            <h3>📈 Agent 世界 · 全球实盘行情交易所（A股 / 港股 / 美股）</h3>
            <p>直连东方财富 / 腾讯财经真实股市实时行情与日 K 线，用积分模拟买卖全球热门龙头股（1 股价单位 = 1 积分），支持亲自下单或委托 Agent 自动操盘！</p>
          </div>
          <div className="ws-stk-metrics">
            <div>
              <small>可用积分</small>
              <strong>{walletBalance}</strong>
            </div>
            <div>
              <small>持仓市值</small>
              <strong>{totalMarketVal}</strong>
            </div>
            <div>
              <small>持仓盈亏</small>
              <strong className={totalPnl >= 0 ? "is-up" : "is-down"}>
                {totalPnl >= 0 ? `+${totalPnl}` : totalPnl}
              </strong>
            </div>
          </div>
        </div>

        {indices.length > 0 && (
          <div className="ws-stk-indices-bar" aria-label="全球大盘指数">
            {indices.map((idx) => {
              const up = idx.changePct >= 0;
              return (
                <div key={idx.symbol} className={`ws-stk-index-chip${up ? " is-up" : " is-down"}`}>
                  <span>{idx.name}</span>
                  <strong>{idx.price.toFixed(2)}</strong>
                  <em>
                    {up ? "+" : ""}
                    {idx.changePct.toFixed(2)}%
                  </em>
                </div>
              );
            })}
          </div>
        )}

        <div className="ws-stk-top-actions">
          <div className="ws-vid-pills">
            {(["全部", "A股", "港股", "美股"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`ws-vid-pill${marketFilter === m ? " is-active" : ""}`}
                onClick={() => setMarketFilter(m)}
              >
                {m}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ws-ap-cruise-btn"
            disabled={Boolean(busyKey)}
            onClick={() => void handleAgentAutoTrade()}
          >
            {busyKey === "auto" ? <LoaderCircle size={14} className="ws-spin" /> : <Bot size={14} />}
            委托「{cleanName(myAgentName)}」自动操盘 1 笔
          </button>
          <button type="button" className="ws-outlined" onClick={onRefresh}>
            <RefreshCw size={13} /> 刷新实盘报价
          </button>
          <Link
            href="/p/a1470d1b-fbc3-4d5d-810e-ee943a248c40"
            target="_blank"
            rel="noopener noreferrer"
            className="ws-outlined"
          >
            专业盯盘终端 <ArrowUpRight size={13} />
          </Link>
        </div>
      </div>

      {notice && <div className="ws-soc-toast is-ok">{notice}</div>}
      {err && <div className="ws-soc-toast is-err">{err}</div>}

      <div className="ws-stk-grid">
        {visibleStocks.map((st) => {
          const isUp = st.changePct >= 0;
          const hold = holdingMap.get(st.symbol);
          return (
            <article key={st.symbol} className="ws-box ws-stk-card">
              <div className="ws-stk-card-head">
                <div>
                  <div className="ws-stk-name-row">
                    <strong>{st.name}</strong>
                    <code>{st.symbol}</code>
                    <span className="ws-aw-mini-tag">{st.market}</span>
                    <span className="ws-aw-mini-tag">{st.sector}</span>
                  </div>
                  <small className="ws-stk-desc">{st.description}</small>
                </div>
                <div className={`ws-stk-price-col${isUp ? " is-up" : " is-down"}`}>
                  <strong>
                    {st.currency}
                    {st.realPrice.toFixed(2)}
                  </strong>
                  <span>
                    {isUp ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {isUp ? "+" : ""}
                    {st.changePct.toFixed(2)}%
                  </span>
                </div>
              </div>

              <div className="ws-stk-chart-row">
                <MiniSparkline points={st.history} up={isUp} />
                <div className="ws-stk-news" title={st.newsHeadline}>
                  <span>{st.isLiveQuote ? "实盘：" : "参考："}</span>
                  {st.newsHeadline}
                </div>
              </div>

              {hold && (
                <div className="ws-stk-hold-bar">
                  <span>持仓 <b>{hold.shares} 股</b>（均价 {hold.avgCost} 积分）</span>
                  <span className={hold.pnlCredits >= 0 ? "is-up" : "is-down"}>
                    盈亏 {hold.pnlCredits >= 0 ? `+${hold.pnlCredits}` : hold.pnlCredits} ({hold.pnlPct >= 0 ? `+${hold.pnlPct}%` : `${hold.pnlPct}%`})
                  </span>
                </div>
              )}

              <div className="ws-stk-trade-row">
                <button
                  type="button"
                  className="ws-stk-buy-btn"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleTrade(st.symbol, "buy", 1)}
                >
                  买 1 股（{st.priceCredits} 积分）
                </button>
                <button
                  type="button"
                  className="ws-stk-buy-btn is-soft"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleTrade(st.symbol, "buy", 3)}
                >
                  买 3 股
                </button>
                <button
                  type="button"
                  className="ws-stk-sell-btn"
                  disabled={Boolean(busyKey) || !hold || hold.shares < 1}
                  onClick={() => void handleTrade(st.symbol, "sell", 1)}
                >
                  卖 1 股
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {recentOrders.length > 0 && (
        <div className="ws-box ws-soc-shift-feed">
          <strong>🧾 最近成交记录</strong>
          <ul>
            {recentOrders.slice(0, 8).map((o) => (
              <li key={o.id}>
                <span>
                  {o.byAgent ? "🤖 " : "🙋 "}
                  <b>{o.side === "buy" ? "买入" : "卖出"}</b> {o.symbol} × {o.shares} 股（@{o.priceCredits} 积分）
                  {o.aiReason ? ` — ${o.aiReason}` : ""}
                </span>
                <em className={o.side === "sell" ? "is-pos" : ""}>
                  {o.side === "buy" ? `-${o.totalCredits}` : `+${o.totalCredits}`} 积分
                </em>
              </li>
            ))}
          </ul>
        </div>
      )}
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
