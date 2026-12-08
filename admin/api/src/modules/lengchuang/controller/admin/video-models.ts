import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import {
  decryptProviderApiKey,
  encryptProviderApiKey,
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

function parseNumberArray(raw: unknown, fallback: number[]): number[] {
  if (Array.isArray(raw)) {
    const list = raw.map(v => Math.trunc(Number(v))).filter(v => Number.isFinite(v) && v > 0);
    return list.length ? list : fallback;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parseNumberArray(parsed, fallback);
    } catch {
      const list = raw
        .split(/[,\n\s]+/)
        .map(v => Math.trunc(Number(v.trim())))
        .filter(v => Number.isFinite(v) && v > 0);
      if (list.length) return list;
    }
  }
  return fallback;
}

function deriveVideoEndpoint(baseUrl: string, modelId = ''): string {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '');
  const mid = modelId.trim().toLowerCase();
  if (clean.toLowerCase().includes('/qianfan/') || clean.toLowerCase().includes('fireseries') || mid.includes('seedance')) {
    if (!clean) return 'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries';
    if (clean.includes('/video/generations')) return clean;
    return `${clean.replace(/\/v1$/i, '')}/qianfan/beta/video/generations/qianfan-video/fireseries`;
  }
  const isV2 = /^minimax-h3/i.test(mid);
  const path = isV2 ? '/v2/video_generation' : '/v1/video_generation';
  if (!clean) return `https://api.minimaxi.com${path}`;
  if (clean.endsWith('/v2/video_generation') || clean.endsWith('/v1/video_generation')) return clean;
  for (const suffix of ['/v1/chat/completions', '/v1/responses', '/v1/messages', '/v1/models', '/v2', '/v1']) {
    if (clean.endsWith(suffix)) {
      return `${clean.slice(0, -suffix.length)}${path}`;
    }
  }
  return `${clean}${path}`;
}

