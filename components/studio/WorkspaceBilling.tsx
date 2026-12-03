"use client";

import {
  Check,
  CircleAlert,
  Clock,
  Coins,
  Cpu,
  CreditCard,
  Crown,
  Database,
  ExternalLink,
  Gift,
  HardDrive,
  History,
  Info,
  Layers,
  LoaderCircle,
  QrCode,
  Server,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import { AccountLink } from "./AccountDialog";
import type { PublicPricingPlan, PublicPricingResponse } from "./PricingDialog";
import "./workspace-billing.css";

export type BillingTab = "all" | "credits" | "plans" | "deploy" | "storage";

interface ChannelOption {
  channel: "redemption" | "wechat" | "alipay";
  name: string;
  description: string;
  configured: boolean;
}

interface WalletSummary {
  balanceCredits: number;
  frozenCredits: number;
  totalRechargedFen: number;
  totalSpentCredits: number;
  membershipTier: MembershipTier;
  effectiveTier: MembershipTier;
  membershipExpiresAt: string | null;
  status: "active" | "suspended";
}

interface LedgerItem {
  id: string;
  kind: string;
  deltaCredits: number;
  balanceAfter: number;
  remark: string | null;
  createdAt: string;
}

interface OrderRecord {
  orderNo: string;
  planName: string;
  amountFen: number;
  paidFen: number;
  channel: "redemption" | "wechat" | "alipay";
  status: "pending" | "paid" | "closed" | "refunded";
  paidAt: string | null;
  createdAt: string;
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

interface DeploySpec {
  id: "basic" | "standard" | "performance";
  name: string;
  tagline: string;
  description: string;
  cpu: string;
  memory: string;
  disk: string;
  diskGb: number;
  recommended?: boolean;
  monthlyFen: number;
  prices: {
    "30": { fen: number; saveYuan: number };
    "90": { fen: number; saveYuan: number };
    "365": { fen: number; saveYuan: number };
  };
}

interface StorageAddon {
  id: string;
  name: string;
  description: string;
  priceFen: number;
  quotaLabel: string;
  scopeLabel: string;
  validityLabel: string;
  badge?: string;
}

type DeployDurationKey = "30" | "90" | "365";

type SelectedItem =
  | { kind: "credit_pack"; plan: PublicPricingPlan }
  | { kind: "subscription"; plan: PublicPricingPlan }
  | { kind: "deploy"; spec: DeploySpec; duration: DeployDurationKey }
  | { kind: "storage"; addon: StorageAddon };

const DEPLOY_SPECS: DeploySpec[] = [
  {
    id: "basic",
    name: "基础型",
    tagline: "入门之选，轻量可用",
    description: "独享运行资源，适合个人项目与轻量业务长期在线托管",
    cpu: "1 核 CPU",
    memory: "1G 内存",
    disk: "5G 磁盘",
    diskGb: 5,
    monthlyFen: 4000,
    prices: {
      "30": { fen: 4000, saveYuan: 0 },
      "90": { fen: 10800, saveYuan: 12 },
      "365": { fen: 39800, saveYuan: 82 },
    },
  },
  {
    id: "standard",
    name: "标准型",
    tagline: "大多数用户选择",
    description: "独享运行资源，适合全栈 Web 应用与门店系统稳定部署",
    cpu: "2 核 CPU",
    memory: "2G 内存",
    disk: "10G 磁盘",
    diskGb: 10,
    recommended: true,
    monthlyFen: 7000,
    prices: {
      "30": { fen: 7000, saveYuan: 0 },
      "90": { fen: 19800, saveYuan: 12 },
      "365": { fen: 69800, saveYuan: 142 },
    },
  },
  {
    id: "performance",
    name: "性能型",
    tagline: "更强性能，轻松应对高负载",
    description: "独享高配容器资源，适合高并发访问与复杂数据处理应用",
    cpu: "4 核 CPU",
    memory: "4G 内存",
    disk: "20G 磁盘",
    diskGb: 20,
    monthlyFen: 12800,
    prices: {
      "30": { fen: 12800, saveYuan: 0 },
      "90": { fen: 36800, saveYuan: 16 },
      "365": { fen: 139800, saveYuan: 138 },
    },
  },
];

const DEPLOY_DURATIONS: Array<{ key: DeployDurationKey; label: string; days: number; months: number; recommended?: boolean }> = [
  { key: "30", label: "1 个月", days: 30, months: 1, recommended: true },
  { key: "90", label: "3 个月", days: 90, months: 3 },
  { key: "365", label: "1 年", days: 365, months: 12 },
];

const STORAGE_ADDONS: StorageAddon[] = [
  {
    id: "storage_workspace_10g",
    name: "工作区源码空间 10GB",
    description: "扩容工作区项目源码与历史版本快照上限 +10GB，永久有效（不影响免费额度）。",
    priceFen: 5000,
    quotaLabel: "工作区 +10 GB",
    scopeLabel: "工作区源码与快照",
    validityLabel: "永久有效",
    badge: "扩容推荐",
  },
  {
    id: "storage_appdata_5g",
    name: "应用数据空间 5GB",
    description: "扩容已发布全栈应用的 SQLite 数据库与上传文件存储上限 +5GB，永久有效。",
    priceFen: 2500,
    quotaLabel: "应用数据 +5 GB",
    scopeLabel: "公网应用持久化存储",
    validityLabel: "永久有效",
  },
];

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
      features: ["注册即赠 300 体验积分", "最多 3 个可编辑项目", "同时运行 1 个云端沙箱", "支持公网在线发布与源码导出"],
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
      features: ["开通立赠 3,500 积分（约 ¥35 额度）", "全系模型享 9 折会员优惠", "最多 15 个可编辑项目 · 2 并发沙箱", "支持 5 个长期在线公开作品"],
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
      features: ["开通立赠 12,500 积分（约 ¥125 额度）", "全系模型享 8 折尊享优惠", "最多 50 个项目与 4 个并发沙箱", "支持 20 个长期在线公开作品与优先队列"],
      isFeatured: false,
    },
  ],
  creditPacks: [
    {
      id: "pack_credits_10",
      kind: "credit_pack",
      tier: null,
      name: "1,000 积分体验包",
      description: "轻量按需加购，积分永久有效不过期。",
      badge: null,
      priceFen: 1000,
      originalPriceFen: null,
      durationDays: 0,
      grantCredits: 1000,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["立得 1,000 平台通用积分", "全模型、自由对话、AI 生图通用"],
      isFeatured: false,
    },
    {
      id: "pack_credits_30",
      kind: "credit_pack",
      tier: null,
      name: "3,200 积分加油包",
      description: "最受欢迎的日常充值档，多赠 200 积分。",
      badge: "多赠 200",
      priceFen: 3000,
      originalPriceFen: 3200,
      durationDays: 0,
      grantCredits: 3200,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 3,200 积分（含 200 赠分）", "全模型、自由对话、AI 生图通用"],
      isFeatured: true,
    },
    {
      id: "pack_credits_100",
      kind: "credit_pack",
      tier: null,
      name: "11,500 积分畅享包",
      description: "重度创作首选，一次备足完整项目额度。",
      badge: "多送 15%",
      priceFen: 10000,
      originalPriceFen: 11500,
      durationDays: 0,
      grantCredits: 11500,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 11,500 积分（含 1,500 赠分）", "全模型、自由对话、AI 生图通用"],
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

const LEDGER_LABELS: Record<string, string> = {
  register_bonus: "注册赠分",
  recharge: "积分充值",
  subscription_grant: "会员赠分",
  usage_deduct: "模型扣费",
  admin_adjust: "人工调账",
  refund: "订单退款",
  redeem: "兑换码",
};

const ORDER_STATUS_LABELS: Record<OrderRecord["status"], string> = {
  paid: "已支付",
  pending: "待支付",
  closed: "已关闭",
  refunded: "已退款",
};

const CHANNEL_LABELS: Record<OrderRecord["channel"], string> = {
  wechat: "微信支付",
  alipay: "支付宝",
  redemption: "兑换码",
};

function formatFen(fen: number, forceDecimals = false): string {
  const yuan = fen / 100;
  if (forceDecimals) return yuan.toFixed(2);
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function discountLabel(multiplier: string): string {
  const n = Number(multiplier);
  if (!Number.isFinite(n) || n >= 1 || n <= 0) return "原价计费";
  const fold = Math.round(n * 100) / 10;
  return `全系 ${Number.isInteger(fold) ? fold : fold.toFixed(1)} 折`;
}

export function WorkspaceBilling({
  initialTab = "credits",
  user,
  onWalletUpdated,
}: {
  initialTab?: BillingTab;
  user: { email: string; membershipTier?: MembershipTier } | null;
  onWalletUpdated?: () => void;
}) {
  const [tabState, setTabState] = useState<{ base: BillingTab; current: BillingTab }>({
    base: initialTab,
    current: initialTab,
  });
  const tab = tabState.base === initialTab ? tabState.current : initialTab;
  const setTab = useCallback(
    (next: BillingTab) => setTabState({ base: initialTab, current: next }),
    [initialTab],
  );
  const [catalog, setCatalog] = useState<PublicPricingResponse>(FALLBACK_PRICING);
  const [channels, setChannels] = useState<ChannelOption[]>([
    { channel: "wechat", name: "微信支付", description: "微信扫码 / 收银台支付", configured: true },
    { channel: "alipay", name: "支付宝", description: "支付宝扫码支付", configured: false },
  ]);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [ledger, setLedger] = useState<LedgerItem[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Selection states
  const [selectedState, setSelectedState] = useState<{ base: BillingTab; item: SelectedItem }>(() => ({
    base: initialTab,
    item: {
      kind: initialTab === "plans" ? "subscription" : "credit_pack",
      plan:
        initialTab === "plans"
          ? FALLBACK_PRICING.subscriptions.find((p) => p.isFeatured && p.priceFen > 0) ?? FALLBACK_PRICING.subscriptions[1]
          : FALLBACK_PRICING.creditPacks.find((p) => p.isFeatured) ?? FALLBACK_PRICING.creditPacks[0],
    },
  }));
  const [deploySpecId, setDeploySpecId] = useState<DeploySpec["id"]>("standard");
  const [deployDuration, setDeployDuration] = useState<DeployDurationKey>("30");

  const defaultSelectedForTab = useCallback(
    (targetTab: BillingTab): SelectedItem => {
      if (targetTab === "plans") {
        const target =
          catalog.subscriptions.find((p) => p.isFeatured && p.priceFen > 0) ??
          catalog.subscriptions.find((p) => p.priceFen > 0) ??
          FALLBACK_PRICING.subscriptions[1];
        return { kind: "subscription", plan: target };
      }
      if (targetTab === "deploy") {
        const spec = DEPLOY_SPECS.find((s) => s.id === deploySpecId) ?? DEPLOY_SPECS[1];
        return { kind: "deploy", spec, duration: deployDuration };
      }
      if (targetTab === "storage") {
        return { kind: "storage", addon: STORAGE_ADDONS[0] };
      }
      const target = catalog.creditPacks.find((p) => p.isFeatured) ?? catalog.creditPacks[0] ?? FALLBACK_PRICING.creditPacks[0];
      return { kind: "credit_pack", plan: target };
    },
    [catalog.creditPacks, catalog.subscriptions, deployDuration, deploySpecId],
  );

  const selected = selectedState.base === initialTab ? selectedState.item : defaultSelectedForTab(initialTab);
  const setSelected = useCallback(
    (updater: SelectedItem | ((prev: SelectedItem) => SelectedItem)) => {
      setSelectedState((prev) => {
        const current = prev.base === initialTab ? prev.item : defaultSelectedForTab(initialTab);
        const next = typeof updater === "function" ? updater(current) : updater;
        return { base: initialTab, item: next };
      });
    },
    [defaultSelectedForTab, initialTab],
  );

  // Checkout states
  const [payChannel, setPayChannel] = useState<"wechat" | "alipay">("wechat");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [activeOrder, setActiveOrder] = useState<CreatedOrder | null>(null);
  const [orderPaid, setOrderPaid] = useState(false);

  // Redemption states
  const [redeemCode, setRedeemCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState("");
  const [redeemSuccess, setRedeemSuccess] = useState<RedeemResult | null>(null);
  const redeemInputRef = useRef<HTMLInputElement>(null);

  // History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<"orders" | "ledger">("orders");

  const loadWalletAndOrders = useCallback(async () => {
    if (!user) return;
    setLoadingHistory(true);
    try {
      const [walletRes, ordersRes] = await Promise.all([
        api<{ wallet: WalletSummary; ledger: LedgerItem[] }>("/api/account/wallet?limit=30").catch(() => null),
        api<{ orders: OrderRecord[] }>("/api/billing/orders").catch(() => null),
      ]);
      if (walletRes) {
        setWallet(walletRes.wallet);
        setLedger(walletRes.ledger || []);
      }
      if (ordersRes) {
        setOrders(ordersRes.orders || []);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    api<PublicPricingResponse>("/api/pricing")
      .then((data) => {
        if (cancelled) return;
        setCatalog(data);
        setSelectedState((prev) => {
          const item = prev.item;
          if (item.kind === "credit_pack") {
            const matched = data.creditPacks.find((p) => p.id === item.plan.id)
              ?? data.creditPacks.find((p) => p.isFeatured)
              ?? data.creditPacks[0];
            return matched ? { ...prev, item: { kind: "credit_pack", plan: matched } } : prev;
          }
          if (item.kind === "subscription") {
            const matched = data.subscriptions.find((p) => p.id === item.plan.id)
              ?? data.subscriptions.find((p) => p.isFeatured && p.priceFen > 0)
              ?? data.subscriptions.find((p) => p.priceFen > 0);
            return matched ? { ...prev, item: { kind: "subscription", plan: matched } } : prev;
          }
          return prev;
        });
      })
      .catch(() => {});

    api<{ channels: ChannelOption[] }>("/api/billing/channels")
      .then((data) => {
        if (cancelled) return;
        const online = data.channels.filter((c) => c.channel === "wechat" || c.channel === "alipay");
        if (online.length) {
          setChannels(online);
          const ready = online.find((c) => c.configured);
          if (ready && (ready.channel === "wechat" || ready.channel === "alipay")) {
            setPayChannel(ready.channel);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([
      api<{ wallet: WalletSummary; ledger: LedgerItem[] }>("/api/account/wallet?limit=30").catch(() => null),
      api<{ orders: OrderRecord[] }>("/api/billing/orders").catch(() => null),
    ]).then(([walletRes, ordersRes]) => {
      if (cancelled) return;
      if (walletRes) {
        setWallet(walletRes.wallet);
        setLedger(walletRes.ledger || []);
      }
      if (ordersRes) {
        setOrders(ordersRes.orders || []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Poll pending payment order every 3s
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
            void loadWalletAndOrders();
            onWalletUpdated?.();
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
  }, [activeOrder, loadWalletAndOrders, onWalletUpdated]);

  const paidSubscriptions = useMemo(
    () => catalog.subscriptions.filter((p) => p.priceFen > 0),
    [catalog.subscriptions],
  );
  const creditsPerYuan = catalog.settings.creditsPerYuan || 100;

  // All 9 deploy cards for the "全部" tab view
  const allDeployCards = useMemo(() => {
    const items: Array<{ spec: DeploySpec; duration: DeployDurationKey; days: number; fen: number; saveYuan: number }> = [];
    for (const dur of DEPLOY_DURATIONS) {
      for (const spec of DEPLOY_SPECS) {
        const p = spec.prices[dur.key];
        items.push({ spec, duration: dur.key, days: dur.days, fen: p.fen, saveYuan: p.saveYuan });
      }
    }
    return items;
  }, []);

  const totalCount = catalog.creditPacks.length + paidSubscriptions.length + allDeployCards.length + STORAGE_ADDONS.length;

  function switchTab(next: BillingTab) {
    setTab(next);
    setErrorMsg("");
    if (next === "credits") {
      const target = catalog.creditPacks.find((p) => p.isFeatured) ?? catalog.creditPacks[0];
      if (target) setSelected({ kind: "credit_pack", plan: target });
    } else if (next === "plans") {
      const target = paidSubscriptions.find((p) => p.isFeatured) ?? paidSubscriptions[0];
      if (target) setSelected({ kind: "subscription", plan: target });
    } else if (next === "deploy") {
      const spec = DEPLOY_SPECS.find((s) => s.id === deploySpecId) ?? DEPLOY_SPECS[1];
      setSelected({ kind: "deploy", spec, duration: deployDuration });
    } else if (next === "storage") {
      setSelected({ kind: "storage", addon: STORAGE_ADDONS[0] });
    }
  }

  function selectDeploySpec(spec: DeploySpec) {
    setDeploySpecId(spec.id);
    setSelected({ kind: "deploy", spec, duration: deployDuration });
    setErrorMsg("");
  }

  function selectDeployDuration(dur: DeployDurationKey) {
    setDeployDuration(dur);
    const spec = DEPLOY_SPECS.find((s) => s.id === deploySpecId) ?? DEPLOY_SPECS[1];
    setSelected({ kind: "deploy", spec, duration: dur });
    setErrorMsg("");
  }

  const activeDeploySpec = DEPLOY_SPECS.find((s) => s.id === deploySpecId) ?? DEPLOY_SPECS[1];
  const selectedChannelInfo = channels.find((c) => c.channel === payChannel);

  // Derived checkout summary
  const checkoutInfo = useMemo(() => {
    if (selected.kind === "credit_pack") {
      const p = selected.plan;
      const baseCredits = Math.round((p.priceFen / 100) * creditsPerYuan);
      const bonusCredits = Math.max(0, p.grantCredits - baseCredits);
      return {
        canCheckout: p.priceFen > 0,
        comingSoon: false,
        title: p.name,
        scope: "全站通用（应用 / 对话 / 生图）",
        priceFen: p.priceFen,
        arrivalText: `${p.grantCredits.toLocaleString("zh-CN")} 积分`,
        ctaLabel: `立即充值 ¥${formatFen(p.priceFen, true)}`,
        rows: [
          { label: "基础积分", value: `${Math.min(baseCredits, p.grantCredits).toLocaleString("zh-CN")} 积分` },
          ...(bonusCredits > 0 ? [{ label: "加赠积分", value: `+ ${bonusCredits.toLocaleString("zh-CN")} 积分`, highlight: true }] : []),
          { label: "有效期", value: "永久有效" },
        ],
      };
    }
    if (selected.kind === "subscription") {
      const p = selected.plan;
      return {
        canCheckout: p.priceFen > 0,
        comingSoon: false,
        title: `${p.name}${p.durationDays > 0 ? ` · ${p.durationDays}天` : ""}`,
        scope: "会员权益 + 全站通用积分",
        priceFen: p.priceFen,
        arrivalText: p.grantCredits > 0 ? `${p.grantCredits.toLocaleString("zh-CN")} 积分 + ${p.name}` : p.name,
        ctaLabel: p.priceFen > 0 ? `立即开通 ¥${formatFen(p.priceFen, true)}` : "注册默认包含",
        rows: [
          ...(p.grantCredits > 0 ? [{ label: "开通立赠", value: `+ ${p.grantCredits.toLocaleString("zh-CN")} 积分`, highlight: true }] : []),
          { label: "模型折扣", value: discountLabel(p.discountMultiplier) },
          { label: "项目 / 沙箱", value: `${p.maxProjects} 项目 · ${p.maxSandboxes} 并发沙箱` },
          { label: "有效时长", value: p.durationDays > 0 ? `${p.durationDays} 天` : "永久有效" },
        ],
      };
    }
    if (selected.kind === "deploy") {
      const { spec, duration } = selected;
      const price = spec.prices[duration];
      const durInfo = DEPLOY_DURATIONS.find((d) => d.key === duration) ?? DEPLOY_DURATIONS[0];
      return {
        canCheckout: false,
        comingSoon: true,
        title: `部署位 · ${spec.name} · ${formatFen(price.fen)}元/${durInfo.days}天`,
        scope: "独立公网应用托管容器",
        priceFen: price.fen,
        arrivalText: `部署位 ×1 · ${spec.diskGb}GB 存储`,
        ctaLabel: "独立部署位即将开放",
        rows: [
          { label: "托管规格", value: `${spec.cpu} · ${spec.memory}` },
          { label: "应用磁盘", value: `${spec.diskGb} GB · ${durInfo.days} 天有效` },
          ...(price.saveYuan > 0 ? [{ label: "周期立省", value: `省 ¥${price.saveYuan}`, highlight: true }] : []),
          { label: "开放状态", value: "即将上线（敬请期待）" },
        ],
      };
    }
    const addon = selected.addon;
    return {
      canCheckout: false,
      comingSoon: true,
      title: addon.name,
      scope: addon.scopeLabel,
      priceFen: addon.priceFen,
      arrivalText: addon.quotaLabel,
      ctaLabel: "存储扩容即将开放",
      rows: [
        { label: "扩容容量", value: addon.quotaLabel },
        { label: "有效期", value: addon.validityLabel },
        { label: "开放状态", value: "即将上线（敬请期待）" },
      ],
    };
  }, [selected, creditsPerYuan]);

  async function submitCheckout() {
    if (busy || !checkoutInfo.canCheckout) return;
    if (selected.kind !== "credit_pack" && selected.kind !== "subscription") return;
    setBusy(true);
    setErrorMsg("");
    setActiveOrder(null);
    setOrderPaid(false);
    try {
      const res = await api<{ order: CreatedOrder }>("/api/billing/orders", {
        planId: selected.plan.id,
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
    if (!redeemCode.trim() || redeeming) return;
    setRedeeming(true);
    setRedeemError("");
    setRedeemSuccess(null);
    try {
      const res = await api<RedeemResult>("/api/billing/redeem", { code: redeemCode.trim() });
      setRedeemSuccess(res);
      setRedeemCode("");
      await loadWalletAndOrders();
      onWalletUpdated?.();
    } catch (err) {
      setRedeemError(errorText(err));
    } finally {
      setRedeeming(false);
    }
  }

  function focusRedeem() {
    if (tab !== "all" && tab !== "credits") setTab("credits");
    window.setTimeout(() => {
      redeemInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      redeemInputRef.current?.focus();
    }, 60);
  }

  const effectiveTier: MembershipTier = wallet?.effectiveTier ?? user?.membershipTier ?? "free";
  const balanceCredits = wallet?.balanceCredits ?? 0;

  return (
    <section className="ws-billing-page" aria-label="积分与算力商城">
      <div className="ws-billing-container">
        <header className="ws-billing-head">
          <div>
            <div className="ws-billing-title-row">
              <h1>积分与算力商城</h1>
              {catalog.settings.trialFreeMode && (
                <span className="ws-billing-trial-pill">
                  <Sparkles size={12} aria-hidden="true" />
                  试运营体验期 · 暂不扣分
                </span>
              )}
            </div>
            <p className="ws-billing-sub">
              选择积分包、会员套餐、独立部署位或存储扩容，充得越多、送得越多，1 元 = {creditsPerYuan} 平台通用积分。
            </p>
          </div>
          <div className="ws-billing-head-actions">
            <button type="button" className="ws-outlined" onClick={focusRedeem}>
              <Gift size={14} aria-hidden="true" />
              兑换码激活
            </button>
            <button
              type="button"
              className="ws-outlined"
              onClick={() => {
                setHistoryOpen(true);
                void loadWalletAndOrders();
              }}
            >
              <History size={14} aria-hidden="true" />
              充值记录
            </button>
          </div>
        </header>

        <div className="ws-billing-tabs" role="tablist" aria-label="商品分类">
          {(
            [
              ["all", "全部", totalCount],
              ["credits", "积分包", catalog.creditPacks.length],
              ["plans", "会员套餐", paidSubscriptions.length],
              ["deploy", "部署位", allDeployCards.length],
              ["storage", "存储空间", STORAGE_ADDONS.length],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={"ws-billing-tab" + (tab === key ? " is-active" : "")}
              onClick={() => switchTab(key)}
            >
              <span>{label}</span>
              <small>{count}</small>
            </button>
          ))}
        </div>

        <div className="ws-billing-layout">
          <div className="ws-billing-catalog">
            {/* Credit Packs */}
            {(tab === "all" || tab === "credits") && (
              <div className="ws-billing-section">
                {tab === "all" && (
                  <div className="ws-billing-sec-head">
                    <h2><Coins size={15} aria-hidden="true" /> 积分包</h2>
                    <span>永久有效 · 全站模型、对话与 AI 生图通用</span>
                  </div>
                )}
                <div className="ws-billing-grid">
                  {catalog.creditPacks.map((pack) => {
                    const isSelected = selected.kind === "credit_pack" && selected.plan.id === pack.id;
                    const baseCredits = Math.round((pack.priceFen / 100) * creditsPerYuan);
                    const bonus = Math.max(0, pack.grantCredits - baseCredits);
                    return (
                      <button
                        key={pack.id}
                        type="button"
                        className={"ws-shop-card" + (isSelected ? " is-selected" : "")}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelected({ kind: "credit_pack", plan: pack });
                          setErrorMsg("");
                        }}
                      >
                        <div className="ws-shop-card-top">
                          <div className="ws-shop-badges">
                            {pack.isFeatured && <span className="ws-shop-badge is-hot">推荐</span>}
                            {pack.badge && <span className="ws-shop-badge is-bonus">{pack.badge}</span>}
                            <strong className="ws-shop-card-name">{pack.name}</strong>
                          </div>
                          {isSelected && (
                            <span className="ws-shop-check" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          )}
                        </div>

                        <div className="ws-shop-price-row">
                          <span className="ws-shop-currency">¥</span>
                          <strong className="ws-shop-price">{formatFen(pack.priceFen, true)}</strong>
                          {pack.originalPriceFen && pack.originalPriceFen > pack.priceFen && (
                            <s className="ws-shop-orig">¥{formatFen(pack.originalPriceFen, true)}</s>
                          )}
                        </div>
                        {pack.description && <p className="ws-shop-desc">{pack.description}</p>}

                        <div className="ws-shop-perks">
                          <div className="ws-shop-perk">
                            <span>
                              <Check size={13} aria-hidden="true" />
                              实得 {pack.grantCredits.toLocaleString("zh-CN")} 积分
                              {bonus > 0 ? `（含 ${bonus.toLocaleString("zh-CN")} 赠分）` : ""}
                            </span>
                            <small>永久有效</small>
                          </div>
                          <div className="ws-shop-perk">
                            <span>
                              <Check size={13} aria-hidden="true" />
                              全站应用创作 / 自由对话 / AI 生图通用
                            </span>
                            <small>即买即到</small>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Membership Subscriptions */}
            {(tab === "all" || tab === "plans") && (
              <div className="ws-billing-section">
                {tab === "all" && (
                  <div className="ws-billing-sec-head">
                    <h2><Crown size={15} aria-hidden="true" /> 会员套餐</h2>
                    <span>开通立赠大额积分，并享全系模型调用折扣与更高沙箱并发</span>
                  </div>
                )}
                <div className="ws-billing-grid">
                  {paidSubscriptions.map((plan) => {
                    const isSelected = selected.kind === "subscription" && selected.plan.id === plan.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        className={"ws-shop-card" + (isSelected ? " is-selected" : "")}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelected({ kind: "subscription", plan });
                          setErrorMsg("");
                        }}
                      >
                        <div className="ws-shop-card-top">
                          <div className="ws-shop-badges">
                            {plan.isFeatured && <span className="ws-shop-badge is-hot">推荐</span>}
                            {plan.badge && !plan.isFeatured && <span className="ws-shop-badge is-bonus">{plan.badge}</span>}
                            <strong className="ws-shop-card-name">{plan.name}</strong>
                            {plan.tier && <MembershipBadge tier={plan.tier} />}
                          </div>
                          {isSelected && (
                            <span className="ws-shop-check" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          )}
                        </div>

                        <div className="ws-shop-price-row">
                          <span className="ws-shop-currency">¥</span>
                          <strong className="ws-shop-price">{formatFen(plan.priceFen, true)}</strong>
                          <span className="ws-shop-unit">/ {plan.durationDays || 30} 天</span>
                          {plan.originalPriceFen && plan.originalPriceFen > plan.priceFen && (
                            <s className="ws-shop-orig">¥{formatFen(plan.originalPriceFen, true)}</s>
                          )}
                        </div>
                        {plan.description && <p className="ws-shop-desc">{plan.description}</p>}

                        <div className="ws-shop-spec-strip">
                          <span className="ws-shop-spec-pill">{discountLabel(plan.discountMultiplier)}</span>
                          <span>最多 {plan.maxProjects} 个项目 · {plan.maxSandboxes} 并发沙箱</span>
                        </div>

                        <div className="ws-shop-perks">
                          {plan.features.slice(0, 3).map((feat) => (
                            <div className="ws-shop-perk" key={feat}>
                              <span>
                                <Check size={13} aria-hidden="true" />
                                {feat}
                              </span>
                            </div>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Deploy Slots: 2-step configurator on "deploy" tab, compact grid on "all" tab */}
            {tab === "deploy" && (
              <div className="ws-deploy-panel">
                <div className="ws-deploy-step">
                  <div className="ws-deploy-step-head">
                    <span className="ws-step-num">1</span>
                    <strong>选择部署规格</strong>
                    <small>根据应用规模选择合适的独立托管配置</small>
                    <span className="ws-coming-pill">即将开放</span>
                  </div>
                  <div className="ws-deploy-spec-grid">
                    {DEPLOY_SPECS.map((spec) => {
                      const isActive = activeDeploySpec.id === spec.id;
                      return (
                        <button
                          key={spec.id}
                          type="button"
                          className={"ws-spec-card" + (isActive ? " is-selected" : "")}
                          aria-pressed={isActive}
                          onClick={() => selectDeploySpec(spec)}
                        >
                          <div className="ws-shop-card-top">
                            <div className="ws-shop-badges">
                              {spec.recommended && <span className="ws-shop-badge is-hot">★ 推荐</span>}
                              <strong className="ws-shop-card-name">{spec.name}</strong>
                            </div>
                            {isActive && (
                              <span className="ws-shop-check" aria-hidden="true">
                                <Check size={12} />
                              </span>
                            )}
                          </div>
                          <p className="ws-shop-desc">{spec.description}</p>
                          <ul className="ws-spec-hw">
                            <li><Cpu size={13} aria-hidden="true" /> {spec.cpu}</li>
                            <li><Layers size={13} aria-hidden="true" /> {spec.memory}</li>
                            <li><HardDrive size={13} aria-hidden="true" /> {spec.disk}</li>
                          </ul>
                          <div className="ws-shop-price-row">
                            <span className="ws-shop-currency">¥</span>
                            <strong className="ws-shop-price is-md">{formatFen(spec.monthlyFen)}</strong>
                            <span className="ws-shop-unit">/ 月</span>
                          </div>
                          <small className="ws-spec-tagline">{spec.tagline}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ws-deploy-divider" />

                <div className="ws-deploy-step">
                  <div className="ws-deploy-step-head">
                    <span className="ws-step-num">2</span>
                    <strong>选择购买时长</strong>
                    <small>选择适合你的应用托管周期</small>
                  </div>
                  <div className="ws-deploy-dur-grid">
                    {DEPLOY_DURATIONS.map((dur) => {
                      const price = activeDeploySpec.prices[dur.key];
                      const perMonth = (price.fen / 100 / dur.months).toFixed(price.fen % (dur.months * 100) === 0 ? 0 : 2);
                      const isActive = deployDuration === dur.key;
                      return (
                        <button
                          key={dur.key}
                          type="button"
                          className={"ws-dur-card" + (isActive ? " is-selected" : "")}
                          aria-pressed={isActive}
                          onClick={() => selectDeployDuration(dur.key)}
                        >
                          <div className="ws-shop-card-top">
                            <div className="ws-shop-badges">
                              {dur.recommended && <span className="ws-shop-badge is-hot">推荐</span>}
                              <strong className="ws-shop-card-name">{dur.label}</strong>
                            </div>
                            {isActive && (
                              <span className="ws-shop-check" aria-hidden="true">
                                <Check size={12} />
                              </span>
                            )}
                          </div>
                          <div className="ws-shop-price-row">
                            <span className="ws-shop-currency">¥</span>
                            <strong className="ws-shop-price is-md">{formatFen(price.fen)}</strong>
                          </div>
                          <small className="ws-dur-unit">¥{perMonth} / 月</small>
                          {price.saveYuan > 0 && (
                            <span className="ws-dur-save">比按月购买节省 ¥{price.saveYuan}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {tab === "all" && (
              <div className="ws-billing-section">
                <div className="ws-billing-sec-head">
                  <h2><Server size={15} aria-hidden="true" /> 部署位（独立公网托管规格）</h2>
                  <span className="ws-coming-pill">即将开放</span>
                </div>
                <div className="ws-billing-grid">
                  {allDeployCards.map((item) => {
                    const isSelected =
                      selected.kind === "deploy" &&
                      selected.spec.id === item.spec.id &&
                      selected.duration === item.duration;
                    return (
                      <button
                        key={`${item.spec.id}-${item.duration}`}
                        type="button"
                        className={"ws-shop-card" + (isSelected ? " is-selected" : "")}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setDeploySpecId(item.spec.id);
                          setDeployDuration(item.duration);
                          setSelected({ kind: "deploy", spec: item.spec, duration: item.duration });
                          setErrorMsg("");
                        }}
                      >
                        <div className="ws-shop-card-top">
                          <div className="ws-shop-badges">
                            {item.spec.recommended && item.duration === "30" && (
                              <span className="ws-shop-badge is-hot">推荐</span>
                            )}
                            {item.saveYuan > 0 && (
                              <span className="ws-shop-badge is-bonus">省 ¥{item.saveYuan}</span>
                            )}
                            <strong className="ws-shop-card-name">
                              部署位 · {item.spec.name} · {formatFen(item.fen)}元/{item.days}天
                            </strong>
                          </div>
                          {isSelected && (
                            <span className="ws-shop-check" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          )}
                        </div>
                        <div className="ws-shop-price-row">
                          <span className="ws-shop-currency">¥</span>
                          <strong className="ws-shop-price">{formatFen(item.fen, true)}</strong>
                        </div>
                        <p className="ws-shop-desc">{item.spec.description}</p>
                        <div className="ws-shop-spec-strip">
                          <span className="ws-shop-spec-pill">{item.spec.name}</span>
                          <span>{item.spec.cpu} · {item.spec.memory}（托管容器配置）</span>
                        </div>
                        <div className="ws-shop-perks">
                          <div className="ws-shop-perk">
                            <span><Check size={13} aria-hidden="true" /> 部署位 ×1</span>
                            <small>{item.days} 天有效</small>
                          </div>
                          <div className="ws-shop-perk">
                            <span><Check size={13} aria-hidden="true" /> 应用数据 {item.spec.diskGb} GB</span>
                            <small>{item.days} 天有效</small>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Storage Space Add-ons */}
            {(tab === "all" || tab === "storage") && (
              <div className="ws-billing-section">
                <div className="ws-billing-sec-head">
                  <h2><Database size={15} aria-hidden="true" /> 存储空间扩容</h2>
                  <span className="ws-coming-pill">即将开放</span>
                </div>
                <div className="ws-billing-grid">
                  {STORAGE_ADDONS.map((addon) => {
                    const isSelected = selected.kind === "storage" && selected.addon.id === addon.id;
                    return (
                      <button
                        key={addon.id}
                        type="button"
                        className={"ws-shop-card" + (isSelected ? " is-selected" : "")}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelected({ kind: "storage", addon });
                          setErrorMsg("");
                        }}
                      >
                        <div className="ws-shop-card-top">
                          <div className="ws-shop-badges">
                            {addon.badge && <span className="ws-shop-badge is-bonus">{addon.badge}</span>}
                            <strong className="ws-shop-card-name">{addon.name}</strong>
                          </div>
                          {isSelected && (
                            <span className="ws-shop-check" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          )}
                        </div>
                        <div className="ws-shop-price-row">
                          <span className="ws-shop-currency">¥</span>
                          <strong className="ws-shop-price">{formatFen(addon.priceFen, true)}</strong>
                        </div>
                        <p className="ws-shop-desc">{addon.description}</p>
                        <div className="ws-shop-perks">
                          <div className="ws-shop-perk">
                            <span><Check size={13} aria-hidden="true" /> {addon.quotaLabel}</span>
                            <small>{addon.validityLabel}</small>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inline Redemption Code Card */}
            {(tab === "all" || tab === "credits" || tab === "plans") && (
              <form className="ws-redeem-card" onSubmit={submitRedeem}>
                <div className="ws-redeem-card-head">
                  <span className="ws-redeem-icon" aria-hidden="true"><Gift size={16} /></span>
                  <div>
                    <strong>兑换码 / 卡密充值</strong>
                    <p>输入内测赠分码、活动体验卡或企业采购兑换码，核销后积分与会员权益即时到账。</p>
                  </div>
                </div>
                <div className="ws-redeem-input-row">
                  <input
                    ref={redeemInputRef}
                    type="text"
                    placeholder="输入兑换码，例如：LC-VIP-2026-XXXX"
                    value={redeemCode}
                    onChange={(e) => {
                      setRedeemCode(e.target.value);
                      setRedeemError("");
                    }}
                    maxLength={64}
                    disabled={redeeming}
                    autoComplete="off"
                  />
                  <button type="submit" className="ws-primary" disabled={!redeemCode.trim() || redeeming}>
                    {redeeming ? <LoaderCircle size={14} className="ws-spin" /> : <Gift size={14} />}
                    {redeeming ? "核销中…" : "立即兑换"}
                  </button>
                </div>
                {redeemError && (
                  <p className="ws-billing-alert is-error" role="alert">
                    <CircleAlert size={14} aria-hidden="true" /> {redeemError}
                  </p>
                )}
                {redeemSuccess && (
                  <p className="ws-billing-alert is-success" role="status">
                    <Check size={14} aria-hidden="true" />
                    兑换成功！已发放
                    {redeemSuccess.grantedCredits > 0 ? ` ${redeemSuccess.grantedCredits.toLocaleString("zh-CN")} 积分` : ""}
                    {redeemSuccess.membershipTier && redeemSuccess.durationDays > 0
                      ? ` + ${redeemSuccess.membershipTier.toUpperCase()} 会员 ${redeemSuccess.durationDays} 天`
                      : ""}
                    ，当前余额 {redeemSuccess.wallet.balanceCredits.toLocaleString("zh-CN")} 积分。
                  </p>
                )}
              </form>
            )}

            {/* Contextual Explanation Footer */}
            <div className="ws-billing-explainer">
              <span className="ws-explainer-icon" aria-hidden="true"><Info size={16} /></span>
              <div>
                {tab === "deploy" ? (
                  <>
                    <strong>什么是部署位？</strong>
                    <p>
                      你开发的 AI 全栈应用需要长期自用或对外分享时，可绑定独立公网部署位运行。1 个部署位对应 1 套独立托管容器与持久化存储，由棱创AI 自动部署维护；应用修改代码后重新发布即可在原部署位无感更新。
                    </p>
                  </>
                ) : tab === "storage" ? (
                  <>
                    <strong>什么是存储空间？</strong>
                    <p>
                      工作区源码空间用于存放项目源代码、图片附件与历史版本快照；应用数据空间用于存放已发布全栈应用的 SQLite 数据库与用户上传文件。扩容包永久有效，可与会员自带额度叠加。
                    </p>
                  </>
                ) : (
                  <>
                    <strong>什么是平台积分？</strong>
                    <p>
                      积分是棱创AI 统一结算的算力额度（1 元 = {creditsPerYuan} 积分），可用于全栈 Web 应用创作、多轮自由对话及 AI 生图。按各模型实际 Token 消耗精准计费，充值积分永久有效、不过期。
                    </p>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right Sticky Checkout Sidebar */}
          <aside className="ws-billing-summary" aria-label="结算明细">
            <div className="ws-summary-card">
              <div className="ws-summary-wallet">
                <div className="ws-summary-wallet-top">
                  <span className="ws-summary-label">
                    <Coins size={13} aria-hidden="true" /> 当前余额
                  </span>
                  {user ? (
                    <MembershipBadge tier={effectiveTier} />
                  ) : (
                    <AccountLink mode="login" next="/workspace?view=billing" className="ws-summary-login">
                      登录查看
                    </AccountLink>
                  )}
                </div>
                {user ? (
                  <>
                    <strong className="ws-summary-balance">{balanceCredits.toLocaleString("zh-CN")} 积分</strong>
                    <small className="ws-summary-sub">
                      约 ¥{(balanceCredits / creditsPerYuan).toFixed(2)} 算力额度
                      {wallet?.membershipExpiresAt && effectiveTier !== "free"
                        ? ` · 会员至 ${new Date(wallet.membershipExpiresAt).toLocaleDateString("zh-CN")}`
                        : ""}
                    </small>
                  </>
                ) : (
                  <small className="ws-summary-sub">登录后充值与开通权益将自动绑定至你的账号</small>
                )}
              </div>

              <div className="ws-summary-divider" />

              <div className="ws-summary-details">
                <h3>结算明细</h3>
                <dl className="ws-summary-dl">
                  <div>
                    <dt>选择套餐</dt>
                    <dd>{checkoutInfo.title}</dd>
                  </div>
                  <div>
                    <dt>使用范围</dt>
                    <dd>{checkoutInfo.scope}</dd>
                  </div>
                  {checkoutInfo.rows.map((row) => (
                    <div key={row.label}>
                      <dt>{row.label}</dt>
                      <dd className={row.highlight ? "is-highlight" : undefined}>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="ws-summary-divider" />

              <div className="ws-summary-arrival">
                <span>实际到账</span>
                <strong>{checkoutInfo.arrivalText}</strong>
              </div>

              <div className="ws-summary-pay">
                <span className="ws-summary-pay-title">支付方式</span>
                <div className="ws-pay-channels" role="radiogroup" aria-label="选择支付方式">
                  {channels.map((ch) => {
                    const isWechat = ch.channel === "wechat";
                    const checked = payChannel === ch.channel;
                    return (
                      <button
                        key={ch.channel}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        className={"ws-pay-option" + (checked ? " is-selected" : "")}
                        onClick={() => {
                          setPayChannel(ch.channel as "wechat" | "alipay");
                          setErrorMsg("");
                        }}
                      >
                        <span className={"ws-pay-brand " + (isWechat ? "is-wechat" : "is-alipay")} aria-hidden="true">
                          {isWechat ? "微" : "支"}
                        </span>
                        <span className="ws-pay-name">
                          {ch.name}
                          {!ch.configured && <small>（待配商户）</small>}
                        </span>
                        {checked && (
                          <span className="ws-shop-check" aria-hidden="true">
                            <Check size={12} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ws-summary-total">
                <span>实付金额</span>
                <strong>¥{formatFen(checkoutInfo.priceFen, true)}</strong>
              </div>

              {errorMsg && (
                <p className="ws-billing-alert is-error" role="alert">
                  <CircleAlert size={14} aria-hidden="true" /> {errorMsg}
                </p>
              )}

              {checkoutInfo.comingSoon ? (
                <div className="ws-coming-box">
                  <button type="button" className="ws-checkout-btn is-disabled" disabled>
                    <Clock size={15} aria-hidden="true" />
                    {checkoutInfo.ctaLabel}
                  </button>
                  <p>
                    独立部署位与存储扩容正在联调上线，当前可先{" "}
                    <button type="button" className="ws-inline-btn" onClick={() => switchTab("plans")}>
                      开通个人版 / 专业版会员
                    </button>{" "}
                    获得更多公开作品与并发沙箱配额。
                  </p>
                </div>
              ) : !user ? (
                <AccountLink mode="login" next="/workspace?view=billing" className="ws-checkout-btn">
                  <CreditCard size={15} aria-hidden="true" />
                  登录后立即充值
                </AccountLink>
              ) : (
                <>
                  <button
                    type="button"
                    className="ws-checkout-btn"
                    disabled={busy || !checkoutInfo.canCheckout || (selectedChannelInfo && !selectedChannelInfo.configured)}
                    onClick={submitCheckout}
                  >
                    {busy ? <LoaderCircle size={15} className="ws-spin" aria-hidden="true" /> : <CreditCard size={15} aria-hidden="true" />}
                    {busy ? "创建订单中…" : checkoutInfo.ctaLabel}
                  </button>
                  {selectedChannelInfo && !selectedChannelInfo.configured && (
                    <p className="ws-summary-note">
                      当前环境暂未配置{selectedChannelInfo.name}商户参数，请切换已就绪通道或使用{" "}
                      <button type="button" className="ws-inline-btn" onClick={focusRedeem}>兑换码激活</button>。
                    </p>
                  )}
                </>
              )}

              <p className="ws-summary-safe">
                <ShieldCheck size={13} aria-hidden="true" />
                交易安全由棱创AI保障 · 支付成功自动到账
              </p>
            </div>
          </aside>
        </div>
      </div>

      {/* Payment QR / Cashier Modal */}
      {activeOrder && (
        <div
          className="ws-billing-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="订单扫码支付"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveOrder(null);
          }}
        >
          <div className="ws-billing-modal">
            <header className="ws-billing-modal-head">
              <h2>{orderPaid ? "支付成功" : "扫码完成支付"}</h2>
              <button type="button" aria-label="关闭弹窗" onClick={() => setActiveOrder(null)}>
                <X size={18} />
              </button>
            </header>
            {orderPaid ? (
              <div className="ws-billing-paid">
                <span className="ws-paid-icon"><Check size={24} /></span>
                <strong>支付成功，权益已自动到账！</strong>
                <p>订单号：{activeOrder.orderNo} · {activeOrder.planName}</p>
                <button type="button" className="ws-primary" onClick={() => setActiveOrder(null)}>
                  返回商城
                </button>
              </div>
            ) : (
              <div className="ws-billing-qr-body">
                <div className="ws-qr-frame">
                  {activeOrder.qrImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeOrder.qrImageUrl}
                      alt={`${activeOrder.channel === "wechat" ? "微信" : "支付宝"}付款二维码`}
                      width={210}
                      height={210}
                    />
                  ) : (
                    <QrCode size={48} aria-hidden="true" />
                  )}
                </div>
                <strong>{activeOrder.planName} · ¥{formatFen(activeOrder.amountFen, true)}</strong>
                <p>
                  请使用{activeOrder.channel === "wechat" ? "微信" : "支付宝"}扫码付款 · 订单号：<code>{activeOrder.orderNo}</code>
                </p>
                {activeOrder.payUrl && (
                  <a
                    href={activeOrder.payUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ws-primary"
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    打开收银台页面支付
                  </a>
                )}
                <small>付款成功后系统将每 3 秒自动核验并刷新积分余额…</small>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recharge & Ledger History Modal */}
      {historyOpen && (
        <div
          className="ws-billing-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="充值记录与积分流水"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHistoryOpen(false);
          }}
        >
          <div className="ws-billing-modal is-wide">
            <header className="ws-billing-modal-head">
              <h2>充值记录与积分流水</h2>
              <button type="button" aria-label="关闭弹窗" onClick={() => setHistoryOpen(false)}>
                <X size={18} />
              </button>
            </header>
            <div className="ws-history-tabs">
              <button
                type="button"
                className={historyTab === "orders" ? "is-active" : undefined}
                onClick={() => setHistoryTab("orders")}
              >
                支付订单 ({orders.length})
              </button>
              <button
                type="button"
                className={historyTab === "ledger" ? "is-active" : undefined}
                onClick={() => setHistoryTab("ledger")}
              >
                积分流水 ({ledger.length})
              </button>
            </div>
            <div className="ws-history-body">
              {!user ? (
                <div className="ws-history-empty">
                  <p>请登录后查看历史充值订单与积分流水。</p>
                  <AccountLink mode="login" next="/workspace?view=billing" className="ws-primary">
                    立即登录
                  </AccountLink>
                </div>
              ) : loadingHistory ? (
                <div className="ws-history-empty">
                  <LoaderCircle size={18} className="ws-spin" /> 正在加载记录…
                </div>
              ) : historyTab === "orders" ? (
                orders.length === 0 ? (
                  <div className="ws-history-empty">暂无充值订单记录。</div>
                ) : (
                  <div className="ws-history-list">
                    {orders.map((order) => (
                      <div key={order.orderNo} className="ws-history-row">
                        <div>
                          <strong>{order.planName}</strong>
                          <small>
                            {order.orderNo} · {CHANNEL_LABELS[order.channel] ?? order.channel} · {formatDateTime(order.createdAt)}
                          </small>
                        </div>
                        <div className="ws-history-right">
                          <b>¥{formatFen(order.amountFen, true)}</b>
                          <span className={"ws-order-status is-" + order.status}>
                            {ORDER_STATUS_LABELS[order.status] ?? order.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : ledger.length === 0 ? (
                <div className="ws-history-empty">暂无积分流水记录。</div>
              ) : (
                <div className="ws-history-list">
                  {ledger.map((item) => (
                    <div key={item.id} className="ws-history-row">
                      <div>
                        <strong>{LEDGER_LABELS[item.kind] ?? item.kind}</strong>
                        <small>{item.remark || "积分变动"} · {formatDateTime(item.createdAt)}</small>
                      </div>
                      <div className="ws-history-right">
                        <b className={item.deltaCredits >= 0 ? "is-plus" : "is-minus"}>
                          {item.deltaCredits >= 0 ? `+${item.deltaCredits.toLocaleString("zh-CN")}` : item.deltaCredits.toLocaleString("zh-CN")}
                        </b>
                        <small>余额 {item.balanceAfter.toLocaleString("zh-CN")}</small>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
