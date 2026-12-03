import type { PlatformDatabase } from "@/db";
import { BASE_PATH } from "@/lib/base-path";
import { getCommercialConfig, normalizeTier, tierLabel, type DynamicPricingPlan, type MembershipTier } from "@/lib/platform/commercial-config";
import { ApiError } from "@/lib/platform/http";
import { getPlazaAppByProjectId, settleAppPurchaseTx } from "@/lib/platform/plaza";
import { applyBenefitGrantTx, isCommercialSchemaMissing, type WalletRecord } from "@/lib/platform/wallet";
import { AlipayProvider } from "./providers/alipay";
import { generateOrderNo, RedemptionCodeProvider } from "./providers/redemption";
import { WechatPayProvider, WechatPayV2Provider } from "./providers/wechat";
import { isZpayConfigured, ZpayProvider } from "./providers/zpay";
import type { PaymentChannel, PaymentOrderStatus, PaymentProvider } from "./types";

const REDEMPTION_PROVIDER = new RedemptionCodeProvider();
const WECHAT_OFFICIAL_V3 = new WechatPayProvider();
const WECHAT_OFFICIAL_V2 = new WechatPayV2Provider();
const ALIPAY_OFFICIAL = new AlipayProvider();
const ZPAY_WECHAT = new ZpayProvider("wechat");
const ZPAY_ALIPAY = new ZpayProvider("alipay");

export function getPaymentProvider(channel: string): PaymentProvider | null {
  if (channel === "redemption") return REDEMPTION_PROVIDER;
  if (channel === "wechat") {
    if (WECHAT_OFFICIAL_V3.isConfigured()) return WECHAT_OFFICIAL_V3;
    if (WECHAT_OFFICIAL_V2.isConfigured()) return WECHAT_OFFICIAL_V2;
    return isZpayConfigured("wechat") ? ZPAY_WECHAT : WECHAT_OFFICIAL_V2;
  }
  if (channel === "alipay") {
    return isZpayConfigured("alipay") ? ZPAY_ALIPAY : ALIPAY_OFFICIAL;
  }
  return null;
}

export function listPaymentChannels() {
  const activeProviders: PaymentProvider[] = [
    REDEMPTION_PROVIDER,
    getPaymentProvider("wechat")!,
    getPaymentProvider("alipay")!,
  ];
  return activeProviders.map((provider) => ({
    channel: provider.channel,
    name: provider.displayName,
    description: provider.description,
    configured: provider.isConfigured(),
  }));
}

export interface CheckoutOrderSummary {
  orderNo: string;
  tradeNo: string | null;
  planId: string;
  planName: string;
  amountFen: number;
  paidFen: number;
  channel: PaymentChannel;
  status: PaymentOrderStatus;
  paidAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

/**
 * Creates a pending payment order with an immutable plan snapshot and invokes the selected provider.
 */
export async function createCheckoutOrder(
  db: PlatformDatabase,
  params: {
    accountId: string;
    planId: string;
    channel: PaymentChannel;
    origin: string;
    clientIp?: string;
  },
): Promise<{
  orderNo: string;
  channel: PaymentChannel;
  status: PaymentOrderStatus;
  amountFen: number;
  planName: string;
  mode: "instant" | "qrcode" | "redirect";
  qrImageUrl?: string;
  codeUrl?: string;
  payUrl?: string;
  expiresAt: string;
}> {
  const provider = getPaymentProvider(params.channel);
  if (!provider || params.channel === "redemption") {
    throw new ApiError(400, "请选择有效的在线支付方式（微信支付或支付宝）。");
  }
  if (!provider.isConfigured()) {
    throw new ApiError(503, `${provider.displayName}商户参数尚未配置，请先使用兑换码激活或联系管理员开通。`, {
      code: "PAYMENT_CHANNEL_UNCONFIGURED",
      channel: params.channel,
    });
  }

  const config = await getCommercialConfig(db);
  const plan = config.plans.find((item) => item.id === params.planId && item.enabled);
  if (!plan) {
    throw new ApiError(404, "所选方案不存在或已下架。");
  }
  if (plan.priceFen <= 0) {
    throw new ApiError(400, "免费方案无需发起支付订单。");
  }

  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + 30 * 60_000).toISOString();
  const orderNo = generateOrderNo("LC");
  const cleanOrigin = params.origin.replace(/\/+$/, "");
  const siteBase = BASE_PATH && !cleanOrigin.endsWith(BASE_PATH) ? `${cleanOrigin}${BASE_PATH}` : cleanOrigin;
  const notifyUrl = `${siteBase}/api/billing/notify/${params.channel}`;

  // Create provider payment first so unconfigured/upstream errors never pollute pending orders
  const payment = await provider.createPayment({
    orderNo,
    accountId: params.accountId,
    plan,
    amountFen: plan.priceFen,
    notifyUrl,
    returnUrl: `${siteBase}/workspace?view=billing`,
    clientIp: params.clientIp,
    expiresAt,
  });

