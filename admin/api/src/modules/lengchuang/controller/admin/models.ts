import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService, normalizeTier } from '../../service/business-db';

const ALLOWED_EFFORTS = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max']);

function normalizeModelIcon(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'auto') return null;
  if (str.length > 255) {
    throw new CoolCommException('模型图标标识或 URL 长度不能超过 255 字符');
  }
  if (/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(str)) {
    return str.toLowerCase();
  }
  if (/^(https?:\/\/|\/|data:image\/)/i.test(str)) {
    return str;
  }
  throw new CoolCommException('模型图标仅支持内置品牌标识（如 openai / zhipu / deepseek）或 http(s) / 站内相对路径图片地址');
}

function validDecimal(val: unknown, label: string, allowNull = false): string | null {
  if (val === null || val === undefined || val === '') {
    if (allowNull) return null;
    throw new CoolCommException(`请填写合法的 ${label}`);
  }
  const str = String(val).trim();
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(str)) {
    throw new CoolCommException(`${label} 需为非负数字（最多 6 位小数）`);
  }
  return str;
}

@CoolController()
export class AdminLengchuangModelsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/list', { summary: '模型与收费列表' })
  async list() {
    const [settings, rows] = await Promise.all([
      this.bizDb.getCommercialSettings(),
      this.bizDb.query<any>(
        `SELECT id, provider_id AS providerId, model_id AS modelId, display_name AS displayName,
                icon, description, context_length AS contextLength, effort_options_json AS effortOptionsJson,
                default_effort AS defaultEffort, official_input_cny AS officialInputCny,
                official_cache_read_cny AS officialCacheReadCny, official_output_cny AS officialOutputCny,
                billing_multiplier AS billingMultiplier, min_tier AS minTier, is_default AS isDefault,
                enabled, sort_order AS sortOrder, updated_at AS updatedAt
           FROM ai_models
          ORDER BY sort_order ASC, id ASC`
      ),
    ]);

    return this.ok({
      settings,
      list: rows.map(row => {
        let efforts = ['none', 'low', 'high'];
        try {
          const parsed = JSON.parse(row.effortOptionsJson);
          if (Array.isArray(parsed) && parsed.length) efforts = parsed;
        } catch {}
        return {
          id: row.id,
          providerId: row.providerId,
          modelId: row.modelId,
          displayName: row.displayName,
          icon: row.icon || '',
          description: row.description,
          contextLength: Number(row.contextLength) || 128000,
          effortOptions: efforts,
          defaultEffort: row.defaultEffort,
          officialInputCny: String(row.officialInputCny),
          officialCacheReadCny: String(row.officialCacheReadCny),
          officialOutputCny: String(row.officialOutputCny),
          billingMultiplier: row.billingMultiplier != null ? String(row.billingMultiplier) : null,
          minTier: normalizeTier(row.minTier),
          isDefault: Boolean(row.isDefault),
          enabled: Boolean(row.enabled),
          sortOrder: Number(row.sortOrder) || 100,
          updatedAt: row.updatedAt,
        };
      }),
    });
  }

  @Post('/save', { summary: '新增或更新模型收费配置' })
  async save(@Body() body: any) {
    const providerId = String(body.providerId || '').trim().toLowerCase();
    const modelId = String(body.modelId || '').trim();
    if (!providerId || !modelId) throw new CoolCommException('请选择供应商并填写模型 ID');
    const id = String(body.id || `${providerId}/${modelId}`).trim();
    const displayName = String(body.displayName || '').trim();
    if (!displayName) throw new CoolCommException('请填写模型展示名称');
    const icon = normalizeModelIcon(body.icon);
    const description = body.description ? String(body.description).trim().slice(0, 255) : null;
    const contextLength = Math.max(4096, Math.trunc(Number(body.contextLength) || 128000));
    const efforts = Array.isArray(body.effortOptions)
      ? body.effortOptions.filter((v: any) => ALLOWED_EFFORTS.has(String(v)))
      : ['none', 'low', 'high'];
    const finalEfforts = efforts.length ? efforts : ['none', 'low', 'high'];
    const defaultEffort = finalEfforts.includes(body.defaultEffort) ? body.defaultEffort : finalEfforts[0];

    const officialInput = validDecimal(body.officialInputCny, '官方输入单价')!;
    const officialCache = validDecimal(body.officialCacheReadCny, '官方缓存单价')!;
    const officialOutput = validDecimal(body.officialOutputCny, '官方输出单价')!;
    const billingMultiplier = validDecimal(body.billingMultiplier, '扣费倍率', true);
    if (billingMultiplier !== null && Number(billingMultiplier) <= 0) {
      throw new CoolCommException('扣费倍率必须大于 0（留空表示继承全局倍率）');
    }

    const minTier = normalizeTier(body.minTier);
    const isDefault = Boolean(body.isDefault);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
    const nowIso = new Date().toISOString();

    await this.bizDb.transaction(async conn => {
      const [existRows] = await conn.execute<any[]>('SELECT id FROM ai_models WHERE id = ?', [id]);
      if (body.isCreate && existRows.length) throw new CoolCommException(`模型 ${id} 已存在`);
      if (isDefault) {
        await conn.execute('UPDATE ai_models SET is_default = false WHERE id <> ?', [id]);
      }
      if (existRows.length) {
        await conn.execute(
          `UPDATE ai_models
              SET provider_id=?, model_id=?, display_name=?, icon=?, description=?, context_length=?,
                  effort_options_json=?, default_effort=?, official_input_cny=?, official_cache_read_cny=?,
                  official_output_cny=?, billing_multiplier=?, min_tier=?, is_default=?, enabled=?, sort_order=?, updated_at=?
            WHERE id=?`,
          [
            providerId, modelId, displayName, icon, description, contextLength,
            JSON.stringify(finalEfforts), defaultEffort, officialInput, officialCache,
            officialOutput, billingMultiplier, minTier, isDefault, enabled, sortOrder, nowIso, id,
          ]
        );
      } else {
        await conn.execute(
          `INSERT INTO ai_models
            (id, provider_id, model_id, display_name, icon, description, context_length, effort_options_json,
             default_effort, official_input_cny, official_cache_read_cny, official_output_cny,
             billing_multiplier, min_tier, is_default, enabled, sort_order, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id, providerId, modelId, displayName, icon, description, contextLength, JSON.stringify(finalEfforts),
            defaultEffort, officialInput, officialCache, officialOutput,
            billingMultiplier, minTier, isDefault, enabled, sortOrder, nowIso,
          ]
        );
      }
    });

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/batchMultiplier', { summary: '批量调整扣费倍率' })
  async batchMultiplier(@Body() body: { multiplier?: string | null; ids?: string[] }) {
    const mult = validDecimal(body.multiplier, '批量倍率', true);
    if (mult !== null && Number(mult) <= 0) {
      throw new CoolCommException('批量倍率必须大于 0（留空表示全部继承全局倍率）');
    }
    const nowIso = new Date().toISOString();
    const ids = Array.isArray(body.ids) ? body.ids.map(v => String(v).trim()).filter(Boolean) : [];
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      await this.bizDb.execute(
        `UPDATE ai_models SET billing_multiplier=?, updated_at=? WHERE id IN (${ph})`,
        [mult, nowIso, ...ids]
      );
    } else {
      await this.bizDb.execute('UPDATE ai_models SET billing_multiplier=?, updated_at=?', [mult, nowIso]);
    }
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ multiplier: mult, ...refresh });
  }

  @Post('/batchUpdate', { summary: '批量更新勾选模型（启停 / 倍率 / 会员门槛 / 图标）' })
  async batchUpdate(
    @Body() body: { ids?: string[]; enabled?: boolean; billingMultiplier?: string | null; minTier?: 'free' | 'vip' | 'pro'; icon?: string | null }
  ) {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(v => String(v).trim()).filter(Boolean))] : [];
    if (!ids.length) throw new CoolCommException('请先勾选需要操作的模型');
    const sets: string[] = [];
    const params: any[] = [];
    if (typeof body.enabled === 'boolean') {
      sets.push('enabled=?');
      params.push(body.enabled ? 1 : 0);
    }
    if (body.billingMultiplier !== undefined) {
      const mult = validDecimal(body.billingMultiplier, '批量倍率', true);
      if (mult !== null && Number(mult) <= 0) {
        throw new CoolCommException('批量倍率必须大于 0（留空表示继承全局倍率）');
      }
      sets.push('billing_multiplier=?');
      params.push(mult);
    }
    if (body.minTier !== undefined) {
      const tier = body.minTier === 'vip' || body.minTier === 'pro' ? body.minTier : 'free';
      sets.push('min_tier=?');
      params.push(tier);
    }
    if (body.icon !== undefined) {
      sets.push('icon=?');
      params.push(normalizeModelIcon(body.icon));
    }
    if (!sets.length) throw new CoolCommException('未指定要更新的字段');
    const nowIso = new Date().toISOString();
    sets.push('updated_at=?');
    params.push(nowIso, ...ids);
    const ph = ids.map(() => '?').join(',');
    const res = await this.bizDb.execute(`UPDATE ai_models SET ${sets.join(', ')} WHERE id IN (${ph})`, params);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ affected: res.affectedRows, ...refresh });
  }

  @Post('/quickAdd', { summary: '从上游模型列表批量快速添加模型（带默认计费与思考参数）' })
  async quickAdd(
    @Body()
    body: {
      providerId?: string;
      modelIds?: string[];
      icon?: string | null;
      minTier?: 'free' | 'vip' | 'pro';
      billingMultiplier?: string | null;
      enabled?: boolean;
    }
  ) {
    const providerId = String(body.providerId || '').trim().toLowerCase();
    if (!providerId) throw new CoolCommException('请选择供应商');
    const provider = await this.bizDb.first('SELECT id FROM ai_providers WHERE id = ?', [providerId]);
    if (!provider) throw new CoolCommException('所属供应商不存在');

    const modelIds = Array.isArray(body.modelIds)
      ? [...new Set(body.modelIds.map(v => String(v || '').trim()).filter(Boolean))]
      : [];
    if (!modelIds.length) throw new CoolCommException('请至少选择或输入 1 个模型 ID');

    const icon = normalizeModelIcon(body.icon);
    const minTier = body.minTier === 'vip' || body.minTier === 'pro' ? body.minTier : 'free';
    const mult = validDecimal(body.billingMultiplier, '独立扣费倍率', true);
    const enabled = body.enabled === false ? 0 : 1;
    const nowIso = new Date().toISOString();
    const defaultEfforts = JSON.stringify(['none', 'low', 'high', 'max']);

    let added = 0;
    let skipped = 0;
    for (let i = 0; i < modelIds.length; i++) {
      const modelId = modelIds[i];
      if (!/^[a-zA-Z0-9._:/-]{2,96}$/.test(modelId)) {
        throw new CoolCommException(`模型 ID 格式无效：${modelId}`);
      }
      const id = `${providerId}/${modelId}`;
      const exists = await this.bizDb.first('SELECT id FROM ai_models WHERE id = ?', [id]);
      if (exists) {
        skipped++;
        continue;
      }
      await this.bizDb.execute(
        `INSERT INTO ai_models
          (id, provider_id, model_id, display_name, icon, description, context_length,
           effort_options_json, default_effort, official_input_cny, official_cache_read_cny,
           official_output_cny, billing_multiplier, min_tier, is_default, enabled, sort_order, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          providerId,
          modelId,
          modelId,
          icon,
          '',
          128000,
          defaultEfforts,
          'high',
          '2',
          '0.04',
          '8',
          mult,
          minTier,
          0,
          enabled,
          100 + i * 10,
          nowIso,
        ]
      );
      added++;
    }
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ added, skipped, ...refresh });
  }

  @Post('/delete', { summary: '删除模型' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少模型 ID');
    await this.bizDb.execute('DELETE FROM ai_models WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }
}
