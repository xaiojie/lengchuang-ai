import type { PlatformDatabase } from "@/db";
import {
  getCommercialConfig,
  normalizeTier,
  tierLabel,
  tierSatisfies,
  type MembershipTier,
} from "./commercial-config";
import { ApiError } from "./http";

export type LedgerKind =
  | "register_bonus"
  | "recharge"
  | "subscription_grant"
  | "usage_deduct"
  | "admin_adjust"
  | "refund"
  | "redeem";

export interface WalletRecord {
  accountId: string;
  balanceCredits: number;
  frozenCredits: number;
  totalRechargedFen: number;
  totalSpentCredits: number;
  membershipTier: MembershipTier;
  effectiveTier: MembershipTier;
  membershipExpiresAt: string | null;
  status: "active" | "suspended";
  suspendReason: string | null;
  updatedAt: string;
}

export interface CreditLedgerItem {
  id: string;
  accountId: string;
  kind: LedgerKind;
  deltaCredits: number;
  balanceAfter: number;
  refType: string | null;
  refId: string | null;
  detailJson: string | null;
  remark: string | null;
  createdAt: string;
}

interface RawWalletRow {
  accountId: string;
  balanceCredits: number | string;
  frozenCredits: number | string;
  totalRechargedFen: number | string;
  totalSpentCredits: number | string;
  membershipTier: string;
  membershipExpiresAt: string | null;
  status: string;
  suspendReason: string | null;
  updatedAt: string;
}

const DAY_MS = 86_400_000;

export function isCommercialSchemaMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "ER_NO_SUCH_TABLE" ||
    code === "ER_BAD_FIELD_ERROR" ||
    /no such table|no such column|doesn't exist|unknown column/i.test(message)
  );
}

export function resolveEffectiveTier(tier: MembershipTier, expiresAt: string | null, nowMs = Date.now()): MembershipTier {
  if (tier === "free") return "free";
  if (!expiresAt) return tier;
  const exp = Date.parse(expiresAt);
  if (Number.isFinite(exp) && exp <= nowMs) return "free";
  return tier;
}

function hydrateWallet(row: RawWalletRow, nowMs = Date.now()): WalletRecord {
  const tier = normalizeTier(row.membershipTier);
  return {
    accountId: row.accountId,
    balanceCredits: Number(row.balanceCredits) || 0,
    frozenCredits: Number(row.frozenCredits) || 0,
    totalRechargedFen: Number(row.totalRechargedFen) || 0,
    totalSpentCredits: Number(row.totalSpentCredits) || 0,
    membershipTier: tier,
    effectiveTier: resolveEffectiveTier(tier, row.membershipExpiresAt, nowMs),
    membershipExpiresAt: row.membershipExpiresAt ?? null,
    status: row.status === "suspended" ? "suspended" : "active",
    suspendReason: row.suspendReason ?? null,
    updatedAt: row.updatedAt,
  };
}

/**
 * Ensures a user_wallets row exists for an account. On first creation, grants registerBonusCredits
 * and appends a register_bonus entry to credit_ledger inside the same transaction.
 */
