<template>
	<div class="lc-page">
		<el-card shadow="never" style="max-width: 820px">
			<template #header>
				<strong>全局计费与系统运营参数</strong>
			</template>
			<el-form :model="form" label-width="190px" v-loading="loading">
				<el-form-item label="全局默认扣费倍率">
					<el-input v-model="form.globalBillingMultiplier" style="width: 220px" />
					<div class="text-xs text-gray-400 ml-3">未设单模型倍率时生效（如 1.5 表示 1.5 倍官方价）</div>
				</el-form-item>
				<el-form-item label="积分汇率（元 → 积分）">
					<el-input-number v-model="form.creditsPerYuan" :min="1" :max="100000" />
					<div class="text-xs text-gray-400 ml-3">默认 100（1 元 = 100 积分）</div>
				</el-form-item>
				<el-form-item label="新用户注册赠积分">
					<el-input-number v-model="form.registerBonusCredits" :min="0" :max="1000000" />
				</el-form-item>
				<el-form-item label="发起对话最低可用积分">
					<el-input-number v-model="form.minCreditsToStart" :min="0" :max="100000" />
				</el-form-item>
				<el-form-item label="试运营免扣费总开关">
					<el-switch
						v-model="form.trialFreeMode"
						active-text="试运营免扣费"
						inactive-text="正式真实扣费"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						开启时：后台照常核算官方成本与应收，但不扣减用户积分余额且不触发 402 余额拦截；关闭后即刻进入真实扣费。
					</div>
				</el-form-item>

				<el-form-item label="工作台 AI 生图栏目">
					<el-switch
						v-model="form.imageStudioEnabled"
						active-text="开启展示"
						inactive-text="隐藏关闭"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						控制用户工作台左侧菜单是否展示「AI 生图」栏目；关闭后将同时隐藏入口并拒绝生图请求，随时可在「生图模型管理」页一键切换。
					</div>
				</el-form-item>

				<el-form-item label="工作台 AI 视频栏目">
					<el-switch
						v-model="form.videoStudioEnabled"
						active-text="开启展示"
						inactive-text="隐藏关闭"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						控制用户工作台左侧菜单是否展示「AI 视频（MiniMax 海螺）」栏目；关闭后将同时隐藏入口并拒绝视频生成请求，也可在「视频模型管理」页一键切换。
					</div>
				</el-form-item>

				<el-divider content-position="left">注册门槛与防薅羊毛风控</el-divider>

				<el-form-item label="强制邮箱 6 位验证码">
					<el-switch
						v-model="form.authRequireEmailVerify"
						active-text="强制验证"
						inactive-text="暂不验证"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						开启后：新用户注册必须先通过下方发信通道接收 6 位邮箱验证码，杜绝随便填假邮箱（如 222@16.com）白嫖新人额度。
					</div>
				</el-form-item>

				<el-form-item label="图形验证码防刷">
					<el-switch
						v-model="form.authRequireCaptcha"
						active-text="开启图形码"
						inactive-text="关闭"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						发送邮箱验证码（或关闭邮箱验证时直接注册）前需输入内置 4 位 SVG 图形验证码，防止脚本刷爆发信额度。
					</div>
				</el-form-item>

				<el-form-item label="拦截临时邮箱与 + 别名">
					<el-switch
						v-model="form.authBlockDisposableEmail"
						active-text="拦截临时邮"
						inactive-text="不拦截"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						自动拦截常见一次性接码邮箱（如 10minutemail、yopmail、2925.com 等）、无 MX 记录假域名以及带 + 号的邮箱别名套娃。
					</div>
				</el-form-item>

				<el-form-item label="仅允许主流邮箱注册">
					<el-switch
						v-model="form.authOnlyMainstreamEmail"
						active-text="仅主流+白名单"
						inactive-text="允许常规域名"
					/>
					<div class="text-xs text-gray-400 w-full mt-1">
						严格模式：仅放行 QQ / 163 / 126 / Foxmail / Gmail / Outlook / iCloud / 阿里云 / 139 等主流邮箱与下方白名单企业域名。
					</div>
				</el-form-item>

				<el-form-item label="同 IP 24小时注册上限">
					<el-input-number v-model="form.authIpDailyRegisterLimit" :min="0" :max="100" />
					<div class="text-xs text-gray-400 ml-3">默认 2 个（填 0 表示不限制）</div>
				</el-form-item>

				<el-form-item label="同 IP 新人赠分上限">
					<el-input-number v-model="form.authIpBonusLimit" :min="0" :max="100" />
					<div class="text-xs text-gray-400 ml-3">默认 1 个（近 30 天内同 IP 超出次数的账号可注册，但不再送免费新人积分）</div>
				</el-form-item>

				<el-form-item label="邮箱域名白名单">
					<el-input
						v-model="form.authEmailDomainWhitelist"
						placeholder="逗号分隔，如 company.com, studio.cn（白名单不受临时邮/主流限制）"
					/>
				</el-form-item>

				<el-form-item label="邮箱域名黑名单">
					<el-input
						v-model="form.authEmailDomainBlacklist"
						placeholder="逗号分隔，额外封禁的恶意邮箱域名"
					/>
				</el-form-item>

				<el-divider content-position="left">验证邮件发信服务（SMTP / Resend）</el-divider>

				<el-form-item label="发信通道">
					<el-radio-group v-model="form.mailProvider">
						<el-radio-button value="smtp">通用 SMTP（QQ / 163 / 阿里 / 腾讯企业邮）</el-radio-button>
						<el-radio-button value="resend">Resend HTTP API</el-radio-button>
					</el-radio-group>
				</el-form-item>

				<el-form-item label="发件人显示名称">
					<el-input v-model="form.mailFromName" placeholder="棱创AI" style="max-width: 260px" />
				</el-form-item>

				<el-form-item label="发件人邮箱地址">
					<el-input v-model="form.mailFromEmail" placeholder="如 noreply@prism-ai.cn 或你的 QQ/163 邮箱" />
				</el-form-item>

				<template v-if="form.mailProvider === 'smtp'">
					<el-form-item label="常用 SMTP 快捷填充">
						<div class="lc-preset-row">
							<el-button size="small" @click="applySmtpPreset('smtp.qq.com', 465, true)">QQ 邮箱</el-button>
							<el-button size="small" @click="applySmtpPreset('smtp.163.com', 465, true)">163 邮箱</el-button>
							<el-button size="small" @click="applySmtpPreset('smtp.exmail.qq.com', 465, true)">腾讯企业邮</el-button>
							<el-button size="small" @click="applySmtpPreset('smtp.qiye.aliyun.com', 465, true)">阿里企业邮</el-button>
							<el-button size="small" @click="applySmtpPreset('smtpdm.aliyun.com', 465, true)">阿里云邮件推送</el-button>
						</div>
					</el-form-item>
					<el-form-item label="SMTP 服务器">
						<el-input v-model="form.mailSmtpHost" placeholder="如 smtp.qq.com / smtpdm.aliyun.com" />
					</el-form-item>
					<el-form-item label="SMTP 端口与加密">
						<el-input-number v-model="form.mailSmtpPort" :min="1" :max="65535" />
						<el-switch
							v-model="form.mailSmtpSecure"
							class="ml-4"
							active-text="SSL/TLS 直连 (465)"
							inactive-text="STARTTLS (587)"
						/>
					</el-form-item>
					<el-form-item label="SMTP 登录账号">
						<el-input v-model="form.mailSmtpUser" placeholder="通常与发件人邮箱一致" />
					</el-form-item>
					<el-form-item label="SMTP 授权码 / 密码">
						<el-input
							v-model="form.mailSmtpPass"
							type="password"
							show-password
							:placeholder="form.mailSmtpPassConfigured ? `已加密保存（${form.mailSmtpPassMasked || '****'}），留空保持不变` : '输入邮箱 SMTP 授权码或密码'"
						/>
					</el-form-item>
				</template>

				<template v-else>
					<el-form-item label="Resend API Key">
						<el-input
							v-model="form.mailResendApiKey"
							type="password"
							show-password
							:placeholder="form.mailResendKeyConfigured ? `已加密保存（${form.mailResendKeyMasked || '****'}），留空保持不变` : '输入 re_ 开头的 Resend API Key'"
						/>
					</el-form-item>
				</template>

				<el-form-item label="测试发信连通性">
					<div class="lc-test-mail-row">
						<el-input
							v-model="testMailTo"
							placeholder="输入用于接收测试邮件的邮箱地址"
							style="max-width: 300px"
						/>
						<el-button type="success" plain :loading="testingMail" @click="handleTestMail">
							保存并发送测试邮件
						</el-button>
					</div>
				</el-form-item>

				<el-divider content-position="left">支付渠道与回调配置</el-divider>

				<el-form-item label="启用微信支付">
					<el-switch v-model="form.wechatPayEnabled" />
				</el-form-item>
				<el-form-item v-if="form.wechatPayEnabled" label="微信商户号 (MchID)">
					<el-input v-model="form.wechatMchId" placeholder="如 1600000000" />
				</el-form-item>
				<el-form-item v-if="form.wechatPayEnabled" label="微信 AppID">
					<el-input v-model="form.wechatAppId" placeholder="wx..." />
				</el-form-item>
				<el-form-item label="启用支付宝">
					<el-switch v-model="form.alipayEnabled" />
				</el-form-item>
				<el-form-item v-if="form.alipayEnabled" label="支付宝 AppID">
					<el-input v-model="form.alipayAppId" placeholder="202100..." />
				</el-form-item>
				<el-form-item label="回调基准域名">
					<el-input v-model="form.paymentNotifyBaseUrl" placeholder="https://prism-ai.cn/ai" />
				</el-form-item>

				<el-form-item>
					<el-button type="primary" :loading="saving" @click="save(false)">保存并立即同步主站</el-button>
					<el-button :loading="refreshing" @click="forceRefresh">仅强制刷新主站缓存</el-button>
				</el-form-item>
			</el-form>
		</el-card>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';

