import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import {
  decryptProviderApiKey,
  envKeyForProvider,
  LengchuangBusinessDbService,
  maskApiKey,
  normalizeTier,
} from '../../service/business-db';

function parseStringArray(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) {
    const list = raw.map(v => String(v || '').trim()).filter(Boolean);
    return list.length ? list : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parseStringArray(parsed, fallback);
    } catch {
      const list = raw
        .split(/[,\n\s]+/)
        .map(v => v.trim())
        .filter(Boolean);
      if (list.length) return list;
    }
  }
  return fallback;
}

function deriveImageEndpointFromBaseUrl(baseUrl: string): string {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return 'https://api.openai.com/v1/images/generations';
  if (clean.endsWith('/images/generations')) return clean;
  for (const suffix of ['/chat/completions', '/responses', '/messages', '/models']) {
    if (clean.endsWith(suffix)) {
      return `${clean.slice(0, -suffix.length)}/images/generations`;
    }
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(clean) || /\/openai$/i.test(clean)) {
    return `${clean}/images/generations`;
  }
  return `${clean}/v1/images/generations`;
}

function defaultsForImageModel(modelId: string) {
  const lower = modelId.toLowerCase();
  if (lower.includes('dall-e-3')) {
    return {
      displayName: 'DALL·E 3',
      sizes: ['1024x1024', '1792x1024', '1024x1792'],
      qualities: ['standard', 'hd'],
      defaultSize: '1024x1024',
      defaultQuality: 'standard',
    };
  }
  if (lower.includes('gpt-image-1.5')) {
    return {
      displayName: 'GPT Image 1.5',
      sizes: ['1024x1024', '1536x1024', '1024x1536'],
      qualities: ['auto', 'low', 'medium', 'high'],
      defaultSize: '1024x1024',
      defaultQuality: 'high',
    };
  }
  if (lower.includes('gpt-image-1')) {
    return {
      displayName: 'GPT Image 1',
      sizes: ['1024x1024', '1536x1024', '1024x1536'],
      qualities: ['auto', 'low', 'medium', 'high'],
      defaultSize: '1024x1024',
      defaultQuality: 'auto',
    };
  }
  return {
    displayName: modelId,
    sizes: ['1024x1024', '1536x1024', '1024x1536'],
    qualities: ['auto', 'low', 'medium', 'high'],
    defaultSize: '1024x1024',
    defaultQuality: 'auto',
  };
}