export async function ensureWalletTx(
  tx: PlatformDatabase,
  accountId: string,
  options?: { initialTier?: MembershipTier; grantRegisterBonus?: boolean; bonusCredits?: number; nowIso?: string },
): Promise<WalletRecord> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const existing = await tx
    .prepare(
      `SELECT account_id AS accountId, balance_credits AS balanceCredits, frozen_credits AS frozenCredits,
              total_recharged_fen AS totalRechargedFen, total_spent_credits AS totalSpentCredits,
              membership_tier AS membershipTier, membership_expires_at AS membershipExpiresAt,
              status, suspend_reason AS suspendReason, updated_at AS updatedAt
         FROM user_wallets
        WHERE account_id = ?
        FOR UPDATE`,
    )
    .bind(accountId)
    .first<RawWalletRow>();

  if (existing) {
    return hydrateWallet(existing);
  }

  const accountRow = await tx
    .prepare("SELECT membership_tier AS membershipTier FROM accounts WHERE id = ?")
    .bind(accountId)
    .first<{ membershipTier: string }>();

  const tier = options?.initialTier ?? normalizeTier(accountRow?.membershipTier);
  const bonus = options?.grantRegisterBonus === false ? 0 : Math.max(0, Math.trunc(options?.bonusCredits ?? 300));

  await tx
    .prepare(
      `INSERT IGNORE INTO user_wallets
        (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
         membership_tier, membership_expires_at, status, suspend_reason, updated_at)
       VALUES (?, ?, 0, 0, 0, ?, NULL, 'active', NULL, ?)`,
    )
    .bind(accountId, bonus, tier, nowIso)
    .run();

  if (bonus > 0) {
    const hasBonus = await tx
      .prepare("SELECT 1 AS found FROM credit_ledger WHERE account_id = ? AND kind = 'register_bonus' LIMIT 1")
      .bind(accountId)
      .first<{ found: number }>();
    if (!hasBonus) {
      await tx
        .prepare(
          `INSERT INTO credit_ledger
            (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
           VALUES (?, ?, 'register_bonus', ?, ?, 'register', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          accountId,
          bonus,
          bonus,
          accountId,
          JSON.stringify({ source: "register_bonus", bonusCredits: bonus }),
          `新用户注册赠送 ${bonus} 体验积分`,
          nowIso,
        )
        .run();
    }
  }

  const created = await tx
    .prepare(
      `SELECT account_id AS accountId, balance_credits AS balanceCredits, frozen_credits AS frozenCredits,
              total_recharged_fen AS totalRechargedFen, total_spent_credits AS totalSpentCredits,
              membership_tier AS membershipTier, membership_expires_at AS membershipExpiresAt,
              status, suspend_reason AS suspendReason, updated_at AS updatedAt
         FROM user_wallets
        WHERE account_id = ?
        FOR UPDATE`,
    )
    .bind(accountId)
    .first<RawWalletRow>();

  if (!created) {
    throw new ApiError(500, "初始化用户钱包失败，请稍后重试。");
  }
  return hydrateWallet(created);
}

export async function getWalletForAccount(db: PlatformDatabase, accountId: string): Promise<WalletRecord | null> {
  const config = await getCommercialConfig(db);
  try {
    return await db.transaction((tx) =>
      ensureWalletTx(tx, accountId, { bonusCredits: config.settings.registerBonusCredits }),
    );
  } catch (error) {
    if (isCommercialSchemaMissing(error)) return null;
    throw error;
  }
}

export async function resolveOwnerAccountId(db: PlatformDatabase, ownerId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id AS accountId FROM owners WHERE id = ?")
    .bind(ownerId)
    .first<{ accountId: string | null }>();
  return row?.accountId ?? null;
}

export async function resolveProjectAccountInfo(
  db: PlatformDatabase,
  projectId: string,
): Promise<{ accountId: string | null; effectiveTier: MembershipTier }> {
  try {
    const row = await db
      .prepare(
        `SELECT o.account_id AS accountId, a.membership_tier AS accountTier,
                w.membership_tier AS walletTier, w.membership_expires_at AS expiresAt
           FROM projects p
           JOIN owners o ON o.id = p.owner_id
           LEFT JOIN accounts a ON a.id = o.account_id
           LEFT JOIN user_wallets w ON w.account_id = o.account_id
          WHERE p.id = ?`,
      )
      .bind(projectId)
      .first<{
        accountId: string | null;
        accountTier: string | null;
        walletTier: string | null;
        expiresAt: string | null;
      }>();
    if (!row?.accountId) return { accountId: null, effectiveTier: "free" };
    const tier = normalizeTier(row.walletTier ?? row.accountTier);
    return {
      accountId: row.accountId,
      effectiveTier: resolveEffectiveTier(tier, row.expiresAt),
    };
  } catch (error) {
    if (isCommercialSchemaMissing(error)) {
      const fallback = await db
        .prepare(
          `SELECT o.account_id AS accountId, a.membership_tier AS accountTier
             FROM projects p
             JOIN owners o ON o.id = p.owner_id
             LEFT JOIN accounts a ON a.id = o.account_id
            WHERE p.id = ?`,
        )
        .bind(projectId)
        .first<{ accountId: string | null; accountTier: string | null }>();
      return {
        accountId: fallback?.accountId ?? null,
        effectiveTier: normalizeTier(fallback?.accountTier),
      };
    }
    throw error;
  }
}

/**
 * Pre-flight commercialization gate invoked before creating a new project or sending a turn.
 * Enforces:
 * 1. Provider & model enabled status (from dynamic config)
 * 2. Account suspension status (403)
 * 3. Model minimum membership tier (402 TIER_REQUIRED)
 * 4. When trial_free_mode=false: login required for guest & balance >= minCreditsToStart (402 INSUFFICIENT_CREDITS)
 */
export async function assertCanStartGeneration(
  tx: PlatformDatabase,
  ownerId: string,
  providerId: string,
  modelId: string,
): Promise<{ accountId: string | null; effectiveTier: MembershipTier }> {
  const config = await getCommercialConfig(tx);

  // Check dynamic provider & model availability
  const providerCfg = config.providers.find((item) => item.id === providerId);
  if (providerCfg && !providerCfg.enabled) {
    throw new ApiError(400, `模型供应商 ${providerCfg.name} 当前已下线，请切换其他模型。`);
  }
  const modelCfg = config.models.find((item) => item.providerId === providerId && item.modelId === modelId);
  if (modelCfg && !modelCfg.enabled) {
    throw new ApiError(400, `模型 ${modelCfg.displayName} 当前已暂停使用，请切换其他模型。`);
  }

  const accountId = await resolveOwnerAccountId(tx, ownerId);
  let wallet: WalletRecord | null = null;
  if (accountId) {
    try {
      wallet = await ensureWalletTx(tx, accountId, { bonusCredits: config.settings.registerBonusCredits });
    } catch (error) {
      if (!isCommercialSchemaMissing(error)) throw error;
    }
  }

  if (wallet?.status === "suspended") {
    throw new ApiError(
      403,
      wallet.suspendReason ? `账号已被限制使用：${wallet.suspendReason}` : "当前账号已被限制使用，请联系管理员。",
      { code: "ACCOUNT_SUSPENDED", reason: wallet.suspendReason },
    );
  }

  const effectiveTier: MembershipTier = wallet?.effectiveTier ?? "free";

  // Check model minimum tier gate
  if (modelCfg && !tierSatisfies(effectiveTier, modelCfg.minTier)) {
    throw new ApiError(
      402,
      `模型 ${modelCfg.displayName} 需要「${tierLabel(modelCfg.minTier)}」及以上会员方可使用。`,
      {
        code: "TIER_REQUIRED",
        requiredTier: modelCfg.minTier,
        currentTier: effectiveTier,
        modelId: modelCfg.id,
        modelName: modelCfg.displayName,
      },
    );
  }

  // Balance gate only enforced when trial_free_mode is turned off
  if (!config.settings.trialFreeMode) {
    if (!accountId || !wallet) {
      throw new ApiError(402, "当前需要登录账号并保持足够积分余额后方可继续生成。", {
        code: "LOGIN_REQUIRED_FOR_BILLING",
        requiredCredits: config.settings.minCreditsToStart,
      });
    }
    if (wallet.balanceCredits < config.settings.minCreditsToStart) {
      throw new ApiError(
        402,
        `积分余额不足（当前 ${wallet.balanceCredits} 积分，发起对话需至少 ${config.settings.minCreditsToStart} 积分），请先充值或升级套餐。`,
        {
          code: "INSUFFICIENT_CREDITS",
          balanceCredits: wallet.balanceCredits,
          requiredCredits: config.settings.minCreditsToStart,
        },
      );
    }
  }

  return { accountId, effectiveTier };
}

/**
 * Atomically deducts credits for a settled LLM usage record with idempotency on (ref_type='usage', ref_id=usageId).
 * Respects trialFreeMode: when enabled, skips wallet mutation while leaving model_usage cost/receivable intact.
 */
export async function settleUsageBilling(
  db: PlatformDatabase,
  params: {
    usageId: string;
    accountId: string | null;
    projectId: string;
    jobId: string | null;
    provider: string;
    model: string;
    officialCostCny: string | null;
    billedCostCny: string | null;
    billedCredits: number | null;
    modelMultiplier: string;
    memberDiscount: string;
    effectiveMultiplier: string;
    trialFreeMode: boolean;
  },
): Promise<{ deducted: boolean; creditsDeducted: number; balanceAfter: number | null }> {
  if (params.trialFreeMode || !params.accountId || !params.billedCredits || params.billedCredits <= 0) {
    return { deducted: false, creditsDeducted: 0, balanceAfter: null };
  }

  const creditsToDeduct = Math.max(0, Math.trunc(params.billedCredits));
  if (creditsToDeduct === 0) {
    return { deducted: false, creditsDeducted: 0, balanceAfter: null };
  }

  try {
    const config = await getCommercialConfig(db);
    return await db.transaction(async (tx) => {
      // Idempotency check: never double-deduct for the same usageId; return CURRENT wallet balance (not stale historical balance_after)
      const existingLedger = await tx
        .prepare("SELECT balance_after AS balanceAfter FROM credit_ledger WHERE ref_type = 'usage' AND ref_id = ? LIMIT 1")
        .bind(params.usageId)
        .first<{ balanceAfter: number | string }>();
      if (existingLedger) {
        const currentWallet = await tx
          .prepare("SELECT balance_credits AS balanceCredits FROM user_wallets WHERE account_id = ? LIMIT 1")
          .bind(params.accountId!)
          .first<{ balanceCredits: number | string }>();
        const liveBalance = currentWallet ? Number(currentWallet.balanceCredits) : Number(existingLedger.balanceAfter);
        return { deducted: false, creditsDeducted: 0, balanceAfter: liveBalance };
      }

      const wallet = await ensureWalletTx(tx, params.accountId!, {
        bonusCredits: config.settings.registerBonusCredits,
      });

      const nowIso = new Date().toISOString();
      // Clamp balance at 0 so single-turn settlement never drives a user wallet into negative debt (-1, -35, etc.)
      const nextBalance = Math.max(0, wallet.balanceCredits - creditsToDeduct);
      const actualDeducted = Math.max(0, wallet.balanceCredits - nextBalance);

      await tx
        .prepare(
          `UPDATE user_wallets
              SET balance_credits = ?, total_spent_credits = total_spent_credits + ?, updated_at = ?
            WHERE account_id = ?`,
        )
        .bind(nextBalance, actualDeducted, nowIso, params.accountId)
        .run();

      await tx
        .prepare(
          `INSERT INTO credit_ledger
            (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
           VALUES (?, ?, 'usage_deduct', ?, ?, 'usage', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          params.accountId,
          -actualDeducted,
          nextBalance,
          params.usageId,
          JSON.stringify({
            provider: params.provider,
            model: params.model,
            projectId: params.projectId,
            jobId: params.jobId,
            officialCostCny: params.officialCostCny,
            billedCostCny: params.billedCostCny,
            rawCreditsToDeduct: creditsToDeduct,
            actualCreditsDeducted: actualDeducted,
            modelMultiplier: params.modelMultiplier,
            memberDiscount: params.memberDiscount,
            effectiveMultiplier: params.effectiveMultiplier,
          }),
          `模型调用扣费（${params.provider}/${params.model}）`,
          nowIso,
        )
        .run();

      return { deducted: true, creditsDeducted: actualDeducted, balanceAfter: nextBalance };
    });
  } catch (error) {
    if (isCommercialSchemaMissing(error)) {
      return { deducted: false, creditsDeducted: 0, balanceAfter: null };
    }
    console.error("Failed to settle usage billing", params.usageId, error instanceof Error ? error.message : "");
    return { deducted: false, creditsDeducted: 0, balanceAfter: null };
  }
}