const loading = ref(false);
const saving = ref(false);
const refreshing = ref(false);
const testingMail = ref(false);
const testMailTo = ref('');

const form = reactive({
	creditsPerYuan: 100,
	globalBillingMultiplier: '1.5',
	trialFreeMode: true,
	registerBonusCredits: 300,
	minCreditsToStart: 5,
	wechatPayEnabled: false,
	wechatMchId: '',
	wechatAppId: '',
	alipayEnabled: false,
	alipayAppId: '',
	paymentNotifyBaseUrl: '',
	imageStudioEnabled: true,
	videoStudioEnabled: true,
	// Registration anti-abuse & email verification
	authRequireEmailVerify: true,
	authRequireCaptcha: true,
	authBlockDisposableEmail: true,
	authOnlyMainstreamEmail: false,
	authEmailDomainWhitelist: '',
	authEmailDomainBlacklist: '',
	authIpDailyRegisterLimit: 2,
	authIpBonusLimit: 1,
	// Mail delivery
	mailProvider: 'smtp' as 'smtp' | 'resend',
	mailFromName: '棱创AI',
	mailFromEmail: '',
	mailSmtpHost: '',
	mailSmtpPort: 465,
	mailSmtpSecure: true,
	mailSmtpUser: '',
	mailSmtpPass: '',
	mailSmtpPassConfigured: false,
	mailSmtpPassMasked: '' as string | null,
	mailResendApiKey: '',
	mailResendKeyConfigured: false,
	mailResendKeyMasked: '' as string | null
});

