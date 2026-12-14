import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { ApiError } from "./http";
import { digest } from "./sessions";
import { ensureWalletTx, getWalletForAccount, isCommercialSchemaMissing } from "./wallet";

export type EcosystemTarget = "mall" | "prism_news" | "fastapi";

const TICKET_TTL_MS = 3 * 60 * 1000; // 3 minutes, one-time redeemable

let ensuredSchema = false;

export async function ensureEcosystemSchema(db: PlatformDatabase): Promise<void> {
  if (ensuredSchema) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS account_external_links (
          id varchar(64) NOT NULL,
          account_id varchar(128) NOT NULL,
          provider varchar(32) NOT NULL,
          external_user_id varchar(128) NOT NULL,
          external_username varchar(191) NOT NULL DEFAULT '',
          metadata_json text DEFAULT NULL,
          created_at varchar(64) NOT NULL,
          updated_at varchar(64) NOT NULL,
          PRIMARY KEY (id),
          UNIQUE KEY uniq_ext_link_account_provider (account_id, provider),
          KEY idx_ext_link_provider_ext (provider, external_user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS ecosystem_sso_tickets (
          ticket_hash varchar(128) NOT NULL,
          account_id varchar(128) NOT NULL,
          target varchar(32) NOT NULL,
          expires_at bigint NOT NULL,
          consumed_at bigint DEFAULT NULL,
          created_at varchar(64) NOT NULL,
          PRIMARY KEY (ticket_hash),
          KEY idx_sso_tickets_account_target (account_id, target),
          KEY idx_sso_tickets_expires (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS api_trial_tokens (
          id varchar(64) NOT NULL,
          account_id varchar(128) NOT NULL,
          provider varchar(32) NOT NULL DEFAULT 'fastapi',
          external_user_id varchar(64) DEFAULT NULL,
          external_token_id varchar(64) DEFAULT NULL,
          token_name varchar(128) NOT NULL DEFAULT '棱创AI 试用令牌',
          token_prefix varchar(32) NOT NULL DEFAULT '',
          encrypted_token text DEFAULT NULL,
          quota_units decimal(10,2) NOT NULL DEFAULT 1.00,
          raw_quota bigint NOT NULL DEFAULT 500000,
          status varchar(24) NOT NULL DEFAULT 'active',
          created_at varchar(64) NOT NULL,
          updated_at varchar(64) NOT NULL,
          PRIMARY KEY (id),
          UNIQUE KEY uniq_api_trial_account_provider (account_id, provider)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
      )
      .run();
    ensuredSchema = true;
  } catch {
    // Allow graceful fallback if DB user lacks DDL privileges (migration 0026 handles prod DDL)
  }
}

export function getEcosystemSharedSecret(): string {
  return (
    process.env.LC_ECOSYSTEM_SSO_SECRET?.trim() ||
    process.env.LC_INTERNAL_REFRESH_SECRET?.trim() ||
    process.env.DSH_PROJECT_SECRET?.trim() ||
    ""
  );
}

export function verifyInternalEcosystemAuth(request: Request): void {
  const expected = getEcosystemSharedSecret();
  if (!expected || expected.length < 16) {
    throw new ApiError(503, "内部生态协同密钥尚未配置。");
  }
  const provided =
    request.headers.get("X-LC-Ecosystem-Secret")?.trim() ||
    request.headers.get("X-LC-Internal-Secret")?.trim() ||
    request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!provided) {
    throw new ApiError(403, "缺少内部协同鉴权凭证。");
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new ApiError(403, "内部协同鉴权凭证无效。");
  }
}

export function signStatelessSsoToken(payload: {
  accountId: string;
  email: string;
  displayName: string;
  target: EcosystemTarget;
  exp: number;
}): string {
  const secret = getEcosystemSharedSecret() || "lc-dev-sso-fallback";
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `lcsso1.${body}.${sig}`;
}

export function verifyStatelessSsoToken(token: string): {
  accountId: string;
  email: string;
  displayName: string;
  target: EcosystemTarget;
  exp: number;
} | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "lcsso1") return null;
  const secret = getEcosystemSharedSecret() || "lc-dev-sso-fallback";
  const expectedSig = createHmac("sha256", secret).update(parts[1]).digest("base64url");
  const a = Buffer.from(parts[2], "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      accountId?: string;
      email?: string;
      displayName?: string;
      target?: EcosystemTarget;
      exp?: number;
    };
    if (!parsed.accountId || !parsed.email || !parsed.target || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    return {
      accountId: parsed.accountId,
      email: parsed.email,
      displayName: parsed.displayName || parsed.email.split("@")[0],
      target: parsed.target,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export async function issueEcosystemSsoTicket(
  db: PlatformDatabase,
  params: { accountId: string; email: string; displayName: string; target: EcosystemTarget },
): Promise<{ ticket: string; signedToken: string; expiresAt: number }> {
  await ensureEcosystemSchema(db);
  const rawTicket = `lc_sso_${randomBytes(24).toString("hex")}`;
  const ticketHash = await digest(rawTicket);
  const now = Date.now();
  const expiresAt = now + TICKET_TTL_MS;
  const nowIso = new Date(now).toISOString();

  try {
    await db
      .prepare(
        `INSERT INTO ecosystem_sso_tickets (ticket_hash, account_id, target, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      )
      .bind(ticketHash, params.accountId, params.target, expiresAt, nowIso)
      .run();
    // Best-effort cleanup of expired tickets
    void db.prepare("DELETE FROM ecosystem_sso_tickets WHERE expires_at < ? LIMIT 64").bind(now - 60_000).run().catch(() => {});
  } catch (err) {
    if (!isCommercialSchemaMissing(err)) {
      // Even if DB insert fails transiently, stateless signedToken remains valid
    }
  }

  const signedToken = signStatelessSsoToken({
    accountId: params.accountId,
    email: params.email,
    displayName: params.displayName,
    target: params.target,
    exp: expiresAt,
  });

  return { ticket: rawTicket, signedToken, expiresAt };
}

export interface VerifiedEcosystemIdentity {
  accountId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  membershipTier: string;
  balanceCredits: number;
  target: EcosystemTarget;
}

export async function consumeAndVerifySsoTicket(
  db: PlatformDatabase,
  ticketOrToken: string,
  expectedTarget?: EcosystemTarget,
): Promise<VerifiedEcosystemIdentity> {
  await ensureEcosystemSchema(db);
  const raw = ticketOrToken.trim();
  if (!raw) throw new ApiError(400, "缺少 SSO 票据。");

  let accountId = "";
  let target: EcosystemTarget = expectedTarget ?? "mall";

  if (raw.startsWith("lcsso1.")) {
    const parsed = verifyStatelessSsoToken(raw);
    if (!parsed) throw new ApiError(401, "SSO 签名票据无效或已过期。");
    if (expectedTarget && parsed.target !== expectedTarget) {
      throw new ApiError(403, "SSO 票据目标系统不匹配。");
    }
    accountId = parsed.accountId;
    target = parsed.target;
  } else {
    const ticketHash = await digest(raw);
    const now = Date.now();
    const row = await db
      .prepare(
        `SELECT account_id AS accountId, target, expires_at AS expiresAt, consumed_at AS consumedAt
           FROM ecosystem_sso_tickets
          WHERE ticket_hash = ?
          LIMIT 1`,
      )
      .bind(ticketHash)
      .first<{ accountId: string; target: EcosystemTarget; expiresAt: number | string; consumedAt: number | string | null }>();
    if (!row) throw new ApiError(401, "SSO 票据不存在或已失效。");
    if (row.consumedAt) throw new ApiError(401, "SSO 票据已被使用，请重新发起免登。");
    if (Number(row.expiresAt) <= now) throw new ApiError(401, "SSO 票据已过期。");
    if (expectedTarget && row.target !== expectedTarget) {
      throw new ApiError(403, "SSO 票据目标系统不匹配。");
    }
    const consumed = await db
      .prepare("UPDATE ecosystem_sso_tickets SET consumed_at = ? WHERE ticket_hash = ? AND consumed_at IS NULL")
      .bind(now, ticketHash)
      .run();
    if (consumed.meta.changes === 0) {
      throw new ApiError(401, "SSO 票据已被使用。");
    }
    accountId = row.accountId;
    target = row.target;
  }

  const acc = await db
    .prepare(
      `SELECT id, email, display_name AS displayName, avatar_url AS avatarUrl, membership_tier AS membershipTier
         FROM accounts
        WHERE id = ?
        LIMIT 1`,
    )
    .bind(accountId)
    .first<{
      id: string;
      email: string;
      displayName: string | null;
      avatarUrl: string | null;
      membershipTier: string | null;
    }>();
  if (!acc) throw new ApiError(404, "对应棱创账号不存在。");

  const wallet = await getWalletForAccount(db, acc.id);
  return {
    accountId: acc.id,
    email: acc.email,
    displayName: acc.displayName?.trim() || acc.email.split("@")[0],
    avatarUrl: acc.avatarUrl ?? null,
    membershipTier: wallet?.effectiveTier ?? acc.membershipTier ?? "free",
    balanceCredits: wallet?.balanceCredits ?? 0,
    target,
  };
}

export async function upsertExternalAccountLink(
  db: PlatformDatabase,
  params: {
    accountId: string;
    provider: EcosystemTarget;
    externalUserId: string;
    externalUsername?: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await ensureEcosystemSchema(db);
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO account_external_links
        (id, account_id, provider, external_user_id, external_username, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         external_user_id = VALUES(external_user_id),
         external_username = VALUES(external_username),
         metadata_json = VALUES(metadata_json),
         updated_at = VALUES(updated_at)`,
    )
    .bind(
      crypto.randomUUID(),
      params.accountId,
      params.provider,
      params.externalUserId,
      params.externalUsername ?? "",
      params.metadata ? JSON.stringify(params.metadata) : null,
      nowIso,
      nowIso,
    )
    .run();
}

/**
 * Unified internal wallet bridge for ecosystem apps (prism_news / mall) to query or
 * idempotently deduct/credit points on Lengchuang AI MariaDB (SSOT).
 */
export async function applyEcosystemWalletOperation(
  db: PlatformDatabase,
  params: {
    accountId?: string;
    email?: string;
    action: "balance" | "deduct" | "credit";
    credits?: number;
    source: EcosystemTarget;
    refId?: string;
    remark?: string;
  },
): Promise<{
  accountId: string;
  email: string;
  balanceCredits: number;
  membershipTier: string;
  applied: boolean;
  duplicate?: boolean;
}> {
  let accountRow: { id: string; email: string } | null = null;
  if (params.accountId) {
    accountRow = await db
      .prepare("SELECT id, email FROM accounts WHERE id = ? LIMIT 1")
      .bind(params.accountId)
      .first<{ id: string; email: string }>();
  } else if (params.email) {
    accountRow = await db
      .prepare("SELECT id, email FROM accounts WHERE email = ? LIMIT 1")
      .bind(params.email.trim().toLowerCase())
      .first<{ id: string; email: string }>();
  }
  if (!accountRow) {
    throw new ApiError(404, "未找到对应的棱创 AI 统一账号。");
  }

  if (params.action === "balance") {
    const wallet = await getWalletForAccount(db, accountRow.id);
    return {
      accountId: accountRow.id,
      email: accountRow.email,
      balanceCredits: wallet?.balanceCredits ?? 0,
      membershipTier: wallet?.effectiveTier ?? "free",
      applied: false,
    };
  }

  const amount = Math.trunc(Number(params.credits) || 0);
  if (amount <= 0 || amount > 1_000_000) {
    throw new ApiError(400, "积分变动值必须为正整数。");
  }
  const refId = (params.refId || "").trim();
  if (!refId) {
    throw new ApiError(400, "积分变动必须提供唯一幂等 refId。");
  }
  const refType = `eco_${params.source}`;
  const delta = params.action === "deduct" ? -amount : amount;
  const kind = params.action === "deduct" ? "usage_deduct" : "admin_adjust";

  return db.transaction(async (tx) => {
    const wallet = await ensureWalletTx(tx, accountRow!.id);
    if (wallet.status === "suspended") {
      throw new ApiError(403, wallet.suspendReason || "该账号当前已被风控限制，无法操作积分。");
    }
    const existingLedger = await tx
      .prepare("SELECT balance_after AS balanceAfter FROM credit_ledger WHERE ref_type = ? AND ref_id = ? LIMIT 1")
      .bind(refType, refId)
      .first<{ balanceAfter: number | string }>();
    if (existingLedger) {
      return {
        accountId: accountRow!.id,
        email: accountRow!.email,
        balanceCredits: Number(existingLedger.balanceAfter) || wallet.balanceCredits,
        membershipTier: wallet.effectiveTier,
        applied: false,
        duplicate: true,
      };
    }

    if (delta < 0 && wallet.balanceCredits < amount) {
      throw new ApiError(402, `棱创统一积分余额不足（当前剩余 ${wallet.balanceCredits}，本次需 ${amount}）。`);
    }

    const nextBalance = wallet.balanceCredits + delta;
    const nextSpent = delta < 0 ? wallet.totalSpentCredits + amount : wallet.totalSpentCredits;
    const nowIso = new Date().toISOString();

    await tx
      .prepare(
        `UPDATE user_wallets
            SET balance_credits = ?, total_spent_credits = ?, updated_at = ?
          WHERE account_id = ?`,
      )
      .bind(nextBalance, nextSpent, nowIso, accountRow!.id)
      .run();

    await tx
      .prepare(
        `INSERT INTO credit_ledger
          (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        accountRow!.id,
        kind,
        delta,
        nextBalance,
        refType,
        refId,
        JSON.stringify({ source: params.source, action: params.action, amount }),
        params.remark?.slice(0, 240) || `生态协同积分变动（${params.source}）`,
        nowIso,
      )
      .run();

    return {
      accountId: accountRow!.id,
      email: accountRow!.email,
      balanceCredits: nextBalance,
      membershipTier: wallet.effectiveTier,
      applied: true,
    };
  });
}
