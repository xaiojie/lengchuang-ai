"use client";

import {
  Check,
  CircleAlert,
  Coins,
  CreditCard,
  ExternalLink,
  Gift,
  LoaderCircle,
  QrCode,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import "./pricing-dialog.css";

export type PricingView = "plans" | "credits" | "redeem";

export interface PublicPricingPlan {
  id: string;
  kind: "subscription" | "credit_pack";
  tier: MembershipTier | null;
  name: string;
  description: string | null;
  badge: string | null;
  priceFen: number;
  originalPriceFen: number | null;
  durationDays: number;
  grantCredits: number;
  discountMultiplier: string;
  maxProjects: number;
  maxSandboxes: number;
  features: string[];
  isFeatured: boolean;
}

export interface PublicPricingResponse {
  subscriptions: PublicPricingPlan[];
  creditPacks: PublicPricingPlan[];
  settings: {
    creditsPerYuan: number;
    trialFreeMode: boolean;
    registerBonusCredits: number;
    minCreditsToStart: number;
  };
}

interface ChannelOption {
  channel: "redemption" | "wechat" | "alipay";
  name: string;
  description: string;
  configured: boolean;
}

interface CreatedOrder {
  orderNo: string;
  channel: "wechat" | "alipay";
  status: "pending" | "paid" | "closed" | "refunded";
  amountFen: number;
  planName: string;
  mode: "instant" | "qrcode" | "redirect";
  qrImageUrl?: string;
  codeUrl?: string;
  payUrl?: string;
  expiresAt: string;
}

interface RedeemResult {
  orderNo: string;
  code: string;
  grantedCredits: number;
  membershipTier: MembershipTier | null;
  durationDays: number;
  wallet: {
    balanceCredits: number;
    effectiveTier: MembershipTier;
    membershipExpiresAt: string | null;
  };
}

const FALLBACK_PRICING: PublicPricingResponse = {
  subscriptions: [
    {
      id: "plan_free",
      kind: "subscription",
      tier: "free",
      name: "免费版",
      description: "先做出第一个完整应用，发给朋友或客户试用。",
      badge: null,
      priceFen: 0,
      originalPriceFen: null,
      durationDays: 0,
      grantCredits: 300,
      discountMultiplier: "1",
      maxProjects: 3,
      maxSandboxes: 1,
      features: ["注册即赠 300 体验积分", "最多 3 个可编辑项目", "同时运行 1 个云端沙箱"],
      isFeatured: false,
    },
    {
      id: "plan_vip_monthly",
      kind: "subscription",
      tier: "vip",
      name: "个人版",
      description: "适合持续打磨多个项目，长期托管线上作品。",
      badge: "最受欢迎",
      priceFen: 2900,
      originalPriceFen: 3900,
      durationDays: 30,
      grantCredits: 3500,
      discountMultiplier: "0.9",
      maxProjects: 15,
      maxSandboxes: 2,
      features: ["开通立赠 3,500 积分", "全系模型享 9 折优惠", "最多 15 个可编辑项目"],
      isFeatured: true,
    },
    {
      id: "plan_pro_monthly",
      kind: "subscription",
      tier: "pro",
      name: "专业版",
      description: "多项目并行开发，更充裕的云端生成时长与托管配额。",
      badge: "高阶推荐",
      priceFen: 9900,
      originalPriceFen: 12900,
      durationDays: 30,
      grantCredits: 12500,
      discountMultiplier: "0.8",
      maxProjects: 50,
      maxSandboxes: 4,
      features: ["开通立赠 12,500 积分", "全系模型享 8 折优惠", "最多 50 个项目与 4 个并发沙箱"],
      isFeatured: false,
    },
  ],
  creditPacks: [
    {
      id: "pack_credits_10",
      kind: "credit_pack",
      tier: null,
      name: "1,000 积分体验包",
      description: "轻量按需加购，积分永久有效。",
      badge: null,
      priceFen: 1000,
      originalPriceFen: null,
      durationDays: 0,
      grantCredits: 1000,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["立得 1,000 平台通用积分"],
      isFeatured: false,
    },
    {
      id: "pack_credits_30",
      kind: "credit_pack",
      tier: null,
      name: "3,200 积分加油包",
      description: "多赠 200 积分，适合高频迭代。",
      badge: "多赠 200",
      priceFen: 3000,
      originalPriceFen: 3200,
      durationDays: 0,
      grantCredits: 3200,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 3,200 积分（含 200 赠分）"],
      isFeatured: true,
    },
    {
      id: "pack_credits_100",
      kind: "credit_pack",
      tier: null,
      name: "11,500 积分畅享包",
      description: "多赠 1,500 积分，重度创作首选。",
      badge: "立省 15%",
      priceFen: 10000,
      originalPriceFen: 11500,
      durationDays: 0,
      grantCredits: 11500,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 11,500 积分（含 1,500 赠分）"],
      isFeatured: false,
    },
  ],
  settings: {
    creditsPerYuan: 100,
    trialFreeMode: true,
    registerBonusCredits: 300,
    minCreditsToStart: 5,
  },
};

function formatFen(fen: number): string {
  const yuan = fen / 100;
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
}

export function PricingDialog({
  initialView = "plans",
  initialPlanId,
  bannerMessage,
  onClose,
  onUpdated,
}: {
  initialView?: PricingView;
  initialPlanId?: string;
  bannerMessage?: string;
  onClose: () => void;
  onUpdated?: () => void;
}) {
  const [view, setView] = useState<PricingView>(initialView);
  const [catalog, setCatalog] = useState<PublicPricingResponse>(FALLBACK_PRICING);
  const [channels, setChannels] = useState<ChannelOption[]>([
    { channel: "wechat", name: "微信支付", description: "微信扫码支付", configured: false },
    { channel: "alipay", name: "支付宝", description: "支付宝扫码支付", configured: false },
  ]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanId || "plan_vip_monthly");
  const [selectedPackId, setSelectedPackId] = useState<string>("pack_credits_30");
  const [payChannel, setPayChannel] = useState<"wechat" | "alipay">("wechat");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [activeOrder, setActiveOrder] = useState<CreatedOrder | null>(null);
  const [orderPaid, setOrderPaid] = useState(false);

  // Redemption code state
  const [redeemCode, setRedeemCode] = useState("");
  const [redeemSuccess, setRedeemSuccess] = useState<RedeemResult | null>(null);

  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const titleId = useId();
  const statusId = useId();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<PublicPricingResponse>("/api/pricing")
      .then((data) => {
        if (cancelled) return;
        setCatalog(data);
        if (!initialPlanId) {
          const paidSub = data.subscriptions.find((p) => p.isFeatured && p.priceFen > 0)
            ?? data.subscriptions.find((p) => p.priceFen > 0);
          if (paidSub) setSelectedPlanId(paidSub.id);
        }
        const featuredPack = data.creditPacks.find((p) => p.isFeatured) ?? data.creditPacks[0];
        if (featuredPack) setSelectedPackId(featuredPack.id);
      })
      .catch(() => {});

    api<{ channels: ChannelOption[] }>("/api/billing/channels")
      .then((data) => {
        if (cancelled) return;
        const online = data.channels.filter((c) => c.channel === "wechat" || c.channel === "alipay");
        if (online.length) {
          setChannels(online);
          const firstReady = online.find((c) => c.configured);
          if (firstReady && (firstReady.channel === "wechat" || firstReady.channel === "alipay")) {
            setPayChannel(firstReady.channel);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [initialPlanId]);

  // Poll pending order every 3s
  useEffect(() => {
    if (!activeOrder || activeOrder.status !== "pending") return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      api<{ order: { status: CreatedOrder["status"] } }>(
        `/api/billing/orders/${encodeURIComponent(activeOrder.orderNo)}?sync=1`,
      )
        .then((res) => {
          if (cancelled) return;
          if (res.order.status === "paid") {
            setActiveOrder((prev) => (prev ? { ...prev, status: "paid" } : prev));
            setOrderPaid(true);
            onUpdated?.();
          } else if (res.order.status === "closed") {
            setActiveOrder((prev) => (prev ? { ...prev, status: "closed" } : prev));
          }
        })
        .catch(() => {});
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeOrder, onUpdated]);

  const paidSubscriptions = catalog.subscriptions.filter((item) => item.priceFen > 0);
  const currentPlan =
    view === "plans"
      ? paidSubscriptions.find((p) => p.id === selectedPlanId) ?? paidSubscriptions[0]
      : catalog.creditPacks.find((p) => p.id === selectedPackId) ?? catalog.creditPacks[0];

  const selectedChannelInfo = channels.find((c) => c.channel === payChannel);

  async function submitCheckout() {
    if (!currentPlan || busy) return;
    setBusy(true);
    setErrorMsg("");
    setActiveOrder(null);
    setOrderPaid(false);
    try {
      const res = await api<{ order: CreatedOrder }>("/api/billing/orders", {
        planId: currentPlan.id,
        channel: payChannel,
      });
      setActiveOrder(res.order);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        setErrorMsg("请先登录账号后再发起购买或充值。");
      } else {
        setErrorMsg(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitRedeem(event: FormEvent) {
    event.preventDefault();
    if (!redeemCode.trim() || busy) return;
    setBusy(true);
    setErrorMsg("");
    setRedeemSuccess(null);
    try {
      const res = await api<RedeemResult>("/api/billing/redeem", { code: redeemCode.trim() });
      setRedeemSuccess(res);
      setRedeemCode("");
      onUpdated?.();
    } catch (err) {
      setErrorMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="ws-pricing-dialog ws-pricing-dialog--wide"
      aria-labelledby={titleId}
      aria-describedby={statusId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropPress.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPress.current && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="ws-pricing-sheet">
        <header className="ws-pricing-header">
          <h2 id={titleId}>
            {view === "credits" ? "积分充值" : view === "redeem" ? "兑换码激活" : "升级会员方案"}
          </h2>
          <button ref={closeButton} type="button" aria-label="关闭弹窗" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div className="lc-pricing-tabs" role="tablist" aria-label="购买与充值方式">
          <button
            type="button"
            role="tab"
            aria-selected={view === "plans"}
            onClick={() => { setView("plans"); setErrorMsg(""); setActiveOrder(null); }}
          >
            <Sparkles size={14} aria-hidden="true" /> 会员套餐
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "credits"}
            onClick={() => { setView("credits"); setErrorMsg(""); setActiveOrder(null); }}
          >
            <Coins size={14} aria-hidden="true" /> 积分充值
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "redeem"}
            onClick={() => { setView("redeem"); setErrorMsg(""); setActiveOrder(null); }}
          >
            <Gift size={14} aria-hidden="true" /> 兑换码
          </button>
        </div>

        {bannerMessage && (
          <p className="lc-pricing-banner" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{bannerMessage}</span>
          </p>
        )}

        <p id={statusId} className="lc-pricing-sub">
          {catalog.settings.trialFreeMode
            ? `当前为试运营体验期（暂不扣积分）；正式计费按 1 元 = ${catalog.settings.creditsPerYuan} 积分结算。`
            : `平台积分按 1 元 = ${catalog.settings.creditsPerYuan} 积分结算，会员享受调用折扣与更多并发配额。`}
        </p>

        {view === "redeem" ? (
          <form className="lc-redeem-form" onSubmit={submitRedeem}>
            <label htmlFor="lc-redeem-input">输入兑换码 / 卡密</label>
            <div className="lc-redeem-row">
              <input
                id="lc-redeem-input"
                type="text"
                placeholder="例如：LC-VIP-2026-XXXX"
                value={redeemCode}
                onChange={(e) => { setRedeemCode(e.target.value); setErrorMsg(""); }}
                maxLength={64}
                disabled={busy}
                autoComplete="off"
              />
              <button type="submit" className="ws-pricing-purchase" disabled={!redeemCode.trim() || busy}>
                {busy ? <LoaderCircle size={15} className="lc-spin" /> : <Gift size={15} />}
                {busy ? "核销中…" : "立即兑换"}
              </button>
            </div>
            <p className="lc-topup-note">支持内测邀请码、活动赠分卡及企业采购激活码，核销后积分与会员权益立即到账。</p>

            {redeemSuccess && (
              <div className="lc-pricing-success" role="status">
                <strong><Check size={16} aria-hidden="true" /> 兑换成功！</strong>
                <p>
                  已发放
                  {redeemSuccess.grantedCredits > 0 ? ` ${redeemSuccess.grantedCredits.toLocaleString("zh-CN")} 积分` : ""}
                  {redeemSuccess.membershipTier && redeemSuccess.durationDays > 0
                    ? ` + ${redeemSuccess.membershipTier.toUpperCase()} 会员 ${redeemSuccess.durationDays} 天`
                    : ""}
                  ，当前可用余额 <b>{redeemSuccess.wallet.balanceCredits.toLocaleString("zh-CN")} 积分</b>。
                </p>
              </div>
            )}

            {errorMsg && (
              <p className="lc-pricing-error" role="alert">
                <CircleAlert size={15} aria-hidden="true" /> {errorMsg}
              </p>
            )}

            <footer className="ws-pricing-actions">
              <button type="button" className="ws-pricing-return" onClick={onClose}>关闭</button>
            </footer>
          </form>
        ) : activeOrder ? (
          <div className="lc-order-panel">
            {orderPaid ? (
              <div className="lc-pricing-success" role="status">
                <strong><Check size={16} aria-hidden="true" /> 支付成功，权益已自动到账！</strong>
                <p>订单号：{activeOrder.orderNo} · 方案：{activeOrder.planName}</p>
              </div>
            ) : (
              <>
                <div className="lc-order-qr">
                  {activeOrder.qrImageUrl ? (
                    <div style={{ background: "#fff", padding: 10, borderRadius: 12, border: "1px solid rgba(15,23,42,0.1)" }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activeOrder.qrImageUrl}
                        alt={`${activeOrder.channel === "wechat" ? "微信" : "支付宝"}付款二维码`}
                        width={200}
                        height={200}
                        style={{ display: "block", width: 200, height: 200, objectFit: "contain" }}
                      />
                    </div>
                  ) : (
                    <QrCode size={42} aria-hidden="true" />
                  )}
                  <strong>{activeOrder.planName} · ¥{formatFen(activeOrder.amountFen)}</strong>
                  <span>
                    {activeOrder.channel === "wechat" ? "请使用微信扫码完成支付" : "请使用支付宝扫码完成支付"} · 订单号：{activeOrder.orderNo}
                  </span>
                  {activeOrder.payUrl && (
                    <a
                      href={activeOrder.payUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ws-pricing-purchase"
                      style={{ textDecoration: "none", marginTop: 4 }}
                    >
                      <ExternalLink size={15} aria-hidden="true" />
                      打开收银台页面支付
                    </a>
                  )}
                  {!activeOrder.qrImageUrl && !activeOrder.payUrl && activeOrder.codeUrl && (
                    <code className="lc-order-codeurl">{activeOrder.codeUrl}</code>
                  )}
                  <small>支付完成后页面将每 3 秒自动核验并刷新积分余额…</small>
                </div>
              </>
            )}
            <footer className="ws-pricing-actions">
              <button type="button" className="ws-pricing-return" onClick={() => setActiveOrder(null)}>返回重选</button>
              <button type="button" className="ws-pricing-purchase" onClick={onClose}>完成</button>
            </footer>
          </div>
        ) : (
          <>
            {view === "plans" ? (
              <div className="lc-plan-choices" role="radiogroup" aria-label="选择会员套餐">
                {paidSubscriptions.map((plan) => {
                  const selected = currentPlan?.id === plan.id;
                  return (
                    <button
                      type="button"
                      key={plan.id}
                      role="radio"
                      aria-checked={selected}
                      className={"lc-plan-choice" + (selected ? " is-selected" : "")}
                      onClick={() => { setSelectedPlanId(plan.id); setErrorMsg(""); }}
                    >
                      <div className="lc-plan-choice-top">
                        <strong>
                          {plan.name} {plan.tier && <MembershipBadge tier={plan.tier} />}
                        </strong>
                        {plan.badge && <span className="lc-choice-badge">{plan.badge}</span>}
                      </div>
                      <div className="lc-plan-choice-price">
                        <b>¥{formatFen(plan.priceFen)}</b>
                        <small>/ {plan.durationDays || 30} 天</small>
                        {plan.originalPriceFen && plan.originalPriceFen > plan.priceFen && (
                          <s>¥{formatFen(plan.originalPriceFen)}</s>
                        )}
                      </div>
                      <ul className="lc-plan-choice-features">
                        {plan.features.slice(0, 3).map((feat) => (
                          <li key={feat}><Check size={12} aria-hidden="true" /> {feat}</li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>
            ) : (
              <fieldset className="lc-topup-amounts">
                <legend>选择积分充值包</legend>
                {catalog.creditPacks.map((pack) => (
                  <label key={pack.id}>
                    <input
                      type="radio"
                      name="topup-pack"
                      value={pack.id}
                      checked={currentPlan?.id === pack.id}
                      onChange={() => { setSelectedPackId(pack.id); setErrorMsg(""); }}
                    />
                    {pack.badge && <em className="lc-pack-badge">{pack.badge}</em>}
                    <b>¥{formatFen(pack.priceFen)}</b>
                    <span>{pack.grantCredits.toLocaleString("zh-CN")} 积分</span>
                  </label>
                ))}
              </fieldset>
            )}

            <div className="lc-channel-picker" role="radiogroup" aria-label="选择支付方式">
              {channels.map((ch) => (
                <button
                  type="button"
                  key={ch.channel}
                  role="radio"
                  aria-checked={payChannel === ch.channel}
                  className={"lc-channel-btn" + (payChannel === ch.channel ? " is-selected" : "")}
                  onClick={() => { setPayChannel(ch.channel as "wechat" | "alipay"); setErrorMsg(""); }}
                >
                  <CreditCard size={14} aria-hidden="true" />
                  <span>{ch.name}</span>
                  <small>{ch.configured ? "已就绪" : "待配商户"}</small>
                </button>
              ))}
            </div>

            {selectedChannelInfo && !selectedChannelInfo.configured && (
              <p className="lc-topup-note">
                当前环境尚未配置{selectedChannelInfo.name}商户密钥；你可以
                <button type="button" className="lc-inline-link" onClick={() => setView("redeem")}>
                  改用兑换码立即激活
                </button>
                。
              </p>
            )}

            {errorMsg && (
              <p className="lc-pricing-error" role="alert">
                <CircleAlert size={15} aria-hidden="true" /> {errorMsg}
              </p>
            )}

            <footer className="ws-pricing-actions">
              <button className="ws-pricing-return" type="button" onClick={onClose}>关闭</button>
              <button
                className="ws-pricing-purchase"
                type="button"
                disabled={!currentPlan || busy}
                onClick={submitCheckout}
              >
                {busy ? <LoaderCircle size={15} className="lc-spin" /> : <CreditCard size={15} aria-hidden="true" />}
                {busy
                  ? "创建订单中…"
                  : currentPlan
                    ? `立即支付 ¥${formatFen(currentPlan.priceFen)}`
                    : "请选择方案"}
              </button>
            </footer>
          </>
        )}
      </div>
    </dialog>
  );
}
