import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService, normalizeTier, resolveEffectiveTier } from '../../service/business-db';

@CoolController()
export class AdminLengchuangAccountsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/page', { summary: '商业化账号列表（含会员、余额、消费与封禁状态）' })
  async page(@Body() body: { page?: number; size?: number; tier?: string; status?: string; keyWord?: string } = {}) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];
    if (body.tier) {
      where.push('COALESCE(w.membership_tier, a.membership_tier) = ?');
      params.push(body.tier);
    }
    if (body.status) {
      where.push("COALESCE(w.status, 'active') = ?");
      params.push(body.status);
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
        `SELECT a.id, a.email, a.display_name AS displayName, a.created_at AS createdAt,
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
        return {
          ...r,
          membershipTier: tier,
          effectiveTier: resolveEffectiveTier(tier, r.membershipExpiresAt, nowMs),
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
    });

    return this.ok({ accountId });
  }
}
