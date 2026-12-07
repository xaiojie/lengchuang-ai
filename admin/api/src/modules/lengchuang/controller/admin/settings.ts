import { Body, Inject, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { Context } from '@midwayjs/koa';
import { encryptProviderApiKey, LengchuangBusinessDbService } from '../../service/business-db';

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
    const authIpDailyRegisterLimit = Math.max(0, Math.min(100, Math.trunc(Number(body.authIpDailyRegisterLimit ?? 2) || 0)));
    const authIpBonusLimit = Math.max(0, Math.min(100, Math.trunc(Number(body.authIpBonusLimit ?? 1) || 0)));
    const mailProvider = String(body.mailProvider || 'smtp').toLowerCase() === 'resend' ? 'resend' : 'smtp';
    const mailSmtpPort = Math.max(1, Math.min(65535, Math.trunc(Number(body.mailSmtpPort || 465) || 465)));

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
      ['video_studio_enabled', body.videoStudioEnabled === false ? 'false' : 'true', '是否在工作台显示并启用「AI 视频」栏目'],
      // Registration anti-abuse & email verification settings
      ['auth_require_email_verify', body.authRequireEmailVerify === false ? 'false' : 'true', '新用户注册是否强制校验邮箱 6 位验证码'],
      ['auth_require_captcha', body.authRequireCaptcha === false ? 'false' : 'true', '发送邮箱验证码及注册前是否强制通过内置 SVG 图形验证码'],
      ['auth_block_disposable_email', body.authBlockDisposableEmail === false ? 'false' : 'true', '拦截一次性临时邮箱域名及 + 别名套娃注册'],
      ['auth_only_mainstream_email', body.authOnlyMainstreamEmail ? 'true' : 'false', '严格模式：仅允许主流邮箱服务商及白名单域名注册'],
      ['auth_email_domain_whitelist', String(body.authEmailDomainWhitelist ?? '').trim().slice(0, 1000), '额外放行的邮箱域名白名单（逗号分隔）'],
      ['auth_email_domain_blacklist', String(body.authEmailDomainBlacklist ?? '').trim().slice(0, 1000), '额外拦截的邮箱域名黑名单（逗号分隔）'],
      ['auth_ip_daily_register_limit', String(authIpDailyRegisterLimit), '同一 IP 24 小时内最多允许注册账号数（0 为不限制）'],
      ['auth_ip_bonus_limit', String(authIpBonusLimit), '同一 IP 最多允许领取新人赠积分的账号数（0 为不限制）'],
      // Mail delivery settings
      ['mail_provider', mailProvider, '发信通道：smtp 或 resend'],
      ['mail_from_name', String(body.mailFromName ?? '棱创AI').trim().slice(0, 64) || '棱创AI', '系统验证邮件发件人显示名称'],
      ['mail_from_email', String(body.mailFromEmail ?? '').trim().slice(0, 191), '系统验证邮件发件人邮箱地址'],
      ['mail_smtp_host', String(body.mailSmtpHost ?? '').trim().slice(0, 191), 'SMTP 服务器地址'],
      ['mail_smtp_port', String(mailSmtpPort), 'SMTP 端口'],
      ['mail_smtp_secure', body.mailSmtpSecure === false ? 'false' : 'true', 'SMTP 是否启用 SSL/TLS 直连'],
      ['mail_smtp_user', String(body.mailSmtpUser ?? '').trim().slice(0, 191), 'SMTP 登录用户名/邮箱账号'],
    ];

    const newSmtpPass = typeof body.mailSmtpPass === 'string' ? body.mailSmtpPass.trim() : '';
    if (newSmtpPass) {
      entries.push([
        'mail_smtp_pass_encrypted',
        encryptProviderApiKey('mail:smtp', newSmtpPass),
        'SMTP 授权码/密码（AES-256-GCM 密文）',
      ]);
    }

    const newResendKey = typeof body.mailResendApiKey === 'string' ? body.mailResendApiKey.trim() : '';
    if (newResendKey) {
      entries.push([
        'mail_resend_api_key_encrypted',
        encryptProviderApiKey('mail:resend', newResendKey),
        'Resend API Key（AES-256-GCM 密文）',
      ]);
    }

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

  @Post('/testMail', { summary: '通过主站发送验证测试邮件' })
  async testMail(@Body() body: any) {
    const to = String(body?.to ?? '').trim().toLowerCase();
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      throw new CoolCommException('请输入有效的测试收件邮箱地址');
    }
    const result = await this.bizDb.triggerWebMailTest(to);
    return this.ok(result);
  }

  @Post('/refreshCache', { summary: '强制刷新主站配置热缓存' })
  async refreshCache() {
    const refresh = await this.bizDb.notifyWebConfigRefresh();
    return this.ok(refresh);
  }
}