  try {
    await db
      .prepare(
        `INSERT INTO payment_orders
          (order_no, trade_no, account_id, plan_id, plan_snapshot_json, amount_fen, paid_fen,
           channel, status, paid_at, expires_at, raw_notify_json, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, 0, ?, 'pending', NULL, ?, NULL, ?)`,
      )
      .bind(
        orderNo,
        params.accountId,
        plan.id,
        JSON.stringify(plan),
        plan.priceFen,
        params.channel,
        expiresAt,
        createdAt,
      )
      .run();
  } catch (error) {
    if (isCommercialSchemaMissing(error)) {
      throw new ApiError(503, "商业化数据表尚未初始化，请先执行数据库迁移 0010。");
    }
    throw error;
  }

  return {
    orderNo,
    channel: params.channel,
    status: "pending",
    amountFen: plan.priceFen,
    planName: plan.name,
    mode: payment.mode,
    qrImageUrl: payment.qrImageUrl,
    codeUrl: payment.codeUrl,
    payUrl: payment.payUrl,
    expiresAt,
  };
}

/**
 * Creates a pending payment order for purchasing a paid App Plaza application.
 * Paid funds go to the platform's merchant account; on settlement the same amount
 * is credited to the creator's cash account (`creator_cash_accounts`).
 */
export async function createAppPurchaseOrder(
  db: PlatformDatabase,
  params: {
    buyerAccountId: string;
    projectId: string;
    channel: PaymentChannel;
    origin: string;
    clientIp?: string;
  },
): Promise<{
  orderNo: string;
  channel: PaymentChannel;
  status: PaymentOrderStatus;
  amountFen: number;
  planName: string;
  mode: "instant" | "qrcode" | "redirect";
  qrImageUrl?: string;
  codeUrl?: string;
  payUrl?: string;
  expiresAt: string;
}> {
  const provider = getPaymentProvider(params.channel);
  if (!provider || params.channel === "redemption") {
    throw new ApiError(400, "请选择有效的在线支付方式（微信支付或支付宝）。");
  }
  if (!provider.isConfigured()) {
    throw new ApiError(503, `${provider.displayName}商户参数尚未配置，请切换支付方式或联系管理员。`, {
      code: "PAYMENT_CHANNEL_UNCONFIGURED",
      channel: params.channel,
    });
  }

  const app = await getPlazaAppByProjectId(db, params.projectId, params.buyerAccountId);
  if (!app || app.status !== "listed") {
    throw new ApiError(404, "该应用不存在或已从应用广场下架。");
  }
  if (app.priceFen <= 0) {
    throw new ApiError(400, "该应用为免费应用，无需支付，可直接打开体验。");
  }
  if (app.isCreator) {
    throw new ApiError(400, "这是你本人发布的应用，无需购买，可直接打开使用。");
  }
  if (app.purchased) {
    throw new ApiError(409, "你已购买解锁过该应用，无需重复支付。");
  }

  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + 30 * 60_000).toISOString();
  const orderNo = generateOrderNo("AP");
  const cleanOrigin = params.origin.replace(/\/+$/, "");
  const siteBase = BASE_PATH && !cleanOrigin.endsWith(BASE_PATH) ? `${cleanOrigin}${BASE_PATH}` : cleanOrigin;
  const notifyUrl = `${siteBase}/api/billing/notify/${params.channel}`;
  const planName = `应用解锁：${app.title}`;

  const syntheticPlan: DynamicPricingPlan = {
    id: `plaza_app:${app.projectId}`,
    kind: "credit_pack",
    tier: null,
    name: planName,
    description: "应用广场付费应用解锁",
    badge: null,
    priceFen: app.priceFen,
    originalPriceFen: null,
    durationDays: 0,
    grantCredits: 0,
    discountMultiplier: "1.0",
    maxProjects: 0,
    maxSandboxes: 0,
    features: [],
    isFeatured: false,
    enabled: true,
    sortOrder: 0,
  };

  const payment = await provider.createPayment({
    orderNo,
    accountId: params.buyerAccountId,
    plan: syntheticPlan,
    amountFen: app.priceFen,
    notifyUrl,
    returnUrl: `${siteBase}/workspace?view=plaza&purchased=${encodeURIComponent(app.projectId)}`,
    clientIp: params.clientIp,
    expiresAt,
  });

  const snapshot = {
    kind: "app_purchase",
    name: planName,
    projectId: app.projectId,
    appTitle: app.title,
    creatorAccountId: app.accountId,
    priceFen: app.priceFen,
  };

  await db
    .prepare(
      `INSERT INTO payment_orders
        (order_no, trade_no, account_id, plan_id, plan_snapshot_json, amount_fen, paid_fen,
         channel, status, paid_at, expires_at, raw_notify_json, created_at)
       VALUES (?, NULL, ?, ?, ?, ?, 0, ?, 'pending', NULL, ?, NULL, ?)`,
    )
    .bind(
      orderNo,
      params.buyerAccountId,
      syntheticPlan.id,
      JSON.stringify(snapshot),
      app.priceFen,
      params.channel,
      expiresAt,
      createdAt,
    )
    .run();

  return {
    orderNo,
    channel: params.channel,
    status: "pending",
    amountFen: app.priceFen,
    planName,
    mode: payment.mode,
    qrImageUrl: payment.qrImageUrl,
    codeUrl: payment.codeUrl,
    payUrl: payment.payUrl,
    expiresAt,
  };
}