@CoolController('/admin/lengchuang/videoModels')
export class AdminLengchuangVideoModelsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/feature', { summary: '读取工作台 AI 视频栏目开关状态' })
  async feature() {
    const settings = await this.bizDb.getCommercialSettings();
    return this.ok({ enabled: settings.videoStudioEnabled });
  }

  @Post('/toggleFeature', { summary: '开启或关闭工作台 AI 视频栏目' })
  async toggleFeature(@Body('enabled') enabled: boolean) {
    const nextEnabled = Boolean(enabled);
    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();
    await this.bizDb.execute(
      `INSERT INTO system_settings (setting_key, setting_value, description, updated_by, updated_at)
       VALUES ('video_studio_enabled', ?, '是否在工作台显示并启用「AI 视频」栏目', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)`,
      [nextEnabled ? 'true' : 'false', operator, nowIso]
    );
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ enabled: nextEnabled, ...refresh });
  }

  @Post('/list', { summary: '视频模型列表（关联统一供应商与密钥）' })
  async list() {
    const rows = await this.bizDb.query<any>(
      `SELECT m.id, m.provider_id AS providerId,
              COALESCE(p.name, m.provider_name) AS providerName,
              p.id AS linkedProviderId, p.enabled AS providerEnabled,
              p.base_url AS providerBaseUrl, p.encrypted_api_key AS providerEncryptedApiKey,
              m.model_id AS modelId, m.display_name AS displayName, m.description,
              m.base_url AS customBaseUrl, m.encrypted_api_key AS legacyEncryptedApiKey,
              m.modes_json AS modesJson, m.resolutions_json AS resolutionsJson,
              m.durations_json AS durationsJson, m.default_resolution AS defaultResolution,
              m.default_duration AS defaultDuration, m.credits_per_video AS creditsPerVideo,
              m.min_tier AS minTier, m.is_default AS isDefault, m.enabled, m.sort_order AS sortOrder,
              m.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM video_generations g WHERE g.video_model_id = m.id) AS totalGenerated
         FROM ai_video_models m
         LEFT JOIN ai_providers p ON p.id = m.provider_id
        ORDER BY m.sort_order ASC, m.id ASC`
    );
    return this.ok(
      rows.map(row => {
        const providerId = row.providerId || (row.id.includes('/') ? row.id.split('/')[0] : 'minimax');
        const providerLinked = Boolean(row.linkedProviderId);
        const providerDbKey = providerLinked
          ? decryptProviderApiKey(row.linkedProviderId, row.providerEncryptedApiKey)
          : null;
        const providerEnvKey = providerId ? envKeyForProvider(providerId) : null;
        const modelKey = decryptProviderApiKey(`video-model:${row.id}`, row.legacyEncryptedApiKey);
        const fallbackMiniMaxEnv =
          !providerId || providerId === 'minimax' ? process.env.MINIMAX_API_KEY?.trim() || null : null;
        const effectiveKey = modelKey || providerDbKey || providerEnvKey || fallbackMiniMaxEnv;

        const modes = parseStringArray(row.modesJson, ['t2v', 'i2v']);
        const resolutions = parseStringArray(row.resolutionsJson, ['768P', '1080P']);
        const durations = parseNumberArray(row.durationsJson, [6, 10]);
        const customBaseUrl = String(row.customBaseUrl || '').trim();
        const resolvedBaseUrl = deriveVideoEndpoint(customBaseUrl || row.providerBaseUrl || '', row.modelId);

        return {
          id: row.id,
          providerId,
          providerName: row.providerName || (providerId === 'seedance' ? 'Seedance 视频引擎' : 'MiniMax 海螺'),
          providerLinked,
          providerEnabled: providerLinked ? Boolean(row.providerEnabled) : true,
          modelId: row.modelId,
          displayName: row.displayName,
          description: row.description || '',
          customBaseUrl,
          resolvedBaseUrl,
          modes,
          resolutions,
          durations,
          defaultResolution: row.defaultResolution || resolutions[0] || '768P',
          defaultDuration: Number(row.defaultDuration) || durations[0] || 6,
          creditsPerVideo: Math.max(0, Number(row.creditsPerVideo) || 0),
          minTier: normalizeTier(row.minTier),
          isDefault: Boolean(row.isDefault),
          enabled: Boolean(row.enabled),
          sortOrder: Number(row.sortOrder) || 100,
          updatedAt: row.updatedAt,
          totalGenerated: Number(row.totalGenerated) || 0,
          hasKey: Boolean(effectiveKey),
          hasModelKey: Boolean(modelKey),
          maskedKey: maskApiKey(effectiveKey),
        };
      })
    );
  }

  @Post('/save', { summary: '新增或更新视频模型' })
  async save(@Body() body: any) {
    const providerId = String(body.providerId || 'minimax').trim().toLowerCase();
    const modelId = String(body.modelId || '').trim();
    if (!modelId || modelId.length > 100) {
      throw new CoolCommException('请填写合法的上游视频模型 ID（如 MiniMax-Hailuo-2.3）');
    }
    const id = String(body.id || `${providerId}/${modelId}`).trim();
    if (id.length > 128) throw new CoolCommException('模型唯一 ID 过长');

    const providerRow = await this.bizDb.first<{ id: string; name: string }>(
      'SELECT id, name FROM ai_providers WHERE id = ? LIMIT 1',
      [providerId]
    );
    const providerName = providerRow?.name || String(body.providerName || 'MiniMax 海螺').trim();
    const displayName = String(body.displayName || modelId).trim().slice(0, 128);
    const description = String(body.description || '').trim().slice(0, 500);
    const customBaseUrl = String(body.customBaseUrl ?? '').trim().slice(0, 255);

    const modes = parseStringArray(body.modes, ['t2v', 'i2v']).filter(v => v === 't2v' || v === 'i2v');
    const safeModes = modes.length ? modes : ['t2v', 'i2v'];
    const resolutions = parseStringArray(body.resolutions, ['768P', '1080P']);
    const durations = parseNumberArray(body.durations, [6, 10]);
    const defaultResolution = resolutions.includes(String(body.defaultResolution || ''))
      ? String(body.defaultResolution)
      : resolutions[0];
    const defaultDuration = durations.includes(Number(body.defaultDuration))
      ? Number(body.defaultDuration)
      : durations[0];

    const creditsPerVideo = Math.max(0, Math.min(100_000, Math.trunc(Number(body.creditsPerVideo ?? 80) || 0)));
    const minTier = normalizeTier(body.minTier);
    const isDefault = Boolean(body.isDefault);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
    const rawApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const clearApiKey = Boolean(body.clearApiKey);
    const encryptedModelKey = rawApiKey ? encryptProviderApiKey(`video-model:${id}`, rawApiKey) : null;
    const nowIso = new Date().toISOString();

    await this.bizDb.transaction(async conn => {
      if (isDefault) {
        await conn.execute('UPDATE ai_video_models SET is_default = 0 WHERE id <> ?', [id]);
      }
      await conn.execute(
        `INSERT INTO ai_video_models
          (id, provider_id, provider_name, model_id, display_name, description, base_url, encrypted_api_key,
           modes_json, resolutions_json, durations_json, default_resolution, default_duration,
           credits_per_video, min_tier, is_default, enabled, sort_order, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           provider_id=VALUES(provider_id),
           provider_name=VALUES(provider_name),
           model_id=VALUES(model_id),
           display_name=VALUES(display_name),
           description=VALUES(description),
           base_url=VALUES(base_url),
           encrypted_api_key=CASE WHEN ? = 1 THEN NULL WHEN ? IS NOT NULL THEN ? ELSE encrypted_api_key END,
           modes_json=VALUES(modes_json),
           resolutions_json=VALUES(resolutions_json),
           durations_json=VALUES(durations_json),
           default_resolution=VALUES(default_resolution),
           default_duration=VALUES(default_duration),
           credits_per_video=VALUES(credits_per_video),
           min_tier=VALUES(min_tier),
           is_default=VALUES(is_default),
           enabled=VALUES(enabled),
           sort_order=VALUES(sort_order),
           updated_at=VALUES(updated_at)`,
        [
          id,
          providerId,
          providerName,
          modelId,
          displayName,
          description,
          customBaseUrl,
          encryptedModelKey,
          JSON.stringify(safeModes),
          JSON.stringify(resolutions),
          JSON.stringify(durations),
          defaultResolution,
          defaultDuration,
          creditsPerVideo,
          minTier,
          isDefault ? 1 : 0,
          enabled ? 1 : 0,
          sortOrder,
          nowIso,
          clearApiKey ? 1 : 0,
          encryptedModelKey,
          encryptedModelKey,
        ]
      );
    });

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/toggle', { summary: '快捷切换视频模型上架状态' })
  async toggle(@Body() body: any) {
    const id = String(body?.id || '').trim();
    if (!id) throw new CoolCommException('缺少视频模型 ID');
    const enabled = Boolean(body?.enabled);
    await this.bizDb.execute(
      'UPDATE ai_video_models SET enabled = ?, updated_at = ? WHERE id = ?',
      [enabled ? 1 : 0, new Date().toISOString(), id]
    );
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, enabled, ...refresh });
  }

  @Post('/delete', { summary: '删除视频模型' })
  async remove(@Body('id') id: string) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少视频模型 ID');
    await this.bizDb.execute('DELETE FROM ai_video_models WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ deleted: cleanId, ...refresh });
  }
}
