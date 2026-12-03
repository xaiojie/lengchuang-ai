import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService } from '../../service/business-db';

@CoolController()
export class AdminLengchuangPlazaController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/page', { summary: '应用广场列表管理' })
  async page(
    @Body()
    body: {
      page?: number;
      size?: number;
      status?: string;
      category?: string;
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.status?.trim()) {
      where.push('pa.status = ?');
      params.push(body.status.trim());
    }
    if (body.category?.trim()) {
      where.push('pa.category = ?');
      params.push(body.category.trim());
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(pa.title LIKE ? OR pa.summary LIKE ? OR a.email LIKE ? OR a.display_name LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, summaryRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM plaza_apps pa LEFT JOIN accounts a ON a.id = pa.account_id ${whereSql}`,
        params
      ),
      this.bizDb.first<any>(
        `SELECT SUM(CASE WHEN status = 'listed' THEN 1 ELSE 0 END) AS listedCount,
                COALESCE(SUM(purchase_count), 0) AS totalPurchases,
                COALESCE(SUM(total_revenue_fen), 0) AS totalRevenueFen
           FROM plaza_apps`
      ),
      this.bizDb.query<any>(
        `SELECT pa.project_id AS projectId, pa.account_id AS accountId,
                a.email AS creatorEmail, a.display_name AS creatorName,
                pa.title, pa.summary, pa.category, pa.app_kind AS appKind,
                pa.price_fen AS priceFen, pa.status, pa.featured,
                pa.purchase_count AS purchaseCount, pa.total_revenue_fen AS totalRevenueFen,
                pa.created_at AS createdAt, pa.updated_at AS updatedAt
           FROM plaza_apps pa
           LEFT JOIN accounts a ON a.id = pa.account_id
           ${whereSql}
          ORDER BY pa.featured DESC, pa.updated_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        priceFen: Number(r.priceFen) || 0,
        featured: Boolean(r.featured),
        purchaseCount: Number(r.purchaseCount) || 0,
        totalRevenueFen: Number(r.totalRevenueFen) || 0,
      })),
      summary: {
        listedCount: Number(summaryRow?.listedCount) || 0,
        totalPurchases: Number(summaryRow?.totalPurchases) || 0,
        totalRevenueFen: Number(summaryRow?.totalRevenueFen) || 0,
      },
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/update', { summary: '调整广场应用上架状态/精选/定价' })
  async updateApp(
    @Body()
    body: {
      projectId: string;
      status?: 'listed' | 'unlisted' | 'removed';
      featured?: boolean;
      category?: string;
      priceFen?: number;
    }
  ) {
    const projectId = String(body.projectId || '').trim();
    if (!projectId) throw new CoolCommException('缺少应用 projectId');

    const row = await this.bizDb.first<any>('SELECT * FROM plaza_apps WHERE project_id = ?', [projectId]);
    if (!row) throw new CoolCommException('未找到该广场应用');

    const nextStatus =
      body.status === 'listed' || body.status === 'unlisted' || body.status === 'removed' ? body.status : row.status;
    const nextFeatured = typeof body.featured === 'boolean' ? (body.featured ? 1 : 0) : Number(row.featured) ? 1 : 0;
    const nextCategory = body.category?.trim() ? body.category.trim().slice(0, 64) : row.category;
    const nextPriceFen =
      typeof body.priceFen === 'number' && Number.isFinite(body.priceFen) && body.priceFen >= 0
        ? Math.trunc(body.priceFen)
        : Number(row.price_fen) || 0;

    await this.bizDb.execute(
      `UPDATE plaza_apps SET status = ?, featured = ?, category = ?, price_fen = ?, updated_at = ? WHERE project_id = ?`,
      [nextStatus, nextFeatured, nextCategory, nextPriceFen, new Date().toISOString(), projectId]
    );

    return this.ok({ projectId, status: nextStatus, featured: Boolean(nextFeatured), priceFen: nextPriceFen });
  }
}
