import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { LengchuangBusinessDbService } from '../../service/business-db';

interface CaseModelTag {
  provider: 'deepseek' | 'moonshotai' | 'zhipu' | 'openai' | 'anthropic' | 'google';
  name: string;
}

function parseModelsJson(raw: unknown): CaseModelTag[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item): CaseModelTag => {
        const provider: CaseModelTag['provider'] =
          item.provider === 'moonshotai'
            ? 'moonshotai'
            : item.provider === 'zhipu'
              ? 'zhipu'
              : item.provider === 'openai'
                ? 'openai'
                : item.provider === 'anthropic'
                  ? 'anthropic'
                  : item.provider === 'google'
                    ? 'google'
                    : 'deepseek';
        return {
          provider,
          name: String(item.name || '').trim(),
        };
      })
      .filter(item => Boolean(item.name));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return parseModelsJson(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  return [];
}

@CoolController()
export class AdminLengchuangCasesController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Post('/list', { summary: '案例库列表' })
  async list(@Body() body: any = {}) {
    const keyword = String(body.keyWord || '').trim();
    const category = String(body.category || '').trim();
    const where: string[] = ['1=1'];
    const params: any[] = [];
    if (keyword) {
      where.push('(id LIKE ? OR title LIKE ? OR summary LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    const rows = await this.bizDb.query<any>(
      `SELECT id, title, category, summary, prompt, image_url AS imageUrl,
              cover_bg AS coverBg, preview_url AS previewUrl, stack,
              models_json AS modelsJson, show_on_home AS showOnHome,
              show_on_workspace AS showOnWorkspace, is_live AS isLive,
              enabled, sort_order AS sortOrder, created_at AS createdAt,
              updated_at AS updatedAt
         FROM showcase_cases
        WHERE ${where.join(' AND ')}
        ORDER BY sort_order ASC, created_at DESC`,
      params
    );
    return this.ok(
      rows.map(row => ({
        id: row.id,
        title: row.title,
        category: row.category,
        summary: row.summary,
        prompt: row.prompt,
        imageUrl: row.imageUrl,
        coverBg: row.coverBg || '',
        previewUrl: row.previewUrl || '',
        stack: row.stack || '',
        models: parseModelsJson(row.modelsJson),
        showOnHome: Boolean(row.showOnHome),
        showOnWorkspace: Boolean(row.showOnWorkspace),
        isLive: Boolean(row.isLive),
        enabled: Boolean(row.enabled),
        sortOrder: Number(row.sortOrder) || 100,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }))
    );
  }

  @Post('/save', { summary: '新增或更新案例' })
  async save(@Body() body: any) {
    const id = String(body.id || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(id)) {
      throw new CoolCommException('案例标识 ID 需为 2-63 位小写字母、数字、横线或下划线');
    }
    const title = String(body.title || '').trim();
    if (!title || title.length > 160) throw new CoolCommException('请填写 1-160 字符的案例标题');
    const category = String(body.category || '').trim() || '品牌官网';
    const summary = String(body.summary || '').trim();
    if (!summary) throw new CoolCommException('请填写案例简介');
    const prompt = String(body.prompt || '').trim();
    if (!prompt) throw new CoolCommException('请填写完整提示词');
    const imageUrl = String(body.imageUrl || '').trim();
    if (!imageUrl) throw new CoolCommException('请填写封面图片地址（如 /cases/xxx.jpg 或 https://...）');

    const coverBg = String(body.coverBg || '').trim() || null;
    const previewUrl = String(body.previewUrl || '').trim() || null;
    const stack = String(body.stack || '').trim().slice(0, 191);
    const models = parseModelsJson(body.models);
    const modelsJson = JSON.stringify(models);
    const showOnHome = body.showOnHome === undefined ? true : Boolean(body.showOnHome);
    const showOnWorkspace = body.showOnWorkspace === undefined ? true : Boolean(body.showOnWorkspace);
    const isLive = body.isLive === undefined ? Boolean(previewUrl) : Boolean(body.isLive);
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 100;
    const nowIso = new Date().toISOString();

    const existing = await this.bizDb.first<{ id: string }>(
      'SELECT id FROM showcase_cases WHERE id = ?',
      [id]
    );
    if (body.isCreate && existing) {
      throw new CoolCommException(`案例 ID ${id} 已存在`);
    }

    if (existing) {
      await this.bizDb.execute(
        `UPDATE showcase_cases
            SET title=?, category=?, summary=?, prompt=?, image_url=?, cover_bg=?,
                preview_url=?, stack=?, models_json=?, show_on_home=?,
                show_on_workspace=?, is_live=?, enabled=?, sort_order=?, updated_at=?
          WHERE id=?`,
        [
          title,
          category,
          summary,
          prompt,
          imageUrl,
          coverBg,
          previewUrl,
          stack,
          modelsJson,
          showOnHome ? 1 : 0,
          showOnWorkspace ? 1 : 0,
          isLive ? 1 : 0,
          enabled ? 1 : 0,
          sortOrder,
          nowIso,
          id,
        ]
      );
    } else {
      await this.bizDb.execute(
        `INSERT INTO showcase_cases
          (id, title, category, summary, prompt, image_url, cover_bg, preview_url, stack,
           models_json, show_on_home, show_on_workspace, is_live, enabled, sort_order, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          title,
          category,
          summary,
          prompt,
          imageUrl,
          coverBg,
          previewUrl,
          stack,
          modelsJson,
          showOnHome ? 1 : 0,
          showOnWorkspace ? 1 : 0,
          isLive ? 1 : 0,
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

  @Post('/toggle', { summary: '快捷切换案例展示开关' })
  async toggle(@Body() body: any) {
    const id = String(body.id || '').trim();
    if (!id) throw new CoolCommException('缺少案例 ID');
    const sets: string[] = [];
    const params: any[] = [];
    if (body.showOnHome !== undefined) {
      sets.push('show_on_home = ?');
      params.push(body.showOnHome ? 1 : 0);
    }
    if (body.showOnWorkspace !== undefined) {
      sets.push('show_on_workspace = ?');
      params.push(body.showOnWorkspace ? 1 : 0);
    }
    if (body.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(body.enabled ? 1 : 0);
    }
    if (!sets.length) throw new CoolCommException('未指定需要切换的开关字段');
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), id);
    await this.bizDb.execute(`UPDATE showcase_cases SET ${sets.join(', ')} WHERE id = ?`, params);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id, ...refresh });
  }

  @Post('/delete', { summary: '删除案例' })
  async delete(@Body('id') id = '') {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new CoolCommException('缺少案例 ID');
    await this.bizDb.execute('DELETE FROM showcase_cases WHERE id = ?', [cleanId]);
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({ id: cleanId, ...refresh });
  }
}
