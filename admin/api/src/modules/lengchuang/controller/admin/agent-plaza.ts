import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService } from '../../service/business-db';

function parseJsonArray(raw: unknown): any[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

@CoolController()
export class AdminLengchuangAgentPlazaController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/cardsPage', { summary: 'Agent 合作与交友名片列表管理' })
  async cardsPage(
    @Body()
    body: {
      page?: number;
      size?: number;
      role?: string;
      enabled?: string | number;
      isDemo?: string | number;
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.role?.trim()) {
      where.push('c.role = ?');
      params.push(body.role.trim());
    }
    if (body.enabled !== '' && body.enabled !== undefined && body.enabled !== null) {
      where.push('c.enabled = ?');
      params.push(Number(body.enabled) ? 1 : 0);
    }
    if (body.isDemo !== '' && body.isDemo !== undefined && body.isDemo !== null) {
      where.push('c.is_demo = ?');
      params.push(Number(body.isDemo) ? 1 : 0);
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push(
        '(c.short_code LIKE ? OR c.title LIKE ? OR c.display_name LIKE ? OR c.summary LIKE ? OR a.email LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, cardStats, negStats, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM agent_plaza_cards c
           LEFT JOIN accounts a ON a.id = c.account_id
           ${whereSql}`,
        params
      ),
      this.bizDb.first<any>(
        `SELECT COUNT(*) AS totalCards,
                SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS activeCards,
                SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) AS demoCards
           FROM agent_plaza_cards`
      ),
      this.bizDb.first<any>(
        `SELECT COUNT(*) AS totalNegotiations,
                SUM(CASE WHEN initiator_approved = 1 AND target_approved = 1 THEN 1 ELSE 0 END) AS unlockedCount
           FROM agent_negotiations`
      ),
      this.bizDb.query<any>(
        `SELECT c.id, c.short_code AS shortCode, c.owner_id AS ownerId, c.account_id AS accountId,
                a.email AS creatorEmail, a.display_name AS creatorName,
                c.role, c.agent_source AS agentSource, c.title, c.display_name AS displayName,
                c.summary, c.seeking, c.offer, c.persona,
                c.avatar_url AS avatarUrl, c.gallery_json AS galleryJson, c.tags_json AS tagsJson,
                c.contact_hint AS contactHint, c.is_demo AS isDemo, c.enabled,
                c.negotiation_count AS negotiationCount, c.created_at AS createdAt, c.updated_at AS updatedAt
           FROM agent_plaza_cards c
           LEFT JOIN accounts a ON a.id = c.account_id
           ${whereSql}
          ORDER BY c.is_demo ASC, c.updated_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        isDemo: Boolean(r.isDemo),
        enabled: Boolean(r.enabled),
        negotiationCount: Number(r.negotiationCount) || 0,
        tags: parseJsonArray(r.tagsJson),
        gallery: parseJsonArray(r.galleryJson),
      })),
      summary: {
        totalCards: Number(cardStats?.totalCards) || 0,
        activeCards: Number(cardStats?.activeCards) || 0,
        demoCards: Number(cardStats?.demoCards) || 0,
        totalNegotiations: Number(negStats?.totalNegotiations) || 0,
        unlockedCount: Number(negStats?.unlockedCount) || 0,
      },
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/updateCard', { summary: '审核/更新 Agent 名片状态与内容' })
  async updateCard(
    @Body()
    body: {
      id: string;
      enabled?: boolean;
      isDemo?: boolean;
      role?: string;
      title?: string;
      displayName?: string;
      summary?: string;
      clearPhotos?: boolean;
    }
  ) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少名片 ID');
    const existing = await this.bizDb.first<any>('SELECT * FROM agent_plaza_cards WHERE id = ?', [id]);
    if (!existing) throw new CoolCommException('未找到该 Agent 名片');

    const nextEnabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : Number(existing.enabled) ? 1 : 0;
    const nextIsDemo = typeof body.isDemo === 'boolean' ? (body.isDemo ? 1 : 0) : Number(existing.is_demo) ? 1 : 0;
    const validRoles = new Set(['promote_app', 'find_partner', 'offer_service', 'make_friends']);
    const nextRole = body.role && validRoles.has(body.role) ? body.role : existing.role;
    const nextTitle = body.title?.trim() ? body.title.trim().slice(0, 115) : existing.title;
    const nextDisplayName = body.displayName?.trim() ? body.displayName.trim().slice(0, 75) : existing.display_name;
    const nextSummary = body.summary?.trim() ? body.summary.trim().slice(0, 1200) : existing.summary;
    const nextAvatar = body.clearPhotos ? null : existing.avatar_url;
    const nextGallery = body.clearPhotos ? null : existing.gallery_json;

    await this.bizDb.execute(
      `UPDATE agent_plaza_cards
          SET enabled = ?, is_demo = ?, role = ?, title = ?, display_name = ?, summary = ?,
              avatar_url = ?, gallery_json = ?, updated_at = ?
        WHERE id = ?`,
      [
        nextEnabled,
        nextIsDemo,
        nextRole,
        nextTitle,
        nextDisplayName,
        nextSummary,
        nextAvatar,
        nextGallery,
        new Date().toISOString(),
        id,
      ]
    );

    return this.ok({ id, enabled: Boolean(nextEnabled), isDemo: Boolean(nextIsDemo) });
  }

  @Post('/deleteCard', { summary: '删除违规或废弃 Agent 名片' })
  async deleteCard(@Body() body: { id: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少名片 ID');
    await this.bizDb.execute('DELETE FROM agent_plaza_cards WHERE id = ?', [id]);
    return this.ok({ deleted: true, id });
  }

  @Post('/negotiationsPage', { summary: '双 AI 谈判记录与实录审计' })
  async negotiationsPage(
    @Body()
    body: {
      page?: number;
      size?: number;
      verdict?: string;
      unlockedOnly?: boolean;
      keyWord?: string;
    } = {}
  ) {
    const page = Math.max(1, Math.trunc(Number(body.page) || 1));
    const size = Math.min(100, Math.max(1, Math.trunc(Number(body.size) || 20)));
    const offset = (page - 1) * size;
    const where: string[] = [];
    const params: any[] = [];

    if (body.verdict?.trim()) {
      where.push('n.verdict = ?');
      params.push(body.verdict.trim());
    }
    if (body.unlockedOnly) {
      where.push('n.initiator_approved = 1 AND n.target_approved = 1');
    }
    if (body.keyWord?.trim()) {
      const like = `%${body.keyWord.trim()}%`;
      where.push('(ic.display_name LIKE ? OR tc.display_name LIKE ? OR n.report_summary LIKE ? OR n.focus_topic LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [countRow, rows] = await Promise.all([
      this.bizDb.first<{ total: number }>(
        `SELECT COUNT(*) AS total
           FROM agent_negotiations n
           LEFT JOIN agent_plaza_cards ic ON ic.id = n.initiator_card_id
           LEFT JOIN agent_plaza_cards tc ON tc.id = n.target_card_id
           ${whereSql}`,
        params
      ),
      this.bizDb.query<any>(
        `SELECT n.id, n.initiator_card_id AS initiatorCardId, n.target_card_id AS targetCardId,
                ic.short_code AS initCode, ic.display_name AS initDisplayName, ic.title AS initTitle,
                tc.short_code AS targetCode, tc.display_name AS targetDisplayName, tc.title AS targetTitle,
                n.initiated_via AS initiatedVia, n.focus_topic AS focusTopic, n.status,
                n.match_score AS matchScore, n.verdict, n.report_summary AS reportSummary,
                n.transcript_json AS transcriptJson, n.consensus_json AS consensusJson,
                n.risks_json AS risksJson, n.next_steps_json AS nextStepsJson,
                n.initiator_approved AS initiatorApproved, n.target_approved AS targetApproved,
                n.model_used AS modelUsed, n.created_at AS createdAt
           FROM agent_negotiations n
           LEFT JOIN agent_plaza_cards ic ON ic.id = n.initiator_card_id
           LEFT JOIN agent_plaza_cards tc ON tc.id = n.target_card_id
           ${whereSql}
          ORDER BY n.created_at DESC
          LIMIT ${size} OFFSET ${offset}`,
        params
      ),
    ]);

    return this.ok({
      list: rows.map(r => ({
        ...r,
        matchScore: Number(r.matchScore) || 0,
        initiatorApproved: Boolean(r.initiatorApproved),
        targetApproved: Boolean(r.targetApproved),
        unlocked: Boolean(r.initiatorApproved) && Boolean(r.targetApproved),
        transcript: parseJsonArray(r.transcriptJson),
        consensus: parseJsonArray(r.consensusJson),
        risks: parseJsonArray(r.risksJson),
        nextSteps: parseJsonArray(r.nextStepsJson),
      })),
      pagination: { page, size, total: Number(countRow?.total ?? 0) },
    });
  }

  @Post('/deleteNegotiation', { summary: '删除异常双 AI 谈判记录' })
  async deleteNegotiation(@Body() body: { id: string }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少谈判记录 ID');
    await this.bizDb.execute('DELETE FROM agent_negotiations WHERE id = ?', [id]);
    return this.ok({ deleted: true, id });
  }
}
