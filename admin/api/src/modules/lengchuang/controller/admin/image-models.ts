import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import {
  decryptProviderApiKey,
  encryptProviderApiKey,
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

function deriveModelsProbeUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/images/generations')) {
    return clean.slice(0, -'/images/generations'.length) + '/models';
  }
  if (clean.endsWith('/v1')) return clean + '/models';
  return clean + '/v1/models';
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

  @Post('/list', { summary: '生图模型列表' })
  async list() {
    const rows = await this.bizDb.query<any>(
      `SELECT m.id, m.provider_name AS providerName, m.model_id AS modelId,
              m.display_name AS displayName, m.description, m.base_url AS baseUrl,
              m.encrypted_api_key AS encryptedApiKey, m.sizes_json AS sizesJson,
              m.qualities_json AS qualitiesJson, m.default_size AS defaultSize,
              m.default_quality AS defaultQuality, m.credits_per_image AS creditsPerImage,
              m.min_tier AS minTier, m.is_default AS isDefault, m.enabled,
              m.sort_order AS sortOrder, m.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM image_generations g WHERE g.image_model_id = m.id) AS totalGenerated
         FROM ai_image_models m
        ORDER BY m.sort_order ASC, m.id ASC`
    );
    const envFallback = process.env.OPENAI_IMAGE_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || null;
    return this.ok(
      rows.map(row => {
        const dbPlain = decryptProviderApiKey(`image-model:${row.id}`, row.encryptedApiKey);
        const sizes = parseStringArray(row.sizesJson, ['1024x1024', '1536x1024', '1024x1536']);
        const qualities = parseStringArray(row.qualitiesJson, ['auto', 'low', 'medium', 'high']);
        return {
          id: row.id,
          providerName: row.providerName,
          modelId: row.modelId,
          displayName: row.displayName,
          description: row.description || '',
          baseUrl: row.baseUrl,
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
          hasDbKey: Boolean(dbPlain),
          keySource: dbPlain ? 'db' : envFallback ? 'env' : 'none',
          maskedKey: maskApiKey(dbPlain || envFallback),
        };
      })
    );
  }

  @Post('/save', { summary: '新增或更新生图模型' })
  async save(@Body() body: any) {
    const id = String(body.id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_./-]{1,126}$/.test(id)) {
      throw new CoolCommException('生图模型唯一 ID 格式无效（如 openai/gpt-image-1）');
    }
    const providerName = String(body.providerName || '').trim() || 'OpenAI 生图';
    const modelId = String(body.modelId || '').trim();
    if (!modelId || modelId.length > 128) throw new CoolCommException('请填写上游模型 ID（如 gpt-image-1）');
    const displayName = String(body.displayName || '').trim() || modelId;
    const description = String(body.description || '').trim().slice(0, 512) || null;
    const baseUrl = String(body.baseUrl || '').trim();
    if (!baseUrl || !/^https?:\/\//.test(baseUrl)) {
      throw new CoolCommException('请填写合法的生图 API 地址（如 https://api.openai.com/v1/images/generations）');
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

    const existing = await this.bizDb.first<{ encrypted_api_key: string | null }>(
      'SELECT encrypted_api_key FROM ai_image_models WHERE id = ?',
      [id]
    );
    if (body.isCreate && existing) {
      throw new CoolCommException(`生图模型 ${id} 已存在`);
    }

    let encryptedKey = existing?.encrypted_api_key ?? null;
    if (body.clearApiKey === true) {
      encryptedKey = null;
    } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
      const plain = body.apiKey.trim();
      if (plain.length > 512 || /[^!-~]/.test(plain)) {
        throw new CoolCommException('API Key 格式有误');
      }
      encryptedKey = encryptProviderApiKey(`image-model:${id}`, plain);
    }

    if (isDefault) {
      await this.bizDb.execute('UPDATE ai_image_models SET is_default = 0 WHERE id <> ?', [id]);
    }

    if (existing) {
      await this.bizDb.execute(
        `UPDATE ai_image_models
            SET provider_name=?, model_id=?, display_name=?, description=?, base_url=?,
                encrypted_api_key=?, sizes_json=?, qualities_json=?, default_size=?,
                default_quality=?, credits_per_image=?, min_tier=?, is_default=?,
                enabled=?, sort_order=?, updated_at=?
          WHERE id=?`,
        [
          providerName,
          modelId,
          displayName,
          description,
          baseUrl,
          encryptedKey,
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
    } else {
      await this.bizDb.execute(
        `INSERT INTO ai_image_models
          (id, provider_name, model_id, display_name, description, base_url, encrypted_api_key,
           sizes_json, qualities_json, default_size, default_quality, credits_per_image,
           min_tier, is_default, enabled, sort_order, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          providerName,
          modelId,
          displayName,
          description,
          baseUrl,
          encryptedKey,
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
          nowIso,
        ]
      );
    }

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/delete', { summary: '删除生图模型' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少生图模型 ID');
    await this.bizDb.execute('DELETE FROM ai_image_models WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }

  @Post('/test', { summary: '测试生图模型网关连通性' })
  async test(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    const row = await this.bizDb.first<any>(
      'SELECT id, base_url AS baseUrl, encrypted_api_key AS encryptedApiKey FROM ai_image_models WHERE id = ?',
      [cleanId]
    );
    if (!row) throw new CoolCommException('未找到该生图模型');
    const apiKey =
      decryptProviderApiKey(`image-model:${row.id}`, row.encryptedApiKey) ||
      process.env.OPENAI_IMAGE_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new CoolCommException('该生图模型尚未配置 API Key');
    }
    const probeUrl = deriveModelsProbeUrl(row.baseUrl);
    const started = Date.now();
    try {
      const res = await fetch(probeUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      const latencyMs = Date.now() - started;
      return this.ok({
        ok: res.status >= 200 && res.status < 400,
        status: res.status,
        latencyMs,
        probeUrl,
        message: res.ok ? `网关鉴权连通正常（${latencyMs}ms）` : `网关返回 HTTP ${res.status}`,
      });
    } catch (err: any) {
      throw new CoolCommException(`网关连接失败：${err?.message || '网络超时'}`);
    }
  }
}
