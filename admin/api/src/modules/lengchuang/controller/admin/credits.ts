import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { LengchuangBusinessDbService } from '../../service/business-db';

@CoolController()
export class AdminLengchuangCreditsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/page', { summary: '全站积分账本分页查询' })
  async page(@Body() body: { page?: number; size?: number; kind?: string; keyWord?: string } = {}) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 25)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];
    if (body.kind) {
      where.push('l.kind = ?');
      params.push(body.kind);
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(a.email LIKE ? OR l.remark LIKE ? OR l.ref_id LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM credit_ledger l LEFT JOIN accounts a ON a.id = l.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT l.id, l.account_id AS accountId, a.email AS accountEmail, l.kind,
                l.delta_credits AS deltaCredits, l.balance_after AS balanceAfter,
                l.ref_type AS refType, l.ref_id AS refId, l.detail_json AS detailJson,
                l.remark, l.created_at AS createdAt
           FROM credit_ledger l
           LEFT JOIN accounts a ON a.id = l.account_id
           ${whereSql}
          ORDER BY l.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({
      list: rows.map(r => ({ ...r, deltaCredits: Number(r.deltaCredits) || 0, balanceAfter: Number(r.balanceAfter) || 0 })),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/adjust', { summary: '管理员手工赠扣积分（带审计原因）' })
  async adjust(@Body() body: { accountIdOrEmail: string; deltaCredits: number; remark: string }) {
    const target = String(body.accountIdOrEmail || '').trim();
    const delta = Math.trunc(Number(body.deltaCredits));
    const remark = String(body.remark || '').trim();
    if (!target) throw new CoolCommException('请填写目标账号 ID 或邮箱');
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10_000_000) {
      throw new CoolCommException('调账积分需为非零整数');
    }
    if (!remark) throw new CoolCommException('请填写调账原因（必填）');

    const account = await this.bizDb.first<{ id: string; email: string }>(
      'SELECT id, email FROM accounts WHERE id = ? OR email = ? LIMIT 1',
      [target, target.toLowerCase()]
    );
    if (!account) throw new CoolCommException(`未找到账号：${target}`);

    const operator = (this.ctx as any).admin?.username || 'admin';
    const res = await this.bizDb.transaction(conn =>
      this.bizDb.applyBenefitGrantTx(conn, {
        accountId: account.id,
        kind: 'admin_adjust',
        grantCredits: delta,
        refType: 'admin',
        refId: `${operator}:${Date.now()}`,
        remark: `[${operator}] ${remark}`,
        detail: { operator, reason: remark },
      })
    );

    return this.ok({ accountId: account.id, email: account.email, deltaCredits: delta, balanceAfter: res.balanceAfter });
  }
}