function applySmtpPreset(host: string, port: number, secure: boolean) {
	form.mailSmtpHost = host;
	form.mailSmtpPort = port;
	form.mailSmtpSecure = secure;
}

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/settings/get');
		Object.assign(form, res, { mailSmtpPass: '', mailResendApiKey: '' });
	} catch (err: any) {
		ElMessage.error(err?.message || '读取失败');
	} finally {
		loading.value = false;
	}
}

async function save(silent = false) {
	saving.value = true;
	try {
		const res = await lcApi.post('/settings/save', form);
		if (res.settings) {
			Object.assign(form, res.settings, { mailSmtpPass: '', mailResendApiKey: '' });
		}
		if (!silent) {
			ElMessage.success(`配置已保存（${res.note || '已生效'}）`);
		}
		return true;
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
		return false;
	} finally {
		saving.value = false;
	}
}

async function handleTestMail() {
	const to = testMailTo.value.trim();
	if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
		ElMessage.warning('请先填写有效的测试收件邮箱地址');
		return;
	}
	testingMail.value = true;
	try {
		const ok = await save(true);
		if (!ok) return;
		const res = await lcApi.post('/settings/testMail', { to });
		ElMessage.success(`测试邮件已通过 ${res.provider || form.mailProvider} 发送至 ${res.to || to}，请查收！`);
	} catch (err: any) {
		ElMessage.error(err?.message || '测试发信失败');
	} finally {
		testingMail.value = false;
	}
}

async function forceRefresh() {
	refreshing.value = true;
	try {
		const res = await lcApi.post('/settings/refreshCache');
		ElMessage.success(res.note || '已通知主站刷新');
	} catch (err: any) {
		ElMessage.error(err?.message || '刷新失败');
	} finally {
		refreshing.value = false;
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
.lc-preset-row { display: flex; flex-wrap: wrap; gap: 6px; }
.lc-test-mail-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; width: 100%; }
</style>
