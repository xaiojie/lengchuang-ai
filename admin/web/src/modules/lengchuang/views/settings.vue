<template>
	<div class="lc-page">
		<el-card shadow="never" style="max-width: 720px">
			<template #header>
				<strong>全局计费与系统运营参数</strong>
			</template>
			<el-form :model="form" label-width="180px" v-loading="loading">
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
					<el-input v-model="form.paymentNotifyBaseUrl" placeholder="https://lengchuang.papaclaoud.top" />
				</el-form-item>

				<el-form-item>
					<el-button type="primary" :loading="saving" @click="save">保存并立即同步主站</el-button>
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
	imageStudioEnabled: true
});

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/settings/get');
		Object.assign(form, res);
	} catch (err: any) {
		ElMessage.error(err?.message || '读取失败');
	} finally {
		loading.value = false;
	}
}

async function save() {
	saving.value = true;
	try {
		const res = await lcApi.post('/settings/save', form);
		if (res.settings) Object.assign(form, res.settings);
		ElMessage.success(`配置已保存（${res.note || '已生效'}）`);
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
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
</style>
