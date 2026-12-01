import { randomBytes } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { getCommercialConfig, normalizeTier, tierLabel, type MembershipTier } from "@/lib/platform/commercial-config";
import { ApiError } from "@/lib/platform/http";
import { applyBenefitGrantTx, isCommercialSchemaMissing, type WalletRecord } from "@/lib/platform/wallet";
import type {
  CreatePaymentInput,
  CreatePaymentOutput,
  PaymentProvider,
  QueryOrderResult,
  RefundResult,
  VerifiedNotifyResult,
} from "../types";

export interface RedemptionResult {
  orderNo: string;
  code: string;
  grantedCredits: number;
  membershipTier: MembershipTier | null;
  durationDays: number;
  wallet: WalletRecord;
}

export function generateOrderNo(prefix = "LC"): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `${prefix}${stamp}${randomBytes(4).toString("hex").toUpperCase()}`;
}

/**
 * Atomically redeems a one-time redemption code for an authenticated account.
 * Uses FOR UPDATE row locking so concurrent requests with the same code can only succeed once.
 */
export async function redeemCodeForAccount(
  db: PlatformDatabase,
  accountId: string,
  rawCode: string,
): Promise<RedemptionResult> {
  const code = rawCode.trim().toUpperCase();
  if (!code || code.length < 4 || code.length > 64 || !/^[A-Z0-9_-]+$/.test(code)) {
    throw new ApiError(400, "兑换码格式有误，请检查后重新输入。");
  }

  const config = await getCommercialConfig(db);

  try {
    return await db.transaction(async (tx) => {
      const row = await tx
        .prepare(
          `SELECT code, plan_id AS planId, grant_credits AS grantCredits,
                  membership_tier AS membershipTier, duration_days AS durationDays,
                  status, used_by_account_id AS usedByAccountId, expires_at AS expiresAt,
                  batch_note AS batchNote
             FROM redemption_codes
            WHERE code = ?
            FOR UPDATE`,
        )
        .bind(code)
        .first<{
          code: string;
          planId: string | null;
          grantCredits: number | string;
          membershipTier: string | null;
          durationDays: number;
          status: string;
          usedByAccountId: string | null;
          expiresAt: string | null;
          batchNote: string | null;
        }>();

      if (!row) {
        throw new ApiError(404, "兑换码不存在，请核对后重试。");
      }
      if (row.status === "used" || row.usedByAccountId) {
        throw new ApiError(409, "该兑换码已被使用。");
      }
      if (row.status !== "active") {
        throw new ApiError(400, "该兑换码已停用。");
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (row.expiresAt && Number.isFinite(Date.parse(row.expiresAt)) && Date.parse(row.expiresAt) <= nowMs) {
        throw new ApiError(400, "该兑换码已过期。");
      }

      // Resolve plan defaults if planId is linked
      const linkedPlan = row.planId ? config.plans.find((item) => item.id === row.planId) : null;
      const grantedCredits = Number(row.grantCredits) || linkedPlan?.grantCredits || 0;
      const tier: MembershipTier | null = row.membershipTier
        ? normalizeTier(row.membershipTier)
        : linkedPlan?.tier && linkedPlan.tier !== "free"
          ? linkedPlan.tier
          : null;
      const durationDays = Number(row.durationDays) || linkedPlan?.durationDays || 0;

      if (grantedCredits <= 0 && (!tier || durationDays <= 0)) {
        throw new ApiError(400, "该兑换码未配置有效权益，请联系管理员。");
      }

      const mark = await tx
        .prepare(
          `UPDATE redemption_codes
              SET status = 'used', used_by_account_id = ?, used_at = ?
            WHERE code = ? AND status = 'active'`,
        )
        .bind(accountId, nowIso, code)
        .run();

      if (mark.meta.changes === 0) {
        throw new ApiError(409, "该兑换码已被使用。");
      }

      const orderNo = generateOrderNo("LCR");
      const snapshot = {
        id: row.planId ?? "redemption_code",
        name: linkedPlan?.name ?? (tier ? `${tierLabel(tier)}兑换码` : "积分兑换码"),
        kind: tier ? "subscription" : "credit_pack",
        tier,
        grantCredits: grantedCredits,
        durationDays,
        code,
        batchNote: row.batchNote,
      };

      await tx
        .prepare(
          `INSERT INTO payment_orders
            (order_no, trade_no, account_id, plan_id, plan_snapshot_json, amount_fen, paid_fen,
             channel, status, paid_at, expires_at, raw_notify_json, created_at)
           VALUES (?, ?, ?, ?, ?, 0, 0, 'redemption', 'paid', ?, NULL, ?, ?)`,
        )
        .bind(
          orderNo,
          `REDEEM:${code}`,
          accountId,
          snapshot.id,
          JSON.stringify(snapshot),
          nowIso,
          JSON.stringify({ code, batchNote: row.batchNote }),
          nowIso,
        )
        .run();

      const parts: string[] = [];
      if (tier && durationDays > 0) parts.push(`${tierLabel(tier)} ${durationDays} 天`);
      if (grantedCredits > 0) parts.push(`${grantedCredits.toLocaleString("zh-CN")} 积分`);

      const granted = await applyBenefitGrantTx(tx, {
        accountId,
        kind: "redeem",
        grantCredits: grantedCredits,
        paidFen: 0,
        membershipTier: tier,
        durationDays,
        refType: "redemption_code",
        refId: code,
        remark: `兑换码核销（${parts.join(" + ")}）`,
        detail: { orderNo, code, batchNote: row.batchNote },
        registerBonusFallback: config.settings.registerBonusCredits,
      });

      return {
        orderNo,
        code,
        grantedCredits,
        membershipTier: tier,
        durationDays,
        wallet: granted.wallet,
      };
    });
  } catch (error) {
    if (isCommercialSchemaMissing(error)) {
      throw new ApiError(503, "商业化数据表尚未初始化，请先执行数据库迁移 0010。");
    }
    throw error;
  }
}

export class RedemptionCodeProvider implements PaymentProvider {
  readonly channel = "redemption" as const;
  readonly displayName = "兑换码激活";
  readonly description = "输入内测 / 企业采购卡密，即时到账积分与会员";

  isConfigured(): boolean {
    return true;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
    return {
      orderNo: input.orderNo,
      channel: this.channel,
      mode: "instant",
      expiresAt: input.expiresAt,
    };
  }

  async verifyNotify(): Promise<VerifiedNotifyResult> {
    throw new ApiError(400, "兑换码渠道不需要异步支付回调。");
  }

  async queryOrder(orderNo: string): Promise<QueryOrderResult> {
    return { orderNo, tradeNo: null, status: "pending", paidFen: 0 };
  }

  async refund(): Promise<RefundResult> {
    return { success: false, message: "兑换码订单请通过后台人工调账回收积分。" };
  }
}