@CoolController('/admin/lengchuang/imageModels')
export class AdminLengchuangImageModelsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/feature', { summary: '读取工作台 AI 生图栏目开关状态' })
  async feature() {
    const settings = await this.bizDb.getCommercialSettings();
    return this.ok({ enabled: settings.imageStudioEnabled });
  }

  @Post('/toggleFeature', { summary: '开启或关闭工作台 AI 生图栏目' })
  async toggleFeature(@Body('enabled') enabled: boolean) {
    const nextEnabled = Boolean(enabled);
    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();
    await this.bizDb.execute(
      `INSERT INTO system_settings (setting_key, setting_value, description, updated_by, updated_at)
       VALUES ('image_studio_enabled', ?, '是否在工作台显示并启用「AI 生图」栏目', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)`,
      [nextEnabled ? 'true' : 'false', operator, nowIso]
    );
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ enabled: nextEnabled, ...refresh });
  }

  @Post('/list', { summary: '生图模型列表（关联统一供应商与密钥）' })
  async list() {
    const rows = await this.bizDb.query<any>(
      `SELECT m.id, m.provider_id AS providerId,
              COALESCE(p.name, m.provider_name) AS providerName,
              p.id AS linkedProviderId, p.enabled AS providerEnabled,
              p.base_url AS providerBaseUrl, p.encrypted_api_key AS providerEncryptedApiKey,
              m.model_id AS modelId, m.display_name AS displayName, m.description,
              m.base_url AS customBaseUrl, m.encrypted_api_key AS legacyEncryptedApiKey,
              m.sizes_json AS sizesJson, m.qualities_json AS qualitiesJson,
              m.default_size AS defaultSize, m.default_quality AS defaultQuality,
              m.credits_per_image AS creditsPerImage, m.min_tier AS minTier,
              m.is_default AS isDefault, m.enabled, m.sort_order AS sortOrder,
              m.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM image_generations g WHERE g.image_model_id = m.id) AS totalGenerated
         FROM ai_image_models m
         LEFT JOIN ai_providers p ON p.id = m.provider_id
        ORDER BY m.sort_order ASC, m.id ASC`
    );
    return this.ok(
      rows.map(row => {
        const providerId = row.providerId || (row.id.includes('/') ? row.id.split('/')[0] : null);
        const providerLinked = Boolean(row.linkedProviderId);
        const providerDbKey = providerLinked
          ? decryptProviderApiKey(row.linkedProviderId, row.providerEncryptedApiKey)
          : null;
        const providerEnvKey = providerId ? envKeyForProvider(providerId) : null;
        const legacyKey = decryptProviderApiKey(`image-model:${row.id}`, row.legacyEncryptedApiKey);
        const fallbackOpenAiEnv =
          !providerId || providerId === 'openai'
            ? process.env.OPENAI_IMAGE_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || null
            : null;
        const effectiveKey = providerDbKey || providerEnvKey || legacyKey || fallbackOpenAiEnv;
        const sizes = parseStringArray(row.sizesJson, ['1024x1024', '1536x1024', '1024x1536']);
        const qualities = parseStringArray(row.qualitiesJson, ['auto', 'low', 'medium', 'high']);
        const customBaseUrl = String(row.customBaseUrl || '').trim();
        const resolvedBaseUrl = customBaseUrl
          ? deriveImageEndpointFromBaseUrl(customBaseUrl)
          : row.providerBaseUrl
            ? deriveImageEndpointFromBaseUrl(row.providerBaseUrl)
            : '';

        return {
          id: row.id,
          providerId,
          providerName: row.providerName || providerId || '未关联供应商',
          providerLinked,
          providerEnabled: providerLinked ? Boolean(row.providerEnabled) : true,
          modelId: row.modelId,
          displayName: row.displayName,
          description: row.description || '',
          customBaseUrl,
          resolvedBaseUrl,
          sizes,
          qualities,
          defaultSize: row.defaultSize || sizes[0] || '1024x1024',
          defaultQuality: row.defaultQuality || qualities[0] || 'auto',
          creditsPerImage: Math.max(0, Number(row.creditsPerImage) || 0),
          minTier: normalizeTier(row.minTier),
          isDefault: Boolean(row.isDefault),
          enabled: Boolean(row.enabled),
          sortOrder: Number(row.sortOrder) || 100,
          totalGenerated: Number(row.totalGenerated) || 0,
          updatedAt: row.updatedAt,
          hasKey: Boolean(effectiveKey),
          keySource: providerDbKey
            ? 'provider_db'
            : providerEnvKey
              ? 'provider_env'
              : legacyKey
                ? 'legacy_db'
                : fallbackOpenAiEnv
                  ? 'env'
                  : 'none',
          maskedKey: maskApiKey(effectiveKey),
        };
      })
    );
  }

  @Post('/quickAdd', { summary: '从已有供应商批量添加生图模型（复用供应商密钥与网关）' })
  async quickAdd(
    @Body()
    body: {
      providerId?: string;
      modelIds?: string[];
      creditsPerImage?: number;
      minTier?: 'free' | 'vip' | 'pro';
      enabled?: boolean;
    }
  ) {
    const providerId = String(body.providerId || '').trim().toLowerCase();
    if (!providerId) throw new CoolCommException('请先在「模型供应商与加密密钥管理」中选择所属供应商');
    const provider = await this.bizDb.first<{ id: string; name: string; base_url: string }>(
      'SELECT id, name, base_url FROM ai_providers WHERE id = ?',
      [providerId]
    );
    if (!provider) throw new CoolCommException('所属供应商不存在，请先在「供应商与密钥」中新增');

    const modelIds = Array.isArray(body.modelIds)
      ? [...new Set(body.modelIds.map(v => String(v || '').trim()).filter(Boolean))]
      : [];
    if (!modelIds.length) throw new CoolCommException('请至少选择或输入 1 个生图模型 ID');

    const creditsPerImage = Math.max(0, Math.min(100000, Math.trunc(Number(body.creditsPerImage ?? 20))));
    const minTier = normalizeTier(body.minTier);
    const enabled = body.enabled === false ? 0 : 1;
    const nowIso = new Date().toISOString();

    const existingDefault = await this.bizDb.first<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM ai_image_models WHERE is_default = 1'
    );
    let needDefault = Number(existingDefault?.cnt ?? 0) === 0;

    let added = 0;
    let skipped = 0;
    for (let i = 0; i < modelIds.length; i++) {
      const modelId = modelIds[i];
      if (!/^[a-zA-Z0-9._:/-]{2,120}$/.test(modelId)) {
        throw new CoolCommException(`生图模型 ID 格式无效：${modelId}`);
      }
      const id = `${providerId}/${modelId}`;
      const exists = await this.bizDb.first('SELECT id FROM ai_image_models WHERE id = ?', [id]);
      if (exists) {
        skipped++;
        continue;
      }
      const def = defaultsForImageModel(modelId);
      await this.bizDb.execute(
        `INSERT INTO ai_image_models
          (id, provider_id, provider_name, model_id, display_name, description, base_url, encrypted_api_key,
           sizes_json, qualities_json, default_size, default_quality, credits_per_image,
           min_tier, is_default, enabled, sort_order, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          provider.id,
          provider.name,
          modelId,
          def.displayName,
          '',
          '',
          null,
          JSON.stringify(def.sizes),
          JSON.stringify(def.qualities),
          def.defaultSize,
          def.defaultQuality,
          creditsPerImage,
          minTier,
          needDefault ? 1 : 0,
          enabled,
          100 + i * 10,
          nowIso,
          nowIso,
        ]
      );
      needDefault = false;
      added++;
    }

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ added, skipped, ...refresh });
  }

  @Post('/save', { summary: '更新生图模型参数（复用供应商密钥与地址）' })
  async save(@Body() body: any) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少生图模型 ID');
    const existing = await this.bizDb.first<any>(
      'SELECT id, provider_id AS providerId, provider_name AS providerName, model_id AS modelId FROM ai_image_models WHERE id = ?',
      [id]
    );
    if (!existing) throw new CoolCommException('未找到该生图模型');

    const providerId = String(body.providerId || existing.providerId || '').trim().toLowerCase() || null;
    let providerName = String(existing.providerName || '').trim() || 'OpenAI 生图';
    if (providerId) {
      const prov = await this.bizDb.first<{ id: string; name: string }>(
        'SELECT id, name FROM ai_providers WHERE id = ?',
        [providerId]
      );
      if (prov) providerName = prov.name;
    }

    const displayName = String(body.displayName || '').trim() || existing.modelId;
    const description = String(body.description || '').trim().slice(0, 512) || null;
    const customBaseUrl = String(body.customBaseUrl ?? '').trim();
    if (customBaseUrl && !/^https?:\/\//.test(customBaseUrl)) {
      throw new CoolCommException('自定义生图接口地址需以 http:// 或 https:// 开头（留空则自动跟随供应商）');
    }

    const sizes = parseStringArray(body.sizes, ['1024x1024', '1536x1024', '1024x1536']);
    const qualities = parseStringArray(body.qualities, ['auto', 'low', 'medium', 'high']);
    const defaultSize = sizes.includes(String(body.defaultSize || '')) ? String(body.defaultSize) : sizes[0];
    const defaultQuality = qualities.includes(String(body.defaultQuality || '')) ? String(body.defaultQuality) : qualities[0];
    const creditsPerImage = Math.max(0, Math.min(100000, Math.trunc(Number(body.creditsPerImage ?? 20))));
    const minTier = normalizeTier(body.minTier);
    const isDefault = Boolean(body.isDefault);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
    const nowIso = new Date().toISOString();

    if (isDefault) {
      await this.bizDb.execute('UPDATE ai_image_models SET is_default = 0 WHERE id <> ?', [id]);
    }

    await this.bizDb.execute(
      `UPDATE ai_image_models
          SET provider_id=?, provider_name=?, display_name=?, description=?, base_url=?,
              sizes_json=?, qualities_json=?, default_size=?, default_quality=?,
              credits_per_image=?, min_tier=?, is_default=?, enabled=?, sort_order=?, updated_at=?
        WHERE id=?`,
      [
        providerId,
        providerName,
        displayName,
        description,
        customBaseUrl,
        JSON.stringify(sizes),
        JSON.stringify(qualities),
        defaultSize,
        defaultQuality,
        creditsPerImage,
        minTier,
        isDefault ? 1 : 0,
        enabled ? 1 : 0,
        sortOrder,
        nowIso,
        id,
      ]
    );

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/toggle', { summary: '快捷启停生图模型' })
  async toggle(@Body() body: { id?: string; enabled?: boolean }) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少生图模型 ID');
    await this.bizDb.execute('UPDATE ai_image_models SET enabled=?, updated_at=? WHERE id=?', [
      body.enabled ? 1 : 0,
      new Date().toISOString(),
      id,
    ]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, enabled: Boolean(body.enabled), ...refresh });
  }

  @Post('/delete', { summary: '删除生图模型' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少生图模型 ID');
    await this.bizDb.execute('DELETE FROM ai_image_models WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }
}
