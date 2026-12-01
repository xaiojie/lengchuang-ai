import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { randomBytes } from 'node:crypto';
import { LengchuangBusinessDbService, normalizeTier } from '../../service/business-db';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode(prefix: string): string {
  const bytes = randomBytes(12);
  let s = '';
  for (let i = 0; i < 12; i++) {
    s += ALPHABET[bytes[i] % ALPHABET.length];
    if (i === 3 || i === 7) s += '-';
  }
  return `${prefix || 'LC'}-${s}`;
}

@CoolController()
export class AdminLengchuangRedemptionController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/page', { summary: '兑换码分页列表' })
  async page(@Body() body: { page?: number; size?: number; status?: string; keyWord?: string } = {}) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];
    if (body.status) {
      where.push('r.status = ?');
      params.push(body.status);
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(r.code LIKE ? OR r.batch_note LIKE ? OR a.email LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM redemption_codes r LEFT JOIN accounts a ON a.id = r.used_by_account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT r.code, r.plan_id AS planId, r.grant_credits AS grantCredits,
                r.membership_tier AS membershipTier, r.duration_days AS durationDays,
                r.status, r.used_by_account_id AS usedByAccountId, a.email AS usedByEmail,
                r.used_at AS usedAt, r.expires_at AS expiresAt, r.batch_note AS batchNote,
                r.created_at AS createdAt
           FROM redemption_codes r
           LEFT JOIN accounts a ON a.id = r.used_by_account_id
           ${whereSql}
          ORDER BY r.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({
      list: rows.map(r => ({ ...r, grantCredits: Number(r.grantCredits) || 0, durationDays: Number(r.durationDays) || 0 })),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/generate', { summary: '批量生成兑换码' })
  async generate(@Body() body: any) {
    const count = Math.trunc(Number(body.count ?? 1));
    if (!Number.isFinite(count) || count < 1 || count > 200) {
      throw new CoolCommException('单次生成数量需为 1-200 个');
    }
    const prefix = String(body.prefix || 'LC').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'LC';
    const planId = body.planId ? String(body.planId).trim() : null;
    const grantCredits = Math.max(0, Math.trunc(Number(body.grantCredits) || 0));
    const membershipTier = body.membershipTier === 'vip' || body.membershipTier === 'pro' ? normalizeTier(body.membershipTier) : null;
    const durationDays = Math.max(0, Math.trunc(Number(body.durationDays) || 0));

    if (grantCredits <= 0 && (!membershipTier || durationDays <= 0)) {
      throw new CoolCommException('请至少配置赠送积分或会员等级+有效天数');
    }

    let expiresAt: string | null = null;
    if (body.expiresAt) {
      const ts = Date.parse(String(body.expiresAt));
      if (!Number.isFinite(ts) || ts <= Date.now()) throw new CoolCommException('过期时间必须为未来日期');
      expiresAt = new Date(ts).toISOString();
    }

    const operator = (this.ctx as any).admin?.username || 'admin';
    const batchNote = String(body.batchNote || `管理员 ${operator} 批量生成`).trim().slice(0, 128);
    const nowIso = new Date().toISOString();

    const codes: string[] = [];
    await this.bizDb.transaction(async conn => {
      for (let i = 0; i < count; i++) {
        const code = makeCode(prefix);
        await conn.execute(
          `INSERT INTO redemption_codes
            (code, plan_id, grant_credits, membership_tier, duration_days, status,
             used_by_account_id, used_at, expires_at, batch_note, created_at)
           VALUES (?,?,?,?,?,'active',NULL,NULL,?,?,?)`,
          [code, planId, grantCredits, membershipTier, durationDays, expiresAt, batchNote, nowIso]
        );
        codes.push(code);
      }
    });

    return this.ok({ count: codes.length, codes });
  }

  @Post('/toggle', { summary: '启用或停用未使用兑换码' })
  async toggle(@Body() body: { code: string; status: 'active' | 'disabled' }) {
    const code = String(body.code || '').trim().toUpperCase();
    const status = body.status === 'disabled' ? 'disabled' : 'active';
    const res = await this.bizDb.execute(
      "UPDATE redemption_codes SET status=? WHERE code=? AND status <> 'used'",
      [status, code]
    );
    if (res.affectedRows === 0) throw new CoolCommException('兑换码不存在或已被核销');
    return this.ok({ code, status });
  }

  @Post('/batchToggle', { summary: '批量启用或停用未核销兑换码' })
  async batchToggle(@Body() body: { codes?: string[]; status?: 'active' | 'disabled' }) {
    const codes = Array.isArray(body.codes)
      ? [...new Set(body.codes.map(v => String(v || '').trim().toUpperCase()).filter(Boolean))]
      : [];
    if (!codes.length) throw new CoolCommException('请先勾选要操作的兑换码');
    const status = body.status === 'disabled' ? 'disabled' : 'active';
    const ph = codes.map(() => '?').join(',');
    const res = await this.bizDb.execute(
      `UPDATE redemption_codes SET status=? WHERE code IN (${ph}) AND status <> 'used'`,
      [status, ...codes]
    );
    return this.ok({ affected: res.affectedRows, status });
  }
}
