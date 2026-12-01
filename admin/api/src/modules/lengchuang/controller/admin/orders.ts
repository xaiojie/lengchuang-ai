import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { LengchuangBusinessDbService, normalizeTier } from '../../service/business-db';

@CoolController()
export class AdminLengchuangOrdersController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/page', { summary: '支付订单分页查询' })
  async page(@Body() body: { page?: number; size?: number; status?: string; channel?: string; keyWord?: string } = {}) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.status) {
      where.push('o.status = ?');
      params.push(body.status);
    }
    if (body.channel) {
      where.push('o.channel = ?');
      params.push(body.channel);
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(o.order_no LIKE ? OR o.trade_no LIKE ? OR a.email LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM payment_orders o LEFT JOIN accounts a ON a.id = o.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT o.order_no AS orderNo, o.trade_no AS tradeNo, o.account_id AS accountId,
                a.email AS accountEmail, o.plan_id AS planId, o.plan_snapshot_json AS planSnapshotJson,
                o.amount_fen AS amountFen, o.paid_fen AS paidFen, o.channel, o.status,
                o.paid_at AS paidAt, o.expires_at AS expiresAt, o.raw_notify_json AS rawNotifyJson,
                o.created_at AS createdAt
           FROM payment_orders o
           LEFT JOIN accounts a ON a.id = o.account_id
           ${whereSql}
          ORDER BY o.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => {
        let planName = r.planId;
        try {
          const snap = JSON.parse(r.planSnapshotJson);
          if (snap?.name) planName = snap.name;
        } catch {}
        return { ...r, planName, amountFen: Number(r.amountFen) || 0, paidFen: Number(r.paidFen) || 0 };
      }),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/manualSettle', { summary: '人工确认收款并补发权益' })
  async manualSettle(@Body() body: { orderNo: string; tradeNo?: string; reason?: string }) {
    const orderNo = String(body.orderNo || '').trim();
    if (!orderNo) throw new CoolCommException('缺少订单号');
    const operator = (this.ctx as any).admin?.username || 'admin';

    await this.bizDb.transaction(async conn => {
      const [rows] = await conn.execute<any[]>(
        `SELECT order_no AS orderNo, account_id AS accountId, plan_id AS planId,
                plan_snapshot_json AS planSnapshotJson, amount_fen AS amountFen, status
           FROM payment_orders WHERE order_no = ? FOR UPDATE`,
        [orderNo]
      );
      const order = rows[0];
      if (!order) throw new CoolCommException('未找到该订单');
      if (order.status === 'paid') return;
      if (order.status !== 'pending') throw new CoolCommException(`订单状态为 ${order.status}，无法补单`);

      const nowIso = new Date().toISOString();
      const tradeNo = body.tradeNo?.trim() || `MANUAL:${operator}:${Date.now()}`;
      await conn.execute(
        `UPDATE payment_orders SET status='paid', trade_no=?, paid_fen=?, paid_at=?, raw_notify_json=? WHERE order_no=?`,
        [tradeNo, Number(order.amountFen), nowIso, JSON.stringify({ operator, reason: body.reason || '后台人工确认收款' }), orderNo]
      );

      let snap: any = {};
      try {
        snap = JSON.parse(order.planSnapshotJson);
      } catch {}
      const tier = snap.kind === 'subscription' && snap.tier && snap.tier !== 'free' ? normalizeTier(snap.tier) : null;
      await this.bizDb.applyBenefitGrantTx(conn, {
        accountId: order.accountId,
        kind: snap.kind === 'subscription' ? 'subscription_grant' : 'recharge',
        grantCredits: Math.max(0, Math.trunc(Number(snap.grantCredits) || 0)),
        paidFen: Number(order.amountFen),
        membershipTier: tier,
        durationDays: Number(snap.durationDays) || 0,
        refType: 'order',
        refId: orderNo,
        remark: `[${operator}] 人工确认入账：${snap.name || order.planId}`,
        detail: { operator, tradeNo, reason: body.reason || '后台人工确认收款' },
      });
    });

    return this.ok({ orderNo, status: 'paid' });
  }

  @Post('/refund', { summary: '标记订单退款并回收积分' })
  async refund(@Body() body: { orderNo: string; reason: string }) {
    const orderNo = String(body.orderNo || '').trim();
    const reason = String(body.reason || '').trim();
    if (!orderNo) throw new CoolCommException('缺少订单号');
    if (!reason) throw new CoolCommException('请填写退款原因');
    const operator = (this.ctx as any).admin?.username || 'admin';

    await this.bizDb.transaction(async conn => {
      const [rows] = await conn.execute<any[]>(
        `SELECT order_no AS orderNo, account_id AS accountId, plan_snapshot_json AS planSnapshotJson, status
           FROM payment_orders WHERE order_no = ? FOR UPDATE`,
        [orderNo]
      );
      const order = rows[0];
      if (!order) throw new CoolCommException('未找到该订单');
      if (order.status !== 'paid') throw new CoolCommException('仅已支付订单可标记退款');

      await conn.execute("UPDATE payment_orders SET status='refunded' WHERE order_no=?", [orderNo]);
      let grantCredits = 0;
      try {
        grantCredits = Math.max(0, Math.trunc(Number(JSON.parse(order.planSnapshotJson)?.grantCredits) || 0));
      } catch {}

      if (grantCredits > 0) {
        await this.bizDb.applyBenefitGrantTx(conn, {
          accountId: order.accountId,
          kind: 'refund',
          grantCredits: -grantCredits,
          refType: 'order',
          refId: orderNo,
          remark: `[${operator}] 订单退款回收积分：${reason}`,
          detail: { operator, orderNo, reason, reclaimedCredits: grantCredits },
        });
      }
    });

    return this.ok({ orderNo, status: 'refunded' });
  }
}
