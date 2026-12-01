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
  async jobs(@Body() body: { page?: number; size?: number; keyWord?: string }) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const q = body.keyWord?.trim() || '';
    const like = `%${q}%`;
    const whereSql = q ? 'WHERE j.id LIKE ? OR p.title LIKE ? OR a.email LIKE ? OR j.status = ?' : '';
    const params = q ? [like, like, like, q] : [];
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
