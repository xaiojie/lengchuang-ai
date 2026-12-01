import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService } from '../../service/business-db';

@CoolController()
export class AdminLengchuangBusinessController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/projects', { summary: '项目列表' })
  async projects(@Body() body: { page?: number; size?: number; keyWord?: string }) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const q = body.keyWord?.trim() || '';
    const like = `%${q}%`;
    const whereSql = q ? 'WHERE p.title LIKE ? OR p.id LIKE ? OR a.email LIKE ?' : '';
    const params = q ? [like, like, like] : [];
    const [cnt, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM projects p LEFT JOIN owners o ON o.id=p.owner_id LEFT JOIN accounts a ON a.id=o.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT p.id, p.title, p.provider, p.model, p.created_at AS createdAt, p.updated_at AS updatedAt,
                a.email AS ownerEmail,
                (SELECT vb.runtime FROM versions v JOIN version_bundles vb ON vb.version_id=v.id WHERE v.project_id=p.id ORDER BY v.seq DESC LIMIT 1) AS runtime,
                (SELECT pub.published_at FROM publications pub WHERE pub.project_id=p.id) AS publishedAt
           FROM projects p
           LEFT JOIN owners o ON o.id=p.owner_id
           LEFT JOIN accounts a ON a.id=o.account_id
           ${whereSql}
          ORDER BY p.updated_at DESC LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({ list: rows, pagination: { page, size, total: Number(cnt?.total ?? 0) } });
  }

  @Post('/jobs', { summary: '生成任务列表' })
  async jobs(@Body() body: { page?: number; size?: number; keyWord?: string; statuses?: string[] }) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];
    const q = body.keyWord?.trim() || '';
    if (q) {
      const like = `%${q}%`;
      where.push('(j.id LIKE ? OR p.title LIKE ? OR a.email LIKE ? OR j.status = ?)');
      params.push(like, like, like, q);
    }
    const statuses = Array.isArray(body.statuses) ? body.statuses.map(s => String(s).trim()).filter(Boolean) : [];
    if (statuses.length) {
      where.push(`j.status IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [cnt, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM jobs j LEFT JOIN projects p ON p.id=j.project_id LEFT JOIN owners o ON o.id=p.owner_id LEFT JOIN accounts a ON a.id=o.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT j.id, j.project_id AS projectId, p.title AS projectTitle, a.email AS ownerEmail,
                j.provider, j.model, j.reasoning_effort AS reasoningEffort, j.status,
                j.created_at AS createdAt, j.updated_at AS updatedAt
           FROM jobs j
           LEFT JOIN projects p ON p.id=j.project_id
           LEFT JOIN owners o ON o.id=p.owner_id
           LEFT JOIN accounts a ON a.id=o.account_id
           ${whereSql}
          ORDER BY j.seq DESC LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({ list: rows, pagination: { page, size, total: Number(cnt?.total ?? 0) } });
  }

  @Post('/batchCancelJobs', { summary: '批量终止排队或执行中的异常任务' })
  async batchCancelJobs(@Body() body: { ids?: string[] }) {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(v => String(v || '').trim()).filter(Boolean))] : [];
    if (!ids.length) throw new CoolCommException('请先勾选要终止的任务');
    const ph = ids.map(() => '?').join(',');
    const nowIso = new Date().toISOString();
    const res = await this.bizDb.execute(
      `UPDATE jobs SET status='cancelled', detail='管理员后台批量终止任务', updated_at=? WHERE id IN (${ph}) AND status IN ('queued','running','cancelling')`,
      [nowIso, ...ids]
    );
    return this.ok({ affected: res.affectedRows });
  }

  @Post('/publications', { summary: '公开作品列表' })
  async publications(@Body() body: { page?: number; size?: number; keyWord?: string }) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const q = body.keyWord?.trim() || '';
    const like = `%${q}%`;
    const whereSql = q ? 'WHERE p.title LIKE ? OR pub.project_id LIKE ? OR a.email LIKE ?' : '';
    const params = q ? [like, like, like] : [];
    const [cnt, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM publications pub JOIN projects p ON p.id=pub.project_id LEFT JOIN owners o ON o.id=p.owner_id LEFT JOIN accounts a ON a.id=o.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT pub.project_id AS projectId, pub.version_id AS versionId, pub.published_at AS publishedAt,
                p.title AS projectTitle, a.email AS ownerEmail, COALESCE(vb.runtime, 'html') AS runtime
           FROM publications pub
           JOIN projects p ON p.id=pub.project_id
           LEFT JOIN owners o ON o.id=p.owner_id
           LEFT JOIN accounts a ON a.id=o.account_id
           LEFT JOIN version_bundles vb ON vb.version_id=pub.version_id
           ${whereSql}
          ORDER BY pub.published_at DESC LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({ list: rows, pagination: { page, size, total: Number(cnt?.total ?? 0) } });
  }

  @Post('/unpublish', { summary: '下架公开作品' })
  async unpublish(@Body('projectId') projectId: string) {
    const id = String(projectId || '').trim();
    if (!id) throw new CoolCommException('缺少项目 ID');
    await this.bizDb.execute('DELETE FROM publications WHERE project_id = ?', [id]);
    return this.ok({ projectId: id });
  }

  @Post('/usage', { summary: '模型用量与商业成本明细' })
  async usage(@Body() body: { page?: number; size?: number; keyWord?: string }) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 25)));
    const offset = (page - 1) * size;
    const q = body.keyWord?.trim() || '';
    const like = `%${q}%`;
    const whereSql = q ? 'WHERE u.model LIKE ? OR p.title LIKE ? OR a.email LIKE ?' : '';
    const params = q ? [like, like, like] : [];
    const [cnt, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total FROM model_usage u LEFT JOIN projects p ON p.id=u.project_id LEFT JOIN owners o ON o.id=p.owner_id LEFT JOIN accounts a ON a.id=o.account_id ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT u.id, u.project_id AS projectId, p.title AS projectTitle, a.email AS ownerEmail,
                u.provider, u.model, u.status, u.input_tokens AS inputTokens, u.output_tokens AS outputTokens,
                u.cache_read_tokens AS cacheReadTokens,
                CAST(COALESCE(u.official_cost_cny, u.cost_cny) AS CHAR) AS officialCostCny,
                CAST(COALESCE(u.billed_cost_cny, u.cost_cny) AS CHAR) AS billedCostCny,
                u.billed_credits AS billedCredits,
                CAST(u.billing_multiplier AS CHAR) AS billingMultiplier,
                u.created_at AS createdAt
           FROM model_usage u
           LEFT JOIN projects p ON p.id=u.project_id
           LEFT JOIN owners o ON o.id=p.owner_id
           LEFT JOIN accounts a ON a.id=o.account_id
           ${whereSql}
          ORDER BY u.created_at DESC LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);
    return this.ok({ list: rows, pagination: { page, size, total: Number(cnt?.total ?? 0) } });
  }
}