/**
 * Idempotently settles a paid order inside a single MySQL transaction with row-level FOR UPDATE lock.
 * Safe against duplicate webhook notifications or concurrent poll + webhook settlement.
 */
export async function settlePaidOrder(
  db: PlatformDatabase,
  params: {
    orderNo: string;
    tradeNo: string;
    paidFen: number;
    rawNotifyJson: string;
    channel?: PaymentChannel;
  },
): Promise<{ alreadyPaid: boolean; orderNo: string; wallet?: WalletRecord }> {
  const config = await getCommercialConfig(db);

  return db.transaction(async (tx) => {
    const order = await tx
      .prepare(
        `SELECT order_no AS orderNo, trade_no AS tradeNo, account_id AS accountId,
                plan_id AS planId, plan_snapshot_json AS planSnapshotJson,
                amount_fen AS amountFen, channel, status
           FROM payment_orders
          WHERE order_no = ?
          FOR UPDATE`,
      )
      .bind(params.orderNo)
      .first<{
        orderNo: string;
        tradeNo: string | null;
        accountId: string;
        planId: string;
        planSnapshotJson: string;
        amountFen: number;
        channel: PaymentChannel;
        status: PaymentOrderStatus;
      }>();

    if (!order) {
      throw new ApiError(404, `未找到支付订单 ${params.orderNo}。`);
    }
    if (order.status === "paid") {
      return { alreadyPaid: true, orderNo: order.orderNo };
    }
    if (order.status !== "pending") {
      throw new ApiError(409, `订单 ${order.orderNo} 当前状态为 ${order.status}，无法完成入账。`);
    }
    if (params.channel && order.channel !== params.channel) {
      throw new ApiError(400, "支付渠道与下单渠道不一致。");
    }
    if (Number(order.amountFen) !== Math.trunc(params.paidFen)) {
      throw new ApiError(400, `实付金额（${params.paidFen} 分）与订单应付金额（${order.amountFen} 分）不一致。`);
    }

    const nowIso = new Date().toISOString();
    await tx
      .prepare(
        `UPDATE payment_orders
            SET status = 'paid', trade_no = ?, paid_fen = ?, paid_at = ?, raw_notify_json = ?
          WHERE order_no = ? AND status = 'pending'`,
      )
      .bind(params.tradeNo || null, Math.trunc(params.paidFen), nowIso, params.rawNotifyJson, order.orderNo)
      .run();

    let snapshot: Omit<Partial<DynamicPricingPlan>, "kind"> & {
      kind?: string;
      projectId?: string;
      appTitle?: string;
      creatorAccountId?: string;
    } = {};
    try {
      snapshot = JSON.parse(order.planSnapshotJson) as typeof snapshot;
    } catch {
      // ignore malformed snapshot
    }

    if (snapshot.kind === "app_purchase" && snapshot.projectId && snapshot.creatorAccountId) {
      await settleAppPurchaseTx(tx, {
        orderNo: order.orderNo,
        buyerAccountId: order.accountId,
        projectId: snapshot.projectId,
        creatorAccountId: snapshot.creatorAccountId,
        appTitle: snapshot.appTitle || snapshot.name || snapshot.projectId,
        paidFen: Math.trunc(params.paidFen),
        nowIso,
      });
      return { alreadyPaid: false, orderNo: order.orderNo };
    }

    const kind = snapshot.kind === "subscription" ? "subscription_grant" : "recharge";
    const membershipTier: MembershipTier | null =
      snapshot.kind === "subscription" && snapshot.tier && snapshot.tier !== "free"
        ? normalizeTier(snapshot.tier)
        : null;
    const durationDays = Number(snapshot.durationDays ?? 0);
    const grantCredits = Number(snapshot.grantCredits ?? 0);
    const planName = snapshot.name || order.planId;

    const remarkParts: string[] = [planName];
    if (membershipTier && durationDays > 0) remarkParts.push(`${tierLabel(membershipTier)} ${durationDays} 天`);
    if (grantCredits > 0) remarkParts.push(`+${grantCredits.toLocaleString("zh-CN")} 积分`);

    const granted = await applyBenefitGrantTx(tx, {
      accountId: order.accountId,
      kind,
      grantCredits,
      paidFen: Math.trunc(params.paidFen),
      membershipTier,
      durationDays,
      refType: "order",
      refId: order.orderNo,
      remark: `支付入账：${remarkParts.join(" · ")}`,
      detail: {
        orderNo: order.orderNo,
        tradeNo: params.tradeNo,
        channel: order.channel,
        amountFen: order.amountFen,
        planId: order.planId,
        planName,
      },
      registerBonusFallback: config.settings.registerBonusCredits,
    });

    return { alreadyPaid: false, orderNo: order.orderNo, wallet: granted.wallet };
  });
}

