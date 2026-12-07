import { Provide, Scope, ScopeEnum, Destroy } from '@midwayjs/core';
import { CoolCommException } from '@cool-midway/core';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import * as mysql from 'mysql2/promise';
import { mysqlAuthOptions } from '../../../comm/mysql-auth';

export type MembershipTier = 'free' | 'vip' | 'pro';
const TIER_RANK: Record<MembershipTier, number> = { free: 0, vip: 1, pro: 2 };
const DAY_MS = 86_400_000;

export function normalizeTier(value: unknown): MembershipTier {
  if (value === 'vip' || value === 'pro') return value;
  return 'free';
}

export function resolveEffectiveTier(
  tier: MembershipTier,
  expiresAt: string | null,
  nowMs = Date.now()
): MembershipTier {
  if (tier === 'free') return 'free';
  if (!expiresAt) return tier;
  const exp = Date.parse(expiresAt);
  if (Number.isFinite(exp) && exp <= nowMs) return 'free';
  return tier;
}

export function maskApiKey(plainKey: string | null | undefined): string | null {
  if (!plainKey) return null;
  const trimmed = plainKey.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 5)}****${trimmed.slice(-4)}`;
}

function providerSecretKey(): Buffer | null {
  const secret = process.env.DSH_PROJECT_SECRET?.trim() || '';
  if (secret.length < 32) return null;
  return createHash('sha256')
    .update(`lc/platform-providers/v1/${secret}`, 'utf8')
    .digest();
}

export function encryptProviderApiKey(providerId: string, plainKey: string): string {
  const key = providerSecretKey();
  if (!key) {
    throw new CoolCommException('DSH_PROJECT_SECRET 未配置或长度不足 32 位，无法加密保存供应商 API Key');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`platform-provider:${providerId}`, 'utf8'));
  const encrypted = Buffer.concat([
    cipher.update(plainKey.trim(), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `v2.${iv.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptProviderApiKey(providerId: string, stored: string | null | undefined): string | null {
  if (!stored || !stored.trim()) return null;
  const trimmed = stored.trim();
  if (!trimmed.startsWith('v2.')) return trimmed;
  const parts = trimmed.slice(3).split('.');
  if (parts.length !== 2) return null;
  const key = providerSecretKey();
  if (!key) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64');
    const raw = Buffer.from(parts[1], 'base64');
    if (raw.length <= 16) return null;
    const tag = raw.subarray(raw.length - 16);
    const body = raw.subarray(0, raw.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`platform-provider:${providerId}`, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8').trim() || null;
  } catch {
    return null;
  }
}

export function envKeyForProvider(providerId: string): string | null {
  if (providerId === 'deepseek') return process.env.DEEPSEEK_API_KEY?.trim() || null;
  if (providerId === 'moonshotai') return process.env.MOONSHOT_API_KEY?.trim() || null;
  const key = `${providerId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
  return process.env[key]?.trim() || null;
}

@Provide()
@Scope(ScopeEnum.Singleton)
export class LengchuangBusinessDbService {
  private pool: mysql.Pool | null = null;

  private getPool(): mysql.Pool {
    if (this.pool) return this.pool;
    const url = process.env.LC_BUSINESS_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
    if (url && !process.env.LC_BUSINESS_DB_HOST) {
      this.pool = mysql.createPool({
        ...mysqlAuthOptions(),
        uri: url,
        waitForConnections: true,
        connectionLimit: 10,
        charset: 'utf8mb4',
      });
      return this.pool;
    }
    this.pool = mysql.createPool({
      ...mysqlAuthOptions(),
      host: process.env.LC_BUSINESS_DB_HOST || process.env.LC_ADMIN_DB_HOST || '127.0.0.1',
      port: Number(process.env.LC_BUSINESS_DB_PORT || process.env.LC_ADMIN_DB_PORT || 3306),
      user: process.env.LC_BUSINESS_DB_USER || process.env.LC_ADMIN_DB_USER || 'root',
      password: process.env.LC_BUSINESS_DB_PASSWORD || process.env.LC_ADMIN_DB_PASSWORD || '',
      database: process.env.LC_BUSINESS_DB_NAME || 'lengchuang_ai',
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
    });
    return this.pool;
  }

  @Destroy()
  async destroy() {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
    }
  }

  async query<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
    const [rows] = await this.getPool().execute<mysql.RowDataPacket[]>(sql, params);
    return rows as T[];
  }

  async first<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: any[] = []): Promise<mysql.ResultSetHeader> {
    const [res] = await this.getPool().execute<mysql.ResultSetHeader>(sql, params);
    return res;
  }

  async transaction<T>(work: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
    const conn = await this.getPool().getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  async readSettingsMap(): Promise<Record<string, string>> {
    const rows = await this.query<{ setting_key: string; setting_value: string }>(
      'SELECT setting_key, setting_value FROM system_settings'
    );
    const map: Record<string, string> = {};
    for (const row of rows) map[row.setting_key] = row.setting_value;
    return map;
  }

  async getCommercialSettings() {
    const map = await this.readSettingsMap();
    const smtpPassDecrypted = decryptProviderApiKey('mail:smtp', map.mail_smtp_pass_encrypted);
    const resendKeyDecrypted = decryptProviderApiKey('mail:resend', map.mail_resend_api_key_encrypted);
    const smtpPassConfigured = Boolean(map.mail_smtp_pass_encrypted?.trim() || process.env.LC_SMTP_PASS?.trim());
    const resendKeyConfigured = Boolean(map.mail_resend_api_key_encrypted?.trim() || process.env.LC_RESEND_API_KEY?.trim());
    return {
      creditsPerYuan: Math.max(1, Number(map.credits_per_yuan || 100) || 100),
      globalBillingMultiplier: map.global_billing_multiplier || '1.5',
      trialFreeMode: String(map.trial_free_mode ?? 'true').toLowerCase() === 'true',
      registerBonusCredits: Math.max(0, Number(map.register_bonus_credits ?? 300) || 0),
      minCreditsToStart: Math.max(0, Number(map.min_credits_to_start ?? 5) || 0),
      wechatPayEnabled: String(map.wechat_pay_enabled ?? 'false').toLowerCase() === 'true',
      wechatMchId: map.wechat_mch_id || '',
      wechatAppId: map.wechat_app_id || '',
      alipayEnabled: String(map.alipay_enabled ?? 'false').toLowerCase() === 'true',
      alipayAppId: map.alipay_app_id || '',
      paymentNotifyBaseUrl: map.payment_notify_base_url || '',
      imageStudioEnabled: String(map.image_studio_enabled ?? 'true').toLowerCase() === 'true',
      videoStudioEnabled: String(map.video_studio_enabled ?? 'true').toLowerCase() === 'true',
      // Registration anti-abuse & email verification policy
      authRequireEmailVerify: String(map.auth_require_email_verify ?? 'true').toLowerCase() === 'true',
      authRequireCaptcha: String(map.auth_require_captcha ?? 'true').toLowerCase() === 'true',
      authBlockDisposableEmail: String(map.auth_block_disposable_email ?? 'true').toLowerCase() === 'true',
      authOnlyMainstreamEmail: String(map.auth_only_mainstream_email ?? 'false').toLowerCase() === 'true',
      authEmailDomainWhitelist: map.auth_email_domain_whitelist || '',
      authEmailDomainBlacklist: map.auth_email_domain_blacklist || '',
      authIpDailyRegisterLimit: Math.max(0, Math.trunc(Number(map.auth_ip_daily_register_limit ?? 2) || 0)),
      authIpBonusLimit: Math.max(0, Math.trunc(Number(map.auth_ip_bonus_limit ?? 1) || 0)),
      // Mail delivery settings (never return plaintext secrets)
      mailProvider: (map.mail_provider || 'smtp').toLowerCase() === 'resend' ? 'resend' : 'smtp',
      mailFromName: map.mail_from_name || '棱创AI',
      mailFromEmail: map.mail_from_email || '',
      mailSmtpHost: map.mail_smtp_host || '',
      mailSmtpPort: Math.max(1, Math.trunc(Number(map.mail_smtp_port || 465) || 465)),
      mailSmtpSecure: String(map.mail_smtp_secure ?? 'true').toLowerCase() === 'true',
      mailSmtpUser: map.mail_smtp_user || '',
      mailSmtpPassConfigured: smtpPassConfigured,
      mailSmtpPassMasked: smtpPassDecrypted ? maskApiKey(smtpPassDecrypted) : smtpPassConfigured ? '****（来自环境变量）' : null,
      mailResendKeyConfigured: resendKeyConfigured,
      mailResendKeyMasked: resendKeyDecrypted ? maskApiKey(resendKeyDecrypted) : resendKeyConfigured ? '****（来自环境变量）' : null,
    };
  }

  /**
   * Calls Next.js internal mail test endpoint using the same internal secret as config refresh.
   */
  async triggerWebMailTest(to: string): Promise<{ ok: boolean; provider?: string; from?: string; to?: string }> {
    const origin = process.env.LC_WEB_INTERNAL_ORIGIN?.trim() || process.env.LC_SITE_ORIGIN?.trim() || '';
    const secret = process.env.LC_INTERNAL_REFRESH_SECRET?.trim() || process.env.DSH_PROJECT_SECRET?.trim() || '';
    if (!origin || secret.length < 32) {
      throw new CoolCommException('未配置 LC_WEB_INTERNAL_ORIGIN 或 DSH_PROJECT_SECRET，无法调用主站测试发信');
    }
    const res = await fetch(`${origin.replace(/\/$/, '')}/api/internal/mail-test`, {
      method: 'POST',
      headers: {
        'X-LC-Internal-Secret': secret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to }),
      signal: AbortSignal.timeout(18_000),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; provider?: string; from?: string; to?: string };
    if (!res.ok || !data.ok) {
      throw new CoolCommException(data.error || `主站测试发信失败（HTTP ${res.status}）`);
    }
    return { ok: true, provider: data.provider, from: data.from, to: data.to };
  }

  /**
   * Immediately triggers Next.js main site config cache refresh after admin updates.
   * Non-blocking on network errors so admin saves still succeed cleanly (30s TTL acts as safety net).
   */
  async notifyWebConfigRefresh(): Promise<{ refreshed: boolean; note?: string }> {
    const origin = process.env.LC_WEB_INTERNAL_ORIGIN?.trim() || process.env.LC_SITE_ORIGIN?.trim() || '';
    const secret = process.env.LC_INTERNAL_REFRESH_SECRET?.trim() || process.env.DSH_PROJECT_SECRET?.trim() || '';
    if (!origin || secret.length < 32) {
      return { refreshed: false, note: '未配置 LC_WEB_INTERNAL_ORIGIN/密钥，主站将在 30 秒 TTL 内自动刷新' };
    }
    try {
      const res = await fetch(`${origin.replace(/\/$/, '')}/api/internal/config-refresh`, {
        method: 'POST',
        headers: {
          'X-LC-Internal-Secret': secret,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(4000),
      });
      return { refreshed: res.ok, note: res.ok ? '主站热缓存已秒级刷新' : `主站返回 HTTP ${res.status}` };
    } catch {
      return { refreshed: false, note: '主站刷新超时，将在 30 秒 TTL 内自动同步' };
    }
  }

  /**
   * Atomically ensures user_wallets row and applies credit/membership grant with immutable credit_ledger entry.
   */
  async applyBenefitGrantTx(
    conn: mysql.PoolConnection,
    params: {
      accountId: string;
      kind: 'recharge' | 'subscription_grant' | 'admin_adjust' | 'refund' | 'redeem';
      grantCredits: number;
      paidFen?: number;
      membershipTier?: MembershipTier | null;
      durationDays?: number;
      refType: string;
      refId: string;
      remark: string;
      detail?: Record<string, any>;
    }
  ) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const [walletRows] = await conn.execute<mysql.RowDataPacket[]>(
      `SELECT account_id, balance_credits, total_recharged_fen, membership_tier, membership_expires_at
         FROM user_wallets WHERE account_id = ? FOR UPDATE`,
      [params.accountId]
    );

    let balanceCredits = 0;
    let storedTier: MembershipTier = 'free';
    let storedExpires: string | null = null;

    if (!walletRows.length) {
      const [accRows] = await conn.execute<mysql.RowDataPacket[]>(
        'SELECT membership_tier FROM accounts WHERE id = ?',
        [params.accountId]
      );
      storedTier = normalizeTier(accRows[0]?.membership_tier);
      const settings = await this.getCommercialSettings().catch(() => ({ registerBonusCredits: 300 }));
      balanceCredits = settings.registerBonusCredits;
      await conn.execute(
        `INSERT IGNORE INTO user_wallets
          (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
           membership_tier, membership_expires_at, status, suspend_reason, updated_at)
         VALUES (?, ?, 0, 0, 0, ?, NULL, 'active', NULL, ?)`,
        [params.accountId, balanceCredits, storedTier, nowIso]
      );
    } else {
      balanceCredits = Number(walletRows[0].balance_credits) || 0;
      storedTier = normalizeTier(walletRows[0].membership_tier);
      storedExpires = walletRows[0].membership_expires_at ?? null;
    }

    const effectiveTier = resolveEffectiveTier(storedTier, storedExpires, nowMs);
    const deltaCredits = Math.trunc(params.grantCredits);
    const nextBalance = balanceCredits + deltaCredits;
    const paidFen = Math.max(0, Math.trunc(params.paidFen ?? 0));

    let nextTier: MembershipTier = effectiveTier;
    let nextExpires: string | null = effectiveTier === 'free' ? null : storedExpires;

    if (params.membershipTier && params.membershipTier !== 'free' && (params.durationDays ?? 0) > 0) {
      const addMs = Math.trunc(params.durationDays!) * DAY_MS;
      const curExp = nextExpires ? Date.parse(nextExpires) : 0;
      const baseMs = Number.isFinite(curExp) && curExp > nowMs ? curExp : nowMs;
      if (TIER_RANK[params.membershipTier] >= TIER_RANK[nextTier]) {
        nextTier = params.membershipTier;
      }
      nextExpires = new Date(baseMs + addMs).toISOString();
    }

    await conn.execute(
      `UPDATE user_wallets
          SET balance_credits = ?, total_recharged_fen = total_recharged_fen + ?,
              membership_tier = ?, membership_expires_at = ?, updated_at = ?
        WHERE account_id = ?`,
      [nextBalance, paidFen, nextTier, nextExpires, nowIso, params.accountId]
    );

    if (nextTier !== storedTier) {
      await conn.execute('UPDATE accounts SET membership_tier = ? WHERE id = ?', [nextTier, params.accountId]);
    }

    await conn.execute(
      `INSERT INTO credit_ledger
        (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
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
        }),
        params.remark,
        nowIso,
      ]
    );

    return { balanceAfter: nextBalance, membershipTier: nextTier, membershipExpiresAt: nextExpires };
  }
}
