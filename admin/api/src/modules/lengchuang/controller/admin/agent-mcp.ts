import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService } from '../../service/business-db';

function parseJsonArray(raw: unknown): string[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(x => String(x || '')) : [];
  } catch {
    return [];
  }
}

@CoolController()
export class AdminLengchuangAgentMcpController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/tokensPage', { summary: 'MCP 协同令牌列表与风控审计' })
  async tokensPage(
    @Body()
    body: {
      page?: number;
      size?: number;
      status?: 'active' | 'revoked' | '';
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.status === 'active') {
      where.push('t.revoked_at IS NULL');
    } else if (body.status === 'revoked') {
      where.push('t.revoked_at IS NOT NULL');
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(t.label LIKE ? OR t.token_prefix LIKE ? OR a.email LIKE ? OR a.display_name LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, tokenStats, memStats, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM agent_mcp_tokens t
           LEFT JOIN accounts a ON a.id = t.account_id
           ${whereSql}`,
        params
      ),
      this.bizDb.first<any>(
        `SELECT COUNT(*) AS totalTokens,
                SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END) AS activeTokens
           FROM agent_mcp_tokens`
      ),
      this.bizDb.first<any>(
        `SELECT COUNT(*) AS totalEntries,
                COUNT(DISTINCT owner_id) AS activeOwners
           FROM agent_memory_entries`
      ),
      this.bizDb.query<any>(
        `SELECT t.id, t.owner_id AS ownerId, t.account_id AS accountId,
                a.email AS accountEmail, a.display_name AS accountName,
                t.label, t.token_prefix AS tokenPrefix,
                t.last_used_at AS lastUsedAt, t.revoked_at AS revokedAt, t.created_at AS createdAt
           FROM agent_mcp_tokens t
           LEFT JOIN accounts a ON a.id = t.account_id
           ${whereSql}
          ORDER BY t.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        revoked: Boolean(r.revokedAt),
      })),
      summary: {
        totalTokens: Number(tokenStats?.totalTokens) || 0,
        activeTokens: Number(tokenStats?.activeTokens) || 0,
        totalEntries: Number(memStats?.totalEntries) || 0,
        activeOwners: Number(memStats?.activeOwners) || 0,
      },
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/revokeToken', { summary: '强制吊销 MCP 令牌' })
  async revokeToken(@Body() body: { id: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少令牌 ID');
    await this.bizDb.execute('UPDATE agent_mcp_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [
      new Date().toISOString(),
      id,
    ]);
    return this.ok({ revoked: true, id });
  }

  @Post('/entriesPage', { summary: '跨 Agent 共享记忆动态审计' })
  async entriesPage(
    @Body()
    body: {
      page?: number;
      size?: number;
      agentSource?: string;
      kind?: string;
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.agentSource?.trim()) {
      where.push('m.agent_source = ?');
      params.push(body.agentSource.trim());
    }
    if (body.kind?.trim()) {
      where.push('m.kind = ?');
      params.push(body.kind.trim());
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(m.title LIKE ? OR m.project_name LIKE ? OR m.content LIKE ? OR a.email LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM agent_memory_entries m
           LEFT JOIN accounts a ON a.id = m.account_id
           ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT m.id, m.owner_id AS ownerId, m.account_id AS accountId,
                a.email AS accountEmail, a.display_name AS accountName,
                m.project_id AS projectId, m.project_name AS projectName,
                m.agent_source AS agentSource, m.kind, m.title,
                LEFT(m.content, 1200) AS content,
                m.files_json AS filesJson, m.tags_json AS tagsJson, m.created_at AS createdAt
           FROM agent_memory_entries m
           LEFT JOIN accounts a ON a.id = m.account_id
           ${whereSql}
          ORDER BY m.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        files: parseJsonArray(r.filesJson),
        tags: parseJsonArray(r.tagsJson),
      })),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/deleteEntry', { summary: '清理共享记忆条目' })
  async deleteEntry(@Body() body: { id: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少记忆 ID');
    await this.bizDb.execute('DELETE FROM agent_memory_entries WHERE id = ?', [id]);
    return this.ok({ deleted: true, id });
  }
}
