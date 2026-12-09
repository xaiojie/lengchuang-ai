"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CircleAlert,
  ExternalLink,
  Handshake,
  LoaderCircle,
  Lock,
  Search,
  Smartphone,
  Sparkles,
  Store,
  Wallet,
  X,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { PlazaAppItem } from "@/lib/platform/plaza";

type ChannelItem = {
  channel: string;
  name: string;
  description: string;
  configured: boolean;
};

type CheckoutResult = {
  orderNo: string;
  channel: string;
  status: string;
  amountFen: number;
  planName: string;
  mode: "instant" | "qrcode" | "redirect";
  qrImageUrl?: string;
  codeUrl?: string;
  payUrl?: string;
  expiresAt: string;
};

const yuan = (fen: number) => `¥${(Math.max(0, Number(fen) || 0) / 100).toFixed(2)}`;

export function WorkspacePlaza({
  initialBuyProjectId,
  initialPurchasedProjectId,
  signedIn,
}: {
  initialBuyProjectId?: string;
  initialPurchasedProjectId?: string;
  signedIn: boolean;
}) {
  const [apps, setApps] = useState<PlazaAppItem[]>([]);
  const [categories, setCategories] = useState<string[]>([
    "效率工具",
    "商业系统",
    "品牌官网",
    "互动创意",
    "AI 应用",
    "微信小程序",
    "其他",
  ]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [category, setCategory] = useState("all");
  const [pricing, setPricing] = useState<"all" | "free" | "paid">("all");
  const [kind, setKind] = useState<"all" | "web" | "miniprogram">("all");
  const [q, setQ] = useState("");
  const [banner, setBanner] = useState("");

  // Checkout modal state
  const [buyTarget, setBuyTarget] = useState<PlazaAppItem | null>(null);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<string>("alipay");
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [checkout, setCheckout] = useState<CheckoutResult | null>(null);
  const [checkoutErr, setCheckoutErr] = useState("");
  const [paidSuccess, setPaidSuccess] = useState(false);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api<{ apps: PlazaAppItem[]; categories?: string[] }>("/api/plaza");
      setApps(res.apps || []);
      if (Array.isArray(res.categories) && res.categories.length) {
        setCategories(res.categories);
      }
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  useEffect(() => {
    api<{ channels: ChannelItem[] }>("/api/billing/channels")
      .then((res) => {
        const online = (res.channels || []).filter((c) => c.channel === "alipay" || c.channel === "wechat");
        setChannels(online);
        const firstConfigured = online.find((c) => c.configured);
        if (firstConfigured) setSelectedChannel(firstConfigured.channel);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!initialBuyProjectId || apps.length === 0) return;
    const found = apps.find((a) => a.projectId === initialBuyProjectId);
    if (found && !found.purchased && found.priceFen > 0) {
      setBuyTarget(found);
      setCheckout(null);
      setCheckoutErr("");
      setPaidSuccess(false);
    }
  }, [initialBuyProjectId, apps]);

  useEffect(() => {
    if (!initialPurchasedProjectId) return;
    setBanner("支付返回成功！系统正在确认订单并解锁应用，如未自动解锁请稍后刷新。");
    void loadApps();
  }, [initialPurchasedProjectId, loadApps]);

  // Poll payment order status while checkout modal is open
  useEffect(() => {
    if (!checkout?.orderNo || paidSuccess) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await api<{ order: { status: string } }>(
          `/api/billing/orders/${encodeURIComponent(checkout.orderNo)}?sync=1`,
        );
        if (!active) return;
        if (res.order?.status === "paid") {
          setPaidSuccess(true);
          setBanner("支付成功！应用已永久解锁，并已实时结算至创作者资金账户。");
          await loadApps();
        }
      } catch {
        // ignore transient poll failure
      }
    };
    const timer = setInterval(() => void poll(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [checkout?.orderNo, paidSuccess, loadApps]);

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return apps.filter((a) => {
      if (category !== "all" && a.category !== category) return false;
      if (pricing === "free" && a.priceFen > 0) return false;
      if (pricing === "paid" && a.priceFen <= 0) return false;
      if (kind !== "all" && a.appKind !== kind) return false;
      if (kw) {
        const hay = `${a.title} ${a.summary} ${a.category} ${a.creatorName}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [apps, category, pricing, kind, q]);

  async function startPurchase() {
    if (!buyTarget || creatingOrder) return;
    if (!signedIn) {
      window.location.href = withBasePath(`/login?next=${encodeURIComponent(`/workspace?view=plaza&buy=${buyTarget.projectId}`)}`);
      return;
    }
    setCreatingOrder(true);
    setCheckoutErr("");
    try {
      const res = await api<{ order: CheckoutResult }>(
        `/api/plaza/${encodeURIComponent(buyTarget.projectId)}/purchase`,
        { channel: selectedChannel },
      );
      setCheckout(res.order);
      if (res.order.payUrl && res.order.mode === "redirect") {
        window.open(res.order.payUrl, "_blank", "noopener,noreferrer");
      }
    } catch (e) {
      setCheckoutErr(errorText(e));
    } finally {
      setCreatingOrder(false);
    }
  }

  return (
    <section className="ws-plaza" aria-labelledby="ws-plaza-heading">
      <header className="ws-plaza-head">
        <div>
          <span className="ws-plaza-eyebrow">
            <Store size={14} aria-hidden="true" /> 创作者应用市场
          </span>
          <h1 id="ws-plaza-heading">应用广场</h1>
          <p>
            浏览所有用户创作并公开发布的 Web 全栈应用与微信小程序。你的作品在工作台「发布」面板即可一键上架定价，售卖收益全额记入资金账户（满 ¥100 可申请提现）。
          </p>
        </div>
        <div className="ws-plaza-head-actions">
          <Link className="ws-outlined" href="/workspace?view=agents&sub=plaza" prefetch={false}>
            <Handshake size={14} aria-hidden="true" /> Agent 合作广场
          </Link>
          <Link className="ws-outlined" href="/workspace?view=profile#creator-earnings" prefetch={false}>
            <Wallet size={14} aria-hidden="true" /> 我的收益与提现
          </Link>
          <Link className="ws-primary" href="/workspace" prefetch={false}>
            <Sparkles size={14} aria-hidden="true" /> 去创作并发布
          </Link>
        </div>
      </header>

      {banner && (
        <div className="ws-plaza-banner" role="status">
          <Check size={15} aria-hidden="true" />
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner("")} aria-label="关闭提示">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="ws-plaza-toolbar">
        <div className="ws-plaza-tabs" role="tablist" aria-label="应用分类">
          <button type="button" className={category === "all" ? "is-active" : ""} onClick={() => setCategory("all")}>
            全部 ({apps.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={category === cat ? "is-active" : ""}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="ws-plaza-filters">
          <div className="ws-plaza-seg" role="group" aria-label="价格筛选">
            <button type="button" className={pricing === "all" ? "is-active" : ""} onClick={() => setPricing("all")}>
              全部价格
            </button>
            <button type="button" className={pricing === "free" ? "is-active" : ""} onClick={() => setPricing("free")}>
              免费
            </button>
            <button type="button" className={pricing === "paid" ? "is-active" : ""} onClick={() => setPricing("paid")}>
              付费
            </button>
          </div>
          <div className="ws-plaza-seg" role="group" aria-label="应用形态筛选">
            <button type="button" className={kind === "all" ? "is-active" : ""} onClick={() => setKind("all")}>
              全部形态
            </button>
            <button type="button" className={kind === "web" ? "is-active" : ""} onClick={() => setKind("web")}>
              Web 应用
            </button>
            <button type="button" className={kind === "miniprogram" ? "is-active" : ""} onClick={() => setKind("miniprogram")}>
              微信小程序
            </button>
          </div>
          <label className="ws-plaza-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="搜索应用名称、简介或作者…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
        </div>
      </div>

      {err && (
        <p className="ws-error" role="alert">
          <CircleAlert size={15} aria-hidden="true" /> {err}
        </p>
      )}

      {loading ? (
        <div className="ws-plaza-empty">
          <LoaderCircle size={22} className="ws-spin" />
          <p>正在加载应用广场作品…</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="ws-plaza-empty">
          <Store size={30} strokeWidth={1.5} />
          <h3>暂无符合条件的应用</h3>
          <p>在任意已发布项目的右侧「发布」面板中，即可勾选上架到应用广场并自由设置免费或付费价格。</p>
          <Link className="ws-primary" href="/workspace?view=projects" prefetch={false}>
            查看我的项目去上架
          </Link>
        </div>
      ) : (
        <div className="ws-plaza-grid">
          {filtered.map((app) => {
            const isFree = app.priceFen <= 0;
            const unlocked = isFree || app.purchased || app.isCreator;
            return (
              <article key={app.projectId} className="ws-plaza-card">
                <div className="ws-plaza-card-top">
                  <div className="ws-plaza-badges">
                    <span className="ws-plaza-cat">{app.category}</span>
                    {app.appKind === "miniprogram" && (
                      <span className="ws-plaza-kind-mp">
                        <Smartphone size={11} aria-hidden="true" /> 微信小程序
                      </span>
                    )}
                    {app.featured && <span className="ws-plaza-featured">精选</span>}
                  </div>
                  <strong className={"ws-plaza-price" + (isFree ? " is-free" : "")}>
                    {isFree ? "免费" : yuan(app.priceFen)}
                  </strong>
                </div>

                <h3>{app.title}</h3>
                <p className="ws-plaza-summary">{app.summary || "创作者公开发布的实用全栈应用，点击即可体验。"}</p>

                <div className="ws-plaza-card-meta">
                  <span>作者：{app.creatorName}</span>
                  <span>{isFree ? "公开体验" : `已有 ${app.purchaseCount} 人解锁`}</span>
                </div>

                <div className="ws-plaza-card-foot">
                  {unlocked ? (
                    <a className="ws-primary" href={app.publishedUrl} target="_blank" rel="noreferrer">
                      <ExternalLink size={14} aria-hidden="true" />
                      {app.isCreator ? "打开我的应用" : isFree ? "免费打开体验" : "已解锁 · 立即使用"}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="ws-primary"
                      onClick={() => {
                        setBuyTarget(app);
                        setCheckout(null);
                        setCheckoutErr("");
                        setPaidSuccess(false);
                      }}
                    >
                      <Lock size={14} aria-hidden="true" />
                      支付 {yuan(app.priceFen)} 解锁使用
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {buyTarget && (
        <div className="ws-plaza-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="plaza-buy-title">
          <div className="ws-plaza-modal">
            <header className="ws-plaza-modal-head">
              <div>
                <h2 id="plaza-buy-title">购买解锁应用</h2>
                <p>{buyTarget.title}</p>
              </div>
              <button
                type="button"
                className="ws-plaza-modal-close"
                onClick={() => {
                  setBuyTarget(null);
                  setCheckout(null);
                  setCheckoutErr("");
                }}
                aria-label="关闭弹窗"
              >
                <X size={16} />
              </button>
            </header>

            {paidSuccess ? (
              <div className="ws-plaza-paid-box">
                <Check size={28} />
                <h3>支付成功，应用已解锁！</h3>
                <p>本次费用已同步记入创作者资金账户，你现在可以随时打开使用该应用。</p>
                <a className="ws-primary" href={buyTarget.publishedUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> 立即打开应用
                </a>
              </div>
            ) : (
              <>
                <div className="ws-plaza-buy-summary">
                  <div>
                    <span>创作者</span>
                    <b>{buyTarget.creatorName}</b>
                  </div>
                  <div>
                    <span>应付金额（一次性解锁）</span>
                    <strong className="ws-plaza-buy-price">{yuan(buyTarget.priceFen)}</strong>
                  </div>
                </div>

                {!checkout ? (
                  <>
                    <div className="ws-plaza-channels">
                      <span className="ws-plaza-channels-label">选择支付方式</span>
                      <div className="ws-plaza-channel-list">
                        {(channels.length > 0
                          ? channels
                          : [
                              { channel: "alipay", name: "支付宝", description: "扫码或跳转付款", configured: true },
                              { channel: "wechat", name: "微信支付", description: "微信扫码付款", configured: true },
                            ]
                        ).map((ch) => (
                          <button
                            key={ch.channel}
                            type="button"
                            className={"ws-plaza-channel-btn" + (selectedChannel === ch.channel ? " is-active" : "")}
                            disabled={!ch.configured}
                            onClick={() => setSelectedChannel(ch.channel)}
                          >
                            <strong>{ch.name}</strong>
                            <small>{ch.configured ? ch.description : "暂未开通"}</small>
                          </button>
                        ))}
                      </div>
                    </div>

                    {checkoutErr && (
                      <p className="ws-error" role="alert">
                        <CircleAlert size={14} /> {checkoutErr}
                      </p>
                    )}

                    <div className="ws-plaza-modal-actions">
                      <button
                        type="button"
                        className="ws-primary"
                        disabled={creatingOrder}
                        onClick={() => void startPurchase()}
                      >
                        {creatingOrder ? (
                          <>
                            <LoaderCircle size={14} className="ws-spin" /> 正在创建支付订单…
                          </>
                        ) : signedIn ? (
                          `确认支付 ${yuan(buyTarget.priceFen)}`
                        ) : (
                          "登录后继续支付"
                        )}
                      </button>
                      <button type="button" className="ws-outlined" onClick={() => setBuyTarget(null)}>
                        取消
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="ws-plaza-pay-pending">
                    <p className="ws-plaza-order-no">订单号：{checkout.orderNo}</p>
                    {checkout.qrImageUrl && (
                      <div className="ws-plaza-qr">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={checkout.qrImageUrl} alt="支付二维码" />
                      </div>
                    )}
                    {checkout.payUrl && (
                      <a className="ws-primary" href={checkout.payUrl} target="_blank" rel="noreferrer">
                        <ExternalLink size={14} /> 打开收银台完成支付
                      </a>
                    )}
                    <p className="ws-plaza-poll-tip">
                      <LoaderCircle size={13} className="ws-spin" /> 等待支付确认中，付款完成后将自动解锁…
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
