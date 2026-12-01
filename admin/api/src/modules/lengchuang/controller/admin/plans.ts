import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService, normalizeTier } from '../../service/business-db';

@CoolController()
export class AdminLengchuangPlansController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/list', { summary: '定价方案与积分充值包列表' })
  async list() {
    const rows = await this.bizDb.query<any>(
      `SELECT id, kind, tier, name, description, badge, price_fen AS priceFen,
              original_price_fen AS originalPriceFen, duration_days AS durationDays,
              grant_credits AS grantCredits, discount_multiplier AS discountMultiplier,
              max_projects AS maxProjects, max_sandboxes AS maxSandboxes,
              features_json AS featuresJson, is_featured AS isFeatured, enabled,
              sort_order AS sortOrder, updated_at AS updatedAt
         FROM pricing_plans
        ORDER BY kind DESC, sort_order ASC, id ASC`
    );
    return this.ok(
      rows.map(row => {
        let features: string[] = [];
        try {
          const parsed = JSON.parse(row.featuresJson);
          if (Array.isArray(parsed)) features = parsed.map(String).filter(Boolean);
        } catch {}
        return {
          ...row,
          tier: row.tier ? normalizeTier(row.tier) : null,
          priceFen: Number(row.priceFen) || 0,
          originalPriceFen: row.originalPriceFen != null ? Number(row.originalPriceFen) : null,
          durationDays: Number(row.durationDays) || 0,
          grantCredits: Number(row.grantCredits) || 0,
          discountMultiplier: String(row.discountMultiplier || '1.0000'),
          maxProjects: Number(row.maxProjects) || 0,
          maxSandboxes: Number(row.maxSandboxes) || 0,
          features,
          isFeatured: Boolean(row.isFeatured),
          enabled: Boolean(row.enabled),
          sortOrder: Number(row.sortOrder) || 100,
        };
      })
    );
  }

  @Post('/save', { summary: '新增或更新定价方案' })
  async save(@Body() body: any) {
    const id = String(body.id || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(id)) {
      throw new CoolCommException('方案 ID 需为 2-64 位字母、数字、横线或下划线');
    }
    const kind = body.kind === 'credit_pack' ? 'credit_pack' : 'subscription';
    const tier = kind === 'subscription' ? normalizeTier(body.tier) : null;
    const name = String(body.name || '').trim();
    if (!name || name.length > 64) throw new CoolCommException('请填写 1-64 字符的方案名称');

    const description = body.description ? String(body.description).trim().slice(0, 255) : null;
    const badge = body.badge ? String(body.badge).trim().slice(0, 64) : null;
    const priceFen = Math.max(0, Math.trunc(Number(body.priceFen) || 0));
    const originalPriceFen =
      body.originalPriceFen === null || body.originalPriceFen === undefined || body.originalPriceFen === ''
        ? null
        : Math.max(0, Math.trunc(Number(body.originalPriceFen) || 0));
    const durationDays = kind === 'subscription' ? Math.max(0, Math.trunc(Number(body.durationDays) || 0)) : 0;
    const grantCredits = Math.max(0, Math.trunc(Number(body.grantCredits) || 0));
    const disc = String(body.discountMultiplier ?? '1').trim();
    if (!/^(0|[1-9]\d{0,2})(\.\d{1,4})?$/.test(disc) || Number(disc) <= 0) {
      throw new CoolCommException('会员折扣系数格式无效（例如 0.9 或 0.8）');
    }
    const maxProjects = Math.max(0, Math.trunc(Number(body.maxProjects) || 0));
    const maxSandboxes = Math.max(0, Math.trunc(Number(body.maxSandboxes) || 0));
    const features = Array.isArray(body.features)
      ? body.features.map((v: any) => String(v).trim()).filter(Boolean)
      : String(body.featuresText || '')
          .split('\n')
          .map(v => v.trim())
          .filter(Boolean);
    const isFeatured = Boolean(body.isFeatured);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
    const nowIso = new Date().toISOString();

    const existing = await this.bizDb.first('SELECT id FROM pricing_plans WHERE id = ?', [id]);
    if (body.isCreate && existing) throw new CoolCommException(`方案 ${id} 已存在`);

    if (existing) {
      await this.bizDb.execute(
        `UPDATE pricing_plans
            SET kind=?, tier=?, name=?, description=?, badge=?, price_fen=?, original_price_fen=?,
                duration_days=?, grant_credits=?, discount_multiplier=?, max_projects=?, max_sandboxes=?,
                features_json=?, is_featured=?, enabled=?, sort_order=?, updated_at=?
          WHERE id=?`,
        [
          kind, tier, name, description, badge, priceFen, originalPriceFen,
          durationDays, grantCredits, disc, maxProjects, maxSandboxes,
          JSON.stringify(features), isFeatured, enabled, sortOrder, nowIso, id,
        ]
      );
    } else {
      await this.bizDb.execute(
        `INSERT INTO pricing_plans
          (id, kind, tier, name, description, badge, price_fen, original_price_fen, duration_days,
           grant_credits, discount_multiplier, max_projects, max_sandboxes, features_json,
           is_featured, enabled, sort_order, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, kind, tier, name, description, badge, priceFen, originalPriceFen, durationDays,
          grantCredits, disc, maxProjects, maxSandboxes, JSON.stringify(features),
          isFeatured, enabled, sortOrder, nowIso,
        ]
      );
    }

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/batchToggle', { summary: '批量上架或下架定价方案' })
  async batchToggle(@Body() body: { ids?: string[]; enabled?: boolean }) {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(v => String(v).trim()).filter(Boolean))] : [];
    if (!ids.length) throw new CoolCommException('请先勾选要操作的方案');
    if (typeof body.enabled !== 'boolean') throw new CoolCommException('请指定上架或下架状态');
    const ph = ids.map(() => '?').join(',');
    const res = await this.bizDb.execute(
      `UPDATE pricing_plans SET enabled=?, updated_at=? WHERE id IN (${ph})`,
      [body.enabled ? 1 : 0, new Date().toISOString(), ...ids]
    );
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ affected: res.affectedRows, ...refresh });
  }

  @Post('/delete', { summary: '删除定价方案' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少方案 ID');
    await this.bizDb.execute('DELETE FROM pricing_plans WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }
}
