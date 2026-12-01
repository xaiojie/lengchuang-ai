import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import {
  decryptProviderApiKey,
  encryptProviderApiKey,
  envKeyForProvider,
  LengchuangBusinessDbService,
  maskApiKey,
} from '../../service/business-db';

function deriveProbeUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean.slice(0, -'/chat/completions'.length) + '/models';
  if (clean.endsWith('/messages')) return clean.slice(0, -'/messages'.length) + '/models';
  return clean + '/models';
}

@CoolController()
export class AdminLengchuangProvidersController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/list', { summary: '供应商列表' })
  async list() {
    const rows = await this.bizDb.query<any>(
      `SELECT id, name, protocol, base_url AS baseUrl, encrypted_api_key AS encryptedApiKey,
              is_domestic AS isDomestic, enabled, sort_order AS sortOrder, updated_at AS updatedAt
         FROM ai_providers
        ORDER BY sort_order ASC, id ASC`
    );
    return this.ok(
      rows.map(row => {
        const dbPlain = decryptProviderApiKey(row.id, row.encryptedApiKey);
        const envPlain = envKeyForProvider(row.id);
        return {
          id: row.id,
          name: row.name,
          protocol: row.protocol === 'anthropic_messages' ? 'anthropic_messages' : 'openai_chat',
          baseUrl: row.baseUrl,
          isDomestic: Boolean(row.isDomestic),
          enabled: Boolean(row.enabled),
          sortOrder: Number(row.sortOrder) || 100,
          updatedAt: row.updatedAt,
          hasDbKey: Boolean(dbPlain),
          hasEnvKey: Boolean(envPlain),
          keySource: dbPlain ? 'db' : envPlain ? 'env' : 'none',
          maskedKey: maskApiKey(dbPlain || envPlain),
        };
      })
    );
  }

  @Post('/save', { summary: '新增或更新供应商' })
  async save(@Body() body: any) {
    const id = String(body.id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(id)) {
      throw new CoolCommException('供应商 ID 需为 2-32 位小写字母、数字、横线或下划线');
    }
    const name = String(body.name || '').trim();
    if (!name || name.length > 64) throw new CoolCommException('请填写 1-64 字符的供应商名称');
    const protocol = body.protocol === 'anthropic_messages' ? 'anthropic_messages' : 'openai_chat';
    const baseUrl = String(body.baseUrl || '').trim();
    if (!baseUrl || !/^https?:\/\//.test(baseUrl)) throw new CoolCommException('请填写合法的 API 地址');

    const existing = await this.bizDb.first<{ encrypted_api_key: string | null }>(
      'SELECT encrypted_api_key FROM ai_providers WHERE id = ?',
      [id]
    );
    if (body.isCreate && existing) throw new CoolCommException(`供应商 ${id} 已存在`);

    let encryptedKey = existing?.encrypted_api_key ?? null;
    if (body.clearApiKey === true) {
      encryptedKey = null;
    } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
      const plain = body.apiKey.trim();
      if (plain.length > 512 || /[^!-~]/.test(plain)) {
        throw new CoolCommException('API Key 格式有误');
      }
      encryptedKey = encryptProviderApiKey(id, plain);
    }

    const nowIso = new Date().toISOString();
    const isDomestic = body.isDomestic === undefined ? true : Boolean(body.isDomestic);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;

    if (existing) {
      await this.bizDb.execute(
        `UPDATE ai_providers
            SET name=?, protocol=?, base_url=?, encrypted_api_key=?, is_domestic=?, enabled=?, sort_order=?, updated_at=?
          WHERE id=?`,
        [name, protocol, baseUrl, encryptedKey, isDomestic, enabled, sortOrder, nowIso, id]
      );
    } else {
      await this.bizDb.execute(
        `INSERT INTO ai_providers
          (id, name, protocol, base_url, encrypted_api_key, is_domestic, enabled, sort_order, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [id, name, protocol, baseUrl, encryptedKey, isDomestic, enabled, sortOrder, nowIso]
      );
    }

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/delete', { summary: '删除供应商' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少供应商 ID');
    const used = await this.bizDb.first<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM ai_models WHERE provider_id = ?',
      [cleanId]
    );
    if (Number(used?.cnt ?? 0) > 0) {
      throw new CoolCommException('请先移除该供应商下关联的模型后再删除');
    }
    await this.bizDb.execute('DELETE FROM ai_providers WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }

  @Post('/batchToggle', { summary: '批量启用或停用供应商' })
  async batchToggle(@Body() body: { ids?: string[]; enabled?: boolean }) {
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(v => String(v).trim()).filter(Boolean))] : [];
    if (!ids.length) throw new CoolCommException('请先勾选要操作的供应商');
    if (typeof body.enabled !== 'boolean') throw new CoolCommException('请指定启用或停用状态');
    const ph = ids.map(() => '?').join(',');
    const res = await this.bizDb.execute(
      `UPDATE ai_providers SET enabled=?, updated_at=? WHERE id IN (${ph})`,
      [body.enabled ? 1 : 0, new Date().toISOString(), ...ids]
    );
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ affected: res.affectedRows, ...refresh });
  }

  @Post('/test', { summary: '测试供应商连通性' })
  async test(@Body('id') id: string) {
    const cleanId = String(id || '').trim();
    const row = await this.bizDb.first<any>(
      'SELECT id, base_url AS baseUrl, encrypted_api_key AS encryptedApiKey FROM ai_providers WHERE id = ?',
      [cleanId]
    );
    if (!row) throw new CoolCommException('未找到该供应商');
    const apiKey = decryptProviderApiKey(row.id, row.encryptedApiKey) || envKeyForProvider(row.id);
    if (!apiKey) {
      return this.ok({ ok: false, latencyMs: 0, modelCount: 0, sampleModels: [], error: '未配置数据库密文密钥或环境变量密钥' });
    }
    const probeUrl = deriveProbeUrl(row.baseUrl);
    const started = Date.now();
    try {
      const res = await fetch(probeUrl, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      const latencyMs = Date.now() - started;
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        return this.ok({ ok: false, status: res.status, latencyMs, probeUrl, error: `上游返回 HTTP ${res.status}：${text.slice(0, 160)}` });
      }
      let ids: string[] = [];
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed?.data)) ids = parsed.data.map((m: any) => String(m.id || '')).filter(Boolean);
      } catch {}
      return this.ok({ ok: true, status: res.status, latencyMs, probeUrl, modelCount: ids.length, sampleModels: ids.slice(0, 12) });
    } catch (err: any) {
      return this.ok({ ok: false, latencyMs: Date.now() - started, probeUrl, error: err?.message || '连接超时' });
    }
  }
}
