import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { randomUUID } from 'node:crypto';
import { LengchuangBusinessDbService, normalizeTier, resolveEffectiveTier } from '../../service/business-db';

@CoolController()
export class AdminLengchuangAccountsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/page', { summary: '商业化账号列表（含会员、余额、消费与封禁状态）' })
  async page(
    @Body()
    body: {
      page?: number;
      size?: number;
      tier?: string;
      tiers?: string[];
      status?: string;
      statuses?: string[];
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];
    const tiers = Array.isArray(body.tiers) && body.tiers.length ? body.tiers.filter(Boolean) : body.tier ? [body.tier] : [];
    if (tiers.length) {
      where.push(`COALESCE(w.membership_tier, a.membership_tier) IN (${tiers.map(() => '?').join(',')})`);
      params.push(...tiers);
    }
    const statuses =
      Array.isArray(body.statuses) && body.statuses.length ? body.statuses.filter(Boolean) : body.status ? [body.status] : [];
    if (statuses.length) {
      where.push(`COALESCE(w.status, 'active') IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(a.email LIKE ? OR a.display_name LIKE ? OR a.id LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM accounts a LEFT JOIN user_wallets w ON w.account_id = a.id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT a.id, a.email, a.display_name AS displayName, a.avatar_url AS avatarUrl, a.created_at AS createdAt,
                COALESCE(a.ssh_enabled, 0) AS sshEnabled,
                COALESCE(a.ssh_allow_self_host, 0) AS sshAllowSelfHost,
                COALESCE(w.membership_tier, a.membership_tier) AS membershipTier,
                w.membership_expires_at AS membershipExpiresAt,
                COALESCE(w.balance_credits, 0) AS balanceCredits,
                COALESCE(w.total_recharged_fen, 0) AS totalRechargedFen,
                COALESCE(w.total_spent_credits, 0) AS totalSpentCredits,
                COALESCE(w.status, 'active') AS status,
                w.suspend_reason AS suspendReason,
                (SELECT COUNT(*) FROM projects p JOIN owners o ON o.id = p.owner_id WHERE o.account_id = a.id) AS projectCount
           FROM accounts a
           LEFT JOIN user_wallets w ON w.account_id = a.id
           ${whereSql}
          ORDER BY a.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    const nowMs = Date.now();
    return this.ok({
      list: rows.map(r => {
        const tier = normalizeTier(r.membershipTier);
        const sshEnabled = Boolean(r.sshEnabled);
        return {
          ...r,
          membershipTier: tier,
          effectiveTier: resolveEffectiveTier(tier, r.membershipExpiresAt, nowMs),
          sshEnabled,
          sshAllowSelfHost: sshEnabled && Boolean(r.sshAllowSelfHost),
          balanceCredits: Number(r.balanceCredits) || 0,
          totalRechargedFen: Number(r.totalRechargedFen) || 0,
          totalSpentCredits: Number(r.totalSpentCredits) || 0,
          projectCount: Number(r.projectCount) || 0,
        };
      }),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/updateCommercial', { summary: '调整账号会员等级/到期时间或封禁状态' })
  async updateCommercial(
    @Body()
    body: {
      accountId: string;
      membershipTier?: string;
      membershipExpiresAt?: string | null;
      status?: 'active' | 'suspended';
      suspendReason?: string | null;
      sshEnabled?: boolean;
      sshAllowSelfHost?: boolean;
    }
  ) {
    const accountId = String(body.accountId || '').trim();
    if (!accountId) throw new CoolCommException('缺少账号 ID');
    const acc = await this.bizDb.first('SELECT id, membership_tier FROM accounts WHERE id = ?', [accountId]);
    if (!acc) throw new CoolCommException('未找到该账号');

    const nowIso = new Date().toISOString();
    await this.bizDb.transaction(async conn => {
      const [wRows] = await conn.execute<any[]>('SELECT * FROM user_wallets WHERE account_id = ? FOR UPDATE', [accountId]);
      if (!wRows.length) {
        const settings = await this.bizDb.getCommercialSettings().catch(() => ({ registerBonusCredits: 300 }));
        await conn.execute(
          `INSERT IGNORE INTO user_wallets
            (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
             membership_tier, membership_expires_at, status, suspend_reason, updated_at)
           VALUES (?,?,0,0,0,?,NULL,'active',NULL,?)`,
          [accountId, settings.registerBonusCredits, normalizeTier(acc.membership_tier), nowIso]
        );
      }
      const cur = wRows[0] || { membership_tier: acc.membership_tier, membership_expires_at: null, status: 'active', suspend_reason: null };
      const nextTier = body.membershipTier !== undefined ? normalizeTier(body.membershipTier) : normalizeTier(cur.membership_tier);
      let nextExp = cur.membership_expires_at;
      if (body.membershipExpiresAt === null || body.membershipExpiresAt === '') nextExp = null;
      else if (typeof body.membershipExpiresAt === 'string') {
        const ts = Date.parse(body.membershipExpiresAt);
        if (!Number.isFinite(ts)) throw new CoolCommException('会员到期时间格式无效');
        nextExp = new Date(ts).toISOString();
      }
      if (nextTier === 'free') nextExp = null;

      const nextStatus = body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : cur.status;
      const nextReason = nextStatus === 'active' ? null : (body.suspendReason?.trim() || cur.suspend_reason || '管理员限制使用');

      await conn.execute(
        `UPDATE user_wallets SET membership_tier=?, membership_expires_at=?, status=?, suspend_reason=?, updated_at=? WHERE account_id=?`,
        [nextTier, nextExp, nextStatus, nextReason, nowIso, accountId]
      );
      await conn.execute('UPDATE accounts SET membership_tier=? WHERE id=?', [nextTier, accountId]);
      if (body.sshEnabled === false) {
        await conn.execute('UPDATE accounts SET ssh_enabled=0, ssh_allow_self_host=0 WHERE id=?', [accountId]);
      } else if (body.sshEnabled === true) {
        await conn.execute('UPDATE accounts SET ssh_enabled=1 WHERE id=?', [accountId]);
      }
      if (typeof body.sshAllowSelfHost === 'boolean') {
        if (body.sshAllowSelfHost) {
          await conn.execute('UPDATE accounts SET ssh_enabled=1, ssh_allow_self_host=1 WHERE id=?', [accountId]);
        } else {
          await conn.execute('UPDATE accounts SET ssh_allow_self_host=0 WHERE id=?', [accountId]);
        }
      }
    });

    return this.ok({ accountId });
  }

  @Post('/batchUpdateCommercial', { summary: '批量调整勾选账号的会员等级或封禁状态' })
  async batchUpdateCommercial(
    @Body()
    body: {
      accountIds?: string[];
      membershipTier?: string;
      membershipExpiresAt?: string | null;
      status?: 'active' | 'suspended';
      suspendReason?: string | null;
      sshEnabled?: boolean;
    }
  ) {
    const accountIds = Array.isArray(body.accountIds)
      ? [...new Set(body.accountIds.map(v => String(v || '').trim()).filter(Boolean))]
      : [];
    if (!accountIds.length) throw new CoolCommException('请先勾选要操作的账号');
    if (accountIds.length > 100) throw new CoolCommException('单次批量操作最多支持 100 个账号');

    let nextExpInput: string | null | undefined = undefined;
    if (body.membershipExpiresAt === null || body.membershipExpiresAt === '') nextExpInput = null;
    else if (typeof body.membershipExpiresAt === 'string') {
      const ts = Date.parse(body.membershipExpiresAt);
      if (!Number.isFinite(ts)) throw new CoolCommException('会员到期时间格式无效');
      nextExpInput = new Date(ts).toISOString();
    }

    const nowIso = new Date().toISOString();
    const settings = await this.bizDb.getCommercialSettings().catch(() => ({ registerBonusCredits: 300 }));
    let updated = 0;

    await this.bizDb.transaction(async conn => {
      for (const accountId of accountIds) {
        const [aRows] = await conn.execute<any[]>('SELECT id, membership_tier FROM accounts WHERE id = ?', [accountId]);
        if (!aRows.length) continue;
        const [wRows] = await conn.execute<any[]>('SELECT * FROM user_wallets WHERE account_id = ? FOR UPDATE', [accountId]);
        if (!wRows.length) {
          await conn.execute(
            `INSERT IGNORE INTO user_wallets
              (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
               membership_tier, membership_expires_at, status, suspend_reason, updated_at)
             VALUES (?,?,0,0,0,?,NULL,'active',NULL,?)`,
            [accountId, settings.registerBonusCredits, normalizeTier(aRows[0].membership_tier), nowIso]
          );
        }
        const cur = wRows[0] || {
          membership_tier: aRows[0].membership_tier,
          membership_expires_at: null,
          status: 'active',
          suspend_reason: null,
        };
        const nextTier = body.membershipTier ? normalizeTier(body.membershipTier) : normalizeTier(cur.membership_tier);
        let nextExp = nextExpInput !== undefined ? nextExpInput : cur.membership_expires_at;
        if (nextTier === 'free') nextExp = null;
        const nextStatus = body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : cur.status;
        const nextReason = nextStatus === 'active' ? null : body.suspendReason?.trim() || cur.suspend_reason || '管理员批量限制使用';

        await conn.execute(
          `UPDATE user_wallets SET membership_tier=?, membership_expires_at=?, status=?, suspend_reason=?, updated_at=? WHERE account_id=?`,
          [nextTier, nextExp, nextStatus, nextReason, nowIso, accountId]
        );
        await conn.execute('UPDATE accounts SET membership_tier=? WHERE id=?', [nextTier, accountId]);
        updated++;
      }
    });

    return this.ok({ affected: updated });
  }

  @Post('/batchAdjustCredits', { summary: '批量给勾选账号赠扣积分' })
  async batchAdjustCredits(@Body() body: { accountIds?: string[]; delta?: number; remark?: string }) {
    const accountIds = Array.isArray(body.accountIds)
      ? [...new Set(body.accountIds.map(v => String(v || '').trim()).filter(Boolean))]
      : [];
    if (!accountIds.length) throw new CoolCommException('请先勾选要调账的账号');
    if (accountIds.length > 100) throw new CoolCommException('单次批量调账最多支持 100 个账号');
    const delta = Math.trunc(Number(body.delta));
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10_000_000) {
      throw new CoolCommException('调账积分需为非 0 整数且绝对值不超过 10,000,000');
    }
    const remark = String(body.remark || '').trim().slice(0, 200);
    if (!remark) throw new CoolCommException('请填写批量调账原因');

    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();
    const settings = await this.bizDb.getCommercialSettings().catch(() => ({ registerBonusCredits: 300 }));
    let affected = 0;

    await this.bizDb.transaction(async conn => {
      for (const accountId of accountIds) {
        const [aRows] = await conn.execute<any[]>('SELECT id, membership_tier FROM accounts WHERE id = ?', [accountId]);
        if (!aRows.length) continue;
        const [wRows] = await conn.execute<any[]>(
          'SELECT balance_credits FROM user_wallets WHERE account_id = ? FOR UPDATE',
          [accountId]
        );
        let curBal: number;
        if (!wRows.length) {
          curBal = settings.registerBonusCredits;
          await conn.execute(
            `INSERT IGNORE INTO user_wallets
              (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
               membership_tier, membership_expires_at, status, suspend_reason, updated_at)
             VALUES (?,?,0,0,0,?,NULL,'active',NULL,?)`,
            [accountId, curBal, normalizeTier(aRows[0].membership_tier), nowIso]
          );
        } else {
          curBal = Number(wRows[0].balance_credits) || 0;
        }
        const nextBal = curBal + delta;
        if (nextBal < 0) {
          throw new CoolCommException(`账号 ${accountId} 当前余额 ${curBal} 不足以扣减 ${Math.abs(delta)} 积分`);
        }
        await conn.execute('UPDATE user_wallets SET balance_credits=?, updated_at=? WHERE account_id=?', [
          nextBal,
          nowIso,
          accountId,
        ]);
        await conn.execute(
          `INSERT INTO credit_ledger
            (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            randomUUID(),
            accountId,
            'admin_adjust',
            delta,
            nextBal,
            'admin_batch_adjust',
            operator,
            JSON.stringify({ operator, batch: true }),
            remark,
            nowIso,
          ]
        );
        affected++;
      }
    });

    return this.ok({ affected, delta });
  }
}