export async function getOrderForAccount(
  db: PlatformDatabase,
  accountId: string,
  orderNo: string,
  syncUpstream = false,
): Promise<CheckoutOrderSummary | null> {
  try {
    const row = await db
      .prepare(
        `SELECT order_no AS orderNo, trade_no AS tradeNo, plan_id AS planId,
                plan_snapshot_json AS planSnapshotJson, amount_fen AS amountFen,
                paid_fen AS paidFen, channel, status, paid_at AS paidAt,
                expires_at AS expiresAt, created_at AS createdAt
           FROM payment_orders
          WHERE order_no = ? AND account_id = ?`,
      )
      .bind(orderNo, accountId)
      .first<{
        orderNo: string;
        tradeNo: string | null;
        planId: string;
        planSnapshotJson: string;
        amountFen: number;
        paidFen: number;
        channel: PaymentChannel;
        status: PaymentOrderStatus;
        paidAt: string | null;
        expiresAt: string | null;
        createdAt: string;
      }>();

    if (!row) return null;

    if (syncUpstream && row.status === "pending") {
      const provider = getPaymentProvider(row.channel);
      if (provider?.isConfigured()) {
        const queried = await provider.queryOrder(row.orderNo).catch(() => null);
        if (queried && queried.status === "paid" && queried.paidFen === Number(row.amountFen)) {
          await settlePaidOrder(db, {
            orderNo: row.orderNo,
            tradeNo: queried.tradeNo || `POLL:${row.orderNo}`,
            paidFen: queried.paidFen,
            rawNotifyJson: queried.rawPayload || JSON.stringify(queried),
            channel: row.channel,
          }).catch(() => {});
          return getOrderForAccount(db, accountId, orderNo, false);
        }
      }
    }

    let planName = row.planId;
    try {
      const parsed = JSON.parse(row.planSnapshotJson) as { name?: string };
      if (parsed.name) planName = parsed.name;
    } catch {
      // ignore
    }

    return {
      orderNo: row.orderNo,
      tradeNo: row.tradeNo,
      planId: row.planId,
      planName,
      amountFen: Number(row.amountFen) || 0,
      paidFen: Number(row.paidFen) || 0,
      channel: row.channel,
      status: row.status,
      paidAt: row.paidAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    };
  } catch (error) {
    if (isCommercialSchemaMissing(error)) return null;
    throw error;
  }
}

export async function listOrdersForAccount(db: PlatformDatabase, accountId: string, limit = 20): Promise<CheckoutOrderSummary[]> {
  try {
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const rows = await db
      .prepare(
        `SELECT order_no AS orderNo, trade_no AS tradeNo, plan_id AS planId,
                plan_snapshot_json AS planSnapshotJson, amount_fen AS amountFen,
                paid_fen AS paidFen, channel, status, paid_at AS paidAt,
                expires_at AS expiresAt, created_at AS createdAt
           FROM payment_orders
          WHERE account_id = ?
          ORDER BY created_at DESC
          LIMIT ${safeLimit}`,
      )
      .bind(accountId)
      .all<{
        orderNo: string;
        tradeNo: string | null;
        planId: string;
        planSnapshotJson: string;
        amountFen: number;
        paidFen: number;
        channel: PaymentChannel;
        status: PaymentOrderStatus;
        paidAt: string | null;
        expiresAt: string | null;
        createdAt: string;
      }>();

    return rows.results.map((row) => {
      let planName = row.planId;
      try {
        const parsed = JSON.parse(row.planSnapshotJson) as { name?: string };
        if (parsed.name) planName = parsed.name;
      } catch {
        // ignore
      }
      return {
        orderNo: row.orderNo,
        tradeNo: row.tradeNo,
        planId: row.planId,
        planName,
        amountFen: Number(row.amountFen) || 0,
        paidFen: Number(row.paidFen) || 0,
        channel: row.channel,
        status: row.status,
        paidAt: row.paidAt,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
      };
    });
  } catch (error) {
    if (isCommercialSchemaMissing(error)) return [];
    throw error;
  }
}
