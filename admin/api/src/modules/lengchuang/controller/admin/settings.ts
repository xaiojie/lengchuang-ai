import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { LengchuangBusinessDbService } from '../../service/business-db';

@CoolController()
export class AdminLengchuangSettingsController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  @Inject()
  ctx: Context;

  @Post('/get', { summary: '读取全局计费与运营参数' })
  async get() {
    const settings = await this.bizDb.getCommercialSettings();
    return this.ok(settings);
  }

  @Post('/save', { summary: '保存全局计费与运营参数' })
  async save(@Body() body: any) {
    const creditsPerYuan = Math.trunc(Number(body.creditsPerYuan));
    if (!Number.isFinite(creditsPerYuan) || creditsPerYuan < 1 || creditsPerYuan > 100_000) {
      throw new CoolCommException('积分汇率需为 1-100,000 之间的整数');
    }
    const mult = String(body.globalBillingMultiplier ?? '').trim();
    if (!/^(0|[1-9]\d{0,4})(\.\d{1,4})?$/.test(mult) || Number(mult) <= 0) {
      throw new CoolCommException('全局扣费倍率需大于 0');
    }
    const trialFreeMode = Boolean(body.trialFreeMode);
    const registerBonusCredits = Math.max(0, Math.trunc(Number(body.registerBonusCredits) || 0));
    const minCreditsToStart = Math.max(0, Math.trunc(Number(body.minCreditsToStart) || 0));
    const operator = (this.ctx as any).admin?.username || 'admin';
    const nowIso = new Date().toISOString();

    const entries: Array<[string, string, string]> = [
      ['credits_per_yuan', String(creditsPerYuan), '积分汇率（每 1 元对应积分数）'],
      ['global_billing_multiplier', mult, '全局默认扣费倍率'],
      ['trial_free_mode', trialFreeMode ? 'true' : 'false', '试运营免扣费总开关'],
      ['register_bonus_credits', String(registerBonusCredits), '新用户注册赠送体验积分数'],
      ['min_credits_to_start', String(minCreditsToStart), '关闭试运营后发起对话最低可用积分'],
      ['wechat_pay_enabled', body.wechatPayEnabled ? 'true' : 'false', '启用微信支付渠道'],
      ['wechat_mch_id', String(body.wechatMchId ?? '').trim().slice(0, 64), '微信支付商户号'],
      ['wechat_app_id', String(body.wechatAppId ?? '').trim().slice(0, 64), '微信支付 AppID'],
      ['alipay_enabled', body.alipayEnabled ? 'true' : 'false', '启用支付宝渠道'],
      ['alipay_app_id', String(body.alipayAppId ?? '').trim().slice(0, 64), '支付宝 AppID'],
      ['payment_notify_base_url', String(body.paymentNotifyBaseUrl ?? '').trim().slice(0, 255), '支付回调公网域名基准地址'],
      ['image_studio_enabled', body.imageStudioEnabled === false ? 'false' : 'true', '是否在工作台显示并启用「AI 生图」栏目'],
    ];

    await this.bizDb.transaction(async conn => {
      for (const [key, val, desc] of entries) {
        await conn.execute(
          `INSERT INTO system_settings (setting_key, setting_value, description, updated_by, updated_at)
           VALUES (?,?,?,?,?)
           ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)`,
          [key, val, desc, operator, nowIso]
        );
      }
    });

    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok({
      settings: await this.bizDb.getCommercialSettings(),
      ...refresh,
    });
  }

  @Post('/refreshCache', { summary: '强制刷新主站配置热缓存' })
  async refreshCache() {
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok(refresh);
  }
}