/**
 * Atomically grants credits and/or membership tier upgrade inside an existing transaction.
 * Used by payment order settlement, redemption code activation, and admin adjustments.
 */
export async function applyBenefitGrantTx(
  tx: PlatformDatabase,
  params: {
    accountId: string;
    kind: LedgerKind;
    grantCredits: number;
    paidFen?: number;
    membershipTier?: MembershipTier | null;
    durationDays?: number;
    refType: string;
    refId: string;
    remark: string;
    detail?: Record<string, unknown>;
    registerBonusFallback?: number;
  },
): Promise<{
  wallet: WalletRecord;
  balanceAfter: number;
  membershipTier: MembershipTier;
  membershipExpiresAt: string | null;
}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const wallet = await ensureWalletTx(tx, params.accountId, {
    bonusCredits: params.registerBonusFallback ?? 300,
    nowIso,
  });

  const deltaCredits = Math.trunc(params.grantCredits);
  const nextBalance = wallet.balanceCredits + deltaCredits;
  const paidFen = Math.max(0, Math.trunc(params.paidFen ?? 0));

  let nextTier: MembershipTier = wallet.effectiveTier;
  let nextExpiresAt: string | null = wallet.effectiveTier === "free" ? null : wallet.membershipExpiresAt;

  if (params.membershipTier && params.membershipTier !== "free" && (params.durationDays ?? 0) > 0) {
    const addMs = Math.trunc(params.durationDays!) * DAY_MS;
    const currentExpMs = nextExpiresAt ? Date.parse(nextExpiresAt) : 0;
    const baseMs = Number.isFinite(currentExpMs) && currentExpMs > nowMs ? currentExpMs : nowMs;
    // Upgrade tier if higher or equal; never downgrade pro -> vip while pro is active
    if (tierSatisfies(params.membershipTier, nextTier)) {
      nextTier = params.membershipTier;
    }
    nextExpiresAt = new Date(baseMs + addMs).toISOString();
  }

  await tx
    .prepare(
      `UPDATE user_wallets
          SET balance_credits = ?,
              total_recharged_fen = total_recharged_fen + ?,
              membership_tier = ?,
              membership_expires_at = ?,
              updated_at = ?
        WHERE account_id = ?`,
    )
    .bind(nextBalance, paidFen, nextTier, nextExpiresAt, nowIso, params.accountId)
    .run();

  if (nextTier !== wallet.membershipTier || (params.membershipTier && nextTier === params.membershipTier)) {
    await tx
      .prepare("UPDATE accounts SET membership_tier = ? WHERE id = ?")
      .bind(nextTier, params.accountId)
      .run();
  }

  if (deltaCredits !== 0 || params.membershipTier) {
    await tx
      .prepare(
        `INSERT INTO credit_ledger
          (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        params.accountId,
        params.kind,
        deltaCredits,
        nextBalance,
        params.refType,
        params.refId,
        JSON.stringify({
          ...(params.detail ?? {}),
          grantCredits: deltaCredits,
          membershipTier: params.membershipTier ?? null,
          durationDays: params.durationDays ?? 0,
          resultingTier: nextTier,
          resultingExpiresAt: nextExpiresAt,
        }),
        params.remark,
        nowIso,
      )
      .run();
  }

  const updated: WalletRecord = {
    ...wallet,
    balanceCredits: nextBalance,
    totalRechargedFen: wallet.totalRechargedFen + paidFen,
    membershipTier: nextTier,
    effectiveTier: nextTier,
    membershipExpiresAt: nextExpiresAt,
    updatedAt: nowIso,
  };

  return {
    wallet: updated,
    balanceAfter: nextBalance,
    membershipTier: nextTier,
    membershipExpiresAt: nextExpiresAt,
  };
}

export async function listCreditLedger(
  db: PlatformDatabase,
  accountId: string,
  options?: { limit?: number; cursor?: [string, string] | null },
): Promise<{ items: CreditLedgerItem[]; nextCursor: string | null }> {
  const limit = Math.min(100, Math.max(1, options?.limit ?? 30));
  const cursor = options?.cursor ?? null;
  try {
    const rows = await db
      .prepare(
        `SELECT id, account_id AS accountId, kind, delta_credits AS deltaCredits,
                balance_after AS balanceAfter, ref_type AS refType, ref_id AS refId,
                detail_json AS detailJson, remark, created_at AS createdAt
           FROM credit_ledger
          WHERE account_id = ?` +
          (cursor ? " AND (created_at, id) < (?, ?)" : "") +
          ` ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`,
      )
      .bind(accountId, ...(cursor ?? []))
      .all<{
        id: string;
        accountId: string;
        kind: LedgerKind;
        deltaCredits: number | string;
        balanceAfter: number | string;
        refType: string | null;
        refId: string | null;
        detailJson: string | null;
        remark: string | null;
        createdAt: string;
      }>();

    const sliced = rows.results.slice(0, limit).map((row) => ({
      ...row,
      deltaCredits: Number(row.deltaCredits) || 0,
      balanceAfter: Number(row.balanceAfter) || 0,
    }));
    const last = sliced.at(-1);
    const nextCursor =
      rows.results.length > limit && last
        ? Buffer.from(`${last.createdAt}|${last.id}`).toString("base64url")
        : null;
    return { items: sliced, nextCursor };
  } catch (error) {
    if (isCommercialSchemaMissing(error)) {
      return { items: [], nextCursor: null };
    }
    throw error;
  }
}
