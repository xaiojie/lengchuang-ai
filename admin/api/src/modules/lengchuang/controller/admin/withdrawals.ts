import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { randomUUID } from 'node:crypto';
import { LengchuangBusinessDbService } from '../../service/business-db';

@CoolController()
export class AdminLengchuangWithdrawalsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/page', { summary: '创作者提现申请列表（人工转账审核）' })
  async page(
    @Body()
    body: {
      page?: number;
      size?: number;
      status?: string;
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.status?.trim()) {
      where.push('w.status = ?');
      params.push(body.status.trim());
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(w.withdrawal_no LIKE ? OR w.payout_account LIKE ? OR w.payout_name LIKE ? OR a.email LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, summaryRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM creator_withdrawals w LEFT JOIN accounts a ON a.id = w.account_id ${whereSql}`,
        params
      ),
      this.bizDb.first<any>(
        `SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingCount,
                COALESCE(SUM(CASE WHEN status = 'pending' THEN gross_amount_fen ELSE 0 END), 0) AS pendingGrossFen,
                COALESCE(SUM(CASE WHEN status = 'pending' THEN net_payout_fen ELSE 0 END), 0) AS pendingNetFen,
                COALESCE(SUM(CASE WHEN status = 'paid' THEN net_payout_fen ELSE 0 END), 0) AS paidNetFen,
                COALESCE(SUM(CASE WHEN status = 'paid' THEN platform_fee_fen ELSE 0 END), 0) AS totalFeeFen
           FROM creator_withdrawals`
      ),
      this.bizDb.query<any>(
        `SELECT w.id, w.withdrawal_no AS withdrawalNo, w.account_id AS accountId,
                a.email AS creatorEmail, a.display_name AS creatorName,
                w.gross_amount_fen AS grossAmountFen,
                w.platform_fee_fen AS platformFeeFen,
                w.net_payout_fen AS netPayoutFen,
                w.payout_method AS payoutMethod,
                w.payout_account AS payoutAccount,
                w.payout_name AS payoutName,
                w.payout_extra AS payoutExtra,
                w.status, w.admin_remark AS adminRemark,
                w.processed_by AS processedBy, w.processed_at AS processedAt,
                w.created_at AS createdAt
           FROM creator_withdrawals w
           LEFT JOIN accounts a ON a.id = w.account_id
           ${whereSql}
          ORDER BY FIELD(w.status, 'pending', 'paid', 'rejected'), w.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        grossAmountFen: Number(r.grossAmountFen) || 0,
        platformFeeFen: Number(r.platformFeeFen) || 0,
        netPayoutFen: Number(r.netPayoutFen) || 0,
      })),
      summary: {
        pendingCount: Number(summaryRow?.pendingCount) || 0,
        pendingGrossFen: Number(summaryRow?.pendingGrossFen) || 0,
        pendingNetFen: Number(summaryRow?.pendingNetFen) || 0,
        paidNetFen: Number(summaryRow?.paidNetFen) || 0,
        totalFeeFen: Number(summaryRow?.totalFeeFen) || 0,
      },
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/markPaid', { summary: '标记提现已人工打款完成' })
  async markPaid(@Body() body: { id: string; adminRemark?: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少提现申请 ID');
    const remark = String(body.adminRemark || '').trim().slice(0, 255) || '人工转账完成';
    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();

    await this.bizDb.transaction(async conn => {
      const [rows] = await conn.execute<any[]>('SELECT * FROM creator_withdrawals WHERE id = ? FOR UPDATE', [id]);
      const wd = rows[0];
      if (!wd) throw new CoolCommException('未找到该提现申请');
      if (wd.status !== 'pending') {
        throw new CoolCommException(`该提现单当前状态为 ${wd.status}，无法重复标记打款`);
      }

      const gross = Number(wd.gross_amount_fen) || 0;
      const fee = Number(wd.platform_fee_fen) || 0;
      const net = Number(wd.net_payout_fen) || 0;

      await conn.execute(
        `UPDATE creator_withdrawals
            SET status = 'paid', admin_remark = ?, processed_by = ?, processed_at = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'`,
        [remark, operator, nowIso, nowIso, id]
      );

      const [accRows] = await conn.execute<any[]>(
        'SELECT balance_fen FROM creator_cash_accounts WHERE account_id = ? FOR UPDATE',
        [wd.account_id]
      );
      const curBal = Number(accRows[0]?.balance_fen) || 0;

      await conn.execute(
        `UPDATE creator_cash_accounts
            SET frozen_fen = GREATEST(0, frozen_fen - ?),
                total_withdrawn_fen = total_withdrawn_fen + ?,
                total_platform_fee_fen = total_platform_fee_fen + ?,
                updated_at = ?
          WHERE account_id = ?`,
        [gross, gross, fee, nowIso, wd.account_id]
      );

      await conn.execute(
        `INSERT INTO creator_cash_ledger
          (id, account_id, kind, delta_fen, balance_after_fen, ref_type, ref_id, remark, created_at)
         VALUES (?, ?, 'withdraw_paid', 0, ?, 'withdrawal', ?, ?, ?)`,
        [
          randomUUID(),
          wd.account_id,
          curBal,
          wd.withdrawal_no,
          `人工打款已完成：实转 ¥${(net / 100).toFixed(2)}（20%平台费 ¥${(fee / 100).toFixed(2)}）· ${remark}`,
          nowIso,
        ]
      );
    });

    return this.ok({ id, status: 'paid' });
  }

  @Post('/reject', { summary: '驳回提现申请并退回创作者资金余额' })
  async reject(@Body() body: { id: string; adminRemark?: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少提现申请 ID');
    const remark = String(body.adminRemark || '').trim().slice(0, 255);
    if (!remark) throw new CoolCommException('请填写驳回原因');
    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();

    await this.bizDb.transaction(async conn => {
      const [rows] = await conn.execute<any[]>('SELECT * FROM creator_withdrawals WHERE id = ? FOR UPDATE', [id]);
      const wd = rows[0];
      if (!wd) throw new CoolCommException('未找到该提现申请');
      if (wd.status !== 'pending') {
        throw new CoolCommException(`该提现单当前状态为 ${wd.status}，无法驳回`);
      }

      const gross = Number(wd.gross_amount_fen) || 0;

      await conn.execute(
        `UPDATE creator_withdrawals
            SET status = 'rejected', admin_remark = ?, processed_by = ?, processed_at = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'`,
        [remark, operator, nowIso, nowIso, id]
      );

      const [accRows] = await conn.execute<any[]>(
        'SELECT balance_fen FROM creator_cash_accounts WHERE account_id = ? FOR UPDATE',
        [wd.account_id]
      );
      const nextBal = (Number(accRows[0]?.balance_fen) || 0) + gross;

      await conn.execute(
        `UPDATE creator_cash_accounts
            SET frozen_fen = GREATEST(0, frozen_fen - ?),
                balance_fen = ?,
                updated_at = ?
          WHERE account_id = ?`,
        [gross, nextBal, nowIso, wd.account_id]
      );

      await conn.execute(
        `INSERT INTO creator_cash_ledger
          (id, account_id, kind, delta_fen, balance_after_fen, ref_type, ref_id, remark, created_at)
         VALUES (?, ?, 'withdraw_refund', ?, ?, 'withdrawal', ?, ?, ?)`,
        [
          randomUUID(),
          wd.account_id,
          gross,
          nextBal,
          wd.withdrawal_no,
          `提现驳回退回余额 ¥${(gross / 100).toFixed(2)}：${remark}`,
          nowIso,
        ]
      );
    });

    return this.ok({ id, status: 'rejected' });
  }
}
