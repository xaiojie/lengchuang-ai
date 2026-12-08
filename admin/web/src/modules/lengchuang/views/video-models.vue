<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div>
						<strong>AI 视频模型管理（Seedance / MiniMax 多引擎 · 支持独立或复用密钥）</strong>
						<div class="text-xs text-gray-400 mt-1">
							支持 Seedance（单模型独立密钥）与 MiniMax 海螺（复用统一供应商密钥），仅用于工作台「AI 视频」板块，与对话/生图模型完全独立。
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-3">
						<div class="flex items-center gap-2 px-3 py-1.5 rounded border border-gray-200 bg-gray-50">
							<span class="text-xs text-gray-600 font-medium">工作台「AI 视频」栏目</span>
							<el-switch
								v-model="featureEnabled"
								:loading="togglingFeature"
								active-text="已开启"
								inactive-text="已隐藏"
								inline-prompt
								@change="toggleFeature"
							/>
						</div>
						<el-button @click="load" :loading="loading">刷新</el-button>
						<el-button type="primary" @click="openCreate">新增视频模型</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="视频模型" min-width="205">
					<template #default="{ row }">
						<div class="flex items-center gap-1.5">
							<strong>{{ row.displayName }}</strong>
							<el-tag v-if="row.isDefault" type="success" size="small">默认</el-tag>
						</div>
						<div class="text-xs text-gray-400 mt-0.5">
							<code>{{ row.id }}</code>
						</div>
					</template>
				</el-table-column>

				<el-table-column label="所属供应商 / 密钥" min-width="210">
					<template #default="{ row }">
						<div class="flex items-center gap-1.5">
							<span>{{ row.providerName }}</span>
							<el-tag v-if="!row.providerLinked" type="warning" size="small">未绑定供应商</el-tag>
							<el-tag v-else-if="!row.providerEnabled" type="danger" size="small">供应商已停用</el-tag>
						</div>
						<div class="text-xs text-gray-400 mt-0.5">
							<template v-if="row.maskedKey">
								{{ row.hasModelKey ? '独立密钥' : '复用密钥' }} <code>{{ row.maskedKey }}</code>
							</template>
							<el-tag v-else type="danger" size="small">请配置模型独立密钥或供应商 Key</el-tag>
						</div>
					</template>
				</el-table-column>

				<el-table-column label="模式 / 规格" min-width="200">
					<template #default="{ row }">
						<div class="flex flex-wrap gap-1 mb-1">
							<el-tag v-for="m in row.modes" :key="m" size="small" :type="m === 't2v' ? 'primary' : 'success'" effect="plain">
								{{ m === 't2v' ? '文生视频' : '图生视频' }}
							</el-tag>
						</div>
						<div class="text-xs text-gray-400">
							{{ row.resolutions.join(' / ') }} · {{ row.durations.map((d: number) => `${d}s`).join(' / ') }}
						</div>
					</template>
				</el-table-column>

				<el-table-column prop="resolvedBaseUrl" label="生效视频接口" min-width="220" show-overflow-tooltip>
					<template #default="{ row }">
						<span class="text-xs">{{ row.resolvedBaseUrl }}</span>
					</template>
				</el-table-column>

				<el-table-column label="计费 / 门槛" width="125" align="center">
					<template #default="{ row }">
						<div><strong>{{ row.creditsPerVideo }}</strong> 积分/条</div>
						<div class="text-xs text-gray-400">最低 {{ row.minTier.toUpperCase() }}</div>
					</template>
				</el-table-column>

				<el-table-column prop="totalGenerated" label="累计生成" width="80" align="center" />

				<el-table-column label="上架状态" width="85" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="Boolean(row.enabled)"
							:loading="togglingId === row.id"
							inline-prompt
							active-text="开"
							inactive-text="关"
							@change="(val: any) => toggleEnabled(row, Boolean(val))"
						/>
					</template>
				</el-table-column>

				<el-table-column label="操作" width="145" fixed="right">
					<template #default="{ row }">
						<el-button size="small" @click="openEdit(row)">编辑</el-button>
						<el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-dialog v-model="dialogVisible" :title="isCreate ? '新增视频模型' : `编辑视频模型：${form.displayName}`" width="620px">
			<el-form :model="form" label-width="115px">
				<el-form-item v-if="isCreate" label="快捷预设">
					<div class="flex flex-wrap gap-1.5">
						<el-button
							v-for="p in MINIMAX_PRESETS"
							:key="p.modelId"
							size="small"
							plain
							@click="applyPreset(p)"
						>
							{{ p.displayName }}
						</el-button>
					</div>
				</el-form-item>

				<el-form-item label="关联供应商" required>
					<el-select v-model="form.providerId" placeholder="选择供应商（推荐 minimax）" style="width: 100%">
						<el-option
							v-for="p in providers"
							:key="p.id"
							:label="`${p.name} (${p.id})${p.maskedKey ? '' : ' · 未配密钥'}`"
							:value="p.id"
						/>
					</el-select>
				</el-form-item>

				<el-form-item label="上游模型 ID" required>
					<el-input v-model="form.modelId" placeholder="例如 MiniMax-Hailuo-2.3 / MiniMax-Hailuo-2.3-Fast" :disabled="!isCreate" />
				</el-form-item>

				<el-form-item label="前台展示名" required>
					<el-input v-model="form.displayName" placeholder="例如 海螺 Hailuo 2.3" />
				</el-form-item>

				<el-form-item label="支持模式">
					<el-checkbox-group v-model="form.modes">
						<el-checkbox value="t2v">文生视频 (T2V)</el-checkbox>
						<el-checkbox value="i2v">首帧图生视频 (I2V)</el-checkbox>
					</el-checkbox-group>
				</el-form-item>

				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="支持清晰度">
							<el-checkbox-group v-model="form.resolutions">
								<el-checkbox value="480p">480p</el-checkbox>
								<el-checkbox value="720p">720p</el-checkbox>
								<el-checkbox value="1080p">1080p</el-checkbox>
								<el-checkbox value="480P">480P</el-checkbox>
								<el-checkbox value="768P">768P</el-checkbox>
								<el-checkbox value="1080P">1080P</el-checkbox>
								<el-checkbox value="2K">2K</el-checkbox>
							</el-checkbox-group>
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="支持时长(秒)">
							<el-checkbox-group v-model="form.durations">
								<el-checkbox :value="5">5 秒</el-checkbox>
								<el-checkbox :value="6">6 秒</el-checkbox>
								<el-checkbox :value="8">8 秒</el-checkbox>
								<el-checkbox :value="10">10 秒</el-checkbox>
								<el-checkbox :value="12">12 秒</el-checkbox>
								<el-checkbox :value="15">15 秒</el-checkbox>
							</el-checkbox-group>
						</el-form-item>
					</el-col>
				</el-row>

				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="单条扣费积分">
							<el-input-number v-model="form.creditsPerVideo" :min="0" :max="100000" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="最低会员门槛">
							<el-select v-model="form.minTier" style="width: 100%">
								<el-option label="FREE（全部用户）" value="free" />
								<el-option label="VIP 及以上" value="vip" />
								<el-option label="PRO 专享" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
				</el-row>

				<el-form-item label="自定义网关">
					<el-input v-model="form.customBaseUrl" placeholder="留空自动复用供应商地址（Seedance 填完整 fireseries URL）" />
				</el-form-item>

				<el-form-item label="独立 API Key">
					<el-input
						v-model="form.apiKey"
						type="password"
						show-password
						autocomplete="new-password"
						:placeholder="form.hasModelKey ? `已配置独立密钥（${form.maskedKey}），留空保持不变` : '选填：独立覆盖供应商密钥（Seedance 建议按模型单配）'"
					/>
				</el-form-item>

				<el-form-item label="简介说明">
					<el-input v-model="form.description" type="textarea" :rows="2" placeholder="一句话介绍该模型特色" />
				</el-form-item>

				<el-row :gutter="12">
					<el-col :span="8">
						<el-form-item label="排序权重">
							<el-input-number v-model="form.sortOrder" :min="0" :max="9999" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="8">
						<el-form-item label="默认选中">
							<el-switch v-model="form.isDefault" />
						</el-form-item>
					</el-col>
					<el-col :span="8">
						<el-form-item label="立即上架">
							<el-switch v-model="form.enabled" />
						</el-form-item>
					</el-col>
				</el-row>
			</el-form>
			<template #footer>
				<el-button @click="dialogVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="save">保存并同步主站</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const MINIMAX_PRESETS = [
	{
		providerId: 'seedance',
		modelId: 'Seedance-2.0-Mini-Atlas',
		displayName: 'Seedance 2.0 Mini',
		customBaseUrl: 'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
		modes: ['t2v', 'i2v'],
		resolutions: ['480p', '720p'],
		durations: [5, 8, 10, 12],
		creditsPerVideo: 100,
		description: 'Seedance 2.0 轻量高性价比版本，支持文生/图生视频与原生音画同步。'
	},
	{
		providerId: 'seedance',
		modelId: 'Seedance-2.0-Atlas',
		displayName: 'Seedance 2.0 品质版',
		customBaseUrl: 'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
		modes: ['t2v', 'i2v'],
		resolutions: ['480p', '720p', '1080p'],
		durations: [5, 8, 10, 12],
		creditsPerVideo: 260,
		description: 'Seedance 2.0 品质版，最高 1080p 超清与音视频联合生成。'
	},
	{
		providerId: 'seedance',
		modelId: 'Seedance-2.5-Atlas',
		displayName: 'Seedance 2.5 旗舰版',
		customBaseUrl: 'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
		modes: ['t2v', 'i2v'],
		resolutions: ['480p', '720p', '1080p'],
		durations: [5, 8, 10, 12, 15],
		creditsPerVideo: 400,
		description: 'Seedance 2.5 长叙事旗舰版，精细化运镜与多模态音画控制。'
	},
	{
		providerId: 'minimax',
		modelId: 'MiniMax-H3',
		displayName: 'MiniMax H3 旗舰版',
		modes: ['t2v', 'i2v'],
		resolutions: ['768P', '2K'],
		durations: [5, 8, 10, 15],
		creditsPerVideo: 100,
		description: '最新一代全模态视频旗舰，支持原生 32kHz 立体声音画同步、最高 2K 超清与 5~15 秒长镜头。'
	},
	{
		modelId: 'MiniMax-H3-Highspeed',
		displayName: 'MiniMax H3 高速版',
		modes: ['t2v', 'i2v'],
		resolutions: ['480P', '768P'],
		durations: [5, 8, 10, 15],
		creditsPerVideo: 65,
		description: 'MiniMax H3 高速版本，兼顾原生音画质量与极速出片。'
	},
	{
		modelId: 'MiniMax-H3-Lite',
		displayName: 'MiniMax H3 轻量版',
		modes: ['t2v', 'i2v'],
		resolutions: ['480P', '768P'],
		durations: [5, 8, 10],
		creditsPerVideo: 45,
		description: 'MiniMax H3 轻量高性价比版本，适合日常短视频创意试片。'
	},
	{
		modelId: 'MiniMax-Hailuo-2.3',
		displayName: '海螺 Hailuo 2.3',
		modes: ['t2v', 'i2v'],
		resolutions: ['768P', '1080P'],
		durations: [6, 10],
		creditsPerVideo: 80,
		description: 'MiniMax 最新旗舰视频模型，支持文生视频与首帧图生视频，物理运动自然、电影级光影质感。'
	},
	{
		modelId: 'MiniMax-Hailuo-2.3-Fast',
		displayName: '海螺 Hailuo 2.3 Fast',
		modes: ['i2v'],
		resolutions: ['768P', '1080P'],
		durations: [6, 10],
		creditsPerVideo: 55,
		description: 'MiniMax 高速图生视频模型，响应更快、性价比更高。'
	},
	{
		modelId: 'MiniMax-Hailuo-02',
		displayName: '海螺 Hailuo 02',
		modes: ['t2v', 'i2v'],
		resolutions: ['768P', '1080P'],
		durations: [6, 10],
		creditsPerVideo: 60,
		description: '经典高性价比影视级视频模型，支持专业运镜指令。'
	},
	{
		modelId: 'T2V-01-Director',
		displayName: '海螺 T2V-01 导演版',
		modes: ['t2v'],
		resolutions: ['768P'],
		durations: [6],
		creditsPerVideo: 45,
		description: '经典导演运镜文生视频模型，支持多种镜头运动组合。'
	},
	{
		modelId: 'I2V-01-Director',
		displayName: '海螺 I2V-01 导演版',
		modes: ['i2v'],
		resolutions: ['768P'],
		durations: [6],
		creditsPerVideo: 45,
		description: '经典导演运镜图生视频模型，由首帧图片精准延展动态画面。'
	}
];

const list = ref<any[]>([]);
const providers = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const togglingId = ref('');
const featureEnabled = ref(true);
const togglingFeature = ref(false);
const dialogVisible = ref(false);
const isCreate = ref(true);

const form = reactive({
	id: '',
	providerId: 'seedance',
	modelId: '',
	displayName: '',
	description: '',
	customBaseUrl: '',
	apiKey: '',
	hasModelKey: false,
	maskedKey: '',
	modes: ['t2v', 'i2v'] as string[],
	resolutions: ['480p', '720p'] as string[],
	durations: [5, 8, 10, 12] as number[],
	defaultResolution: '480p',
	defaultDuration: 5,
	creditsPerVideo: 100,
	minTier: 'free',
	isDefault: false,
	enabled: true,
	sortOrder: 100
});

function applyPreset(p: (typeof MINIMAX_PRESETS)[number]) {
	if ('providerId' in p && p.providerId) form.providerId = p.providerId;
	if ('customBaseUrl' in p && p.customBaseUrl) form.customBaseUrl = p.customBaseUrl;
	form.modelId = p.modelId;
	form.displayName = p.displayName;
	form.modes = [...p.modes];
	form.resolutions = [...p.resolutions];
	form.durations = [...p.durations];
	form.defaultResolution = p.resolutions[0] || '720p';
	form.defaultDuration = p.durations[0] || 5;
	form.creditsPerVideo = p.creditsPerVideo;
	form.description = p.description;
}

async function load() {
	loading.value = true;
	try {
		const [modelsRes, featRes, provRes] = await Promise.all([
			lcApi.post('/videoModels/list'),
			lcApi.post('/videoModels/feature'),
			lcApi.post('/providers/list')
		]);
		list.value = Array.isArray(modelsRes) ? modelsRes : [];
		featureEnabled.value = Boolean(featRes?.enabled);
		providers.value = Array.isArray(provRes) ? provRes : [];
	} catch (err: any) {
		ElMessage.error(err?.message || '加载视频模型失败');
	} finally {
		loading.value = false;
	}
}

async function toggleFeature(val: any) {
	const next = Boolean(val);
	togglingFeature.value = true;
	try {
		const res = await lcApi.post('/videoModels/toggleFeature', { enabled: next });
		featureEnabled.value = Boolean(res?.enabled ?? next);
		ElMessage.success(next ? '已开启工作台「AI 视频」栏目' : '已隐藏工作台「AI 视频」栏目');
	} catch (err: any) {
		featureEnabled.value = !next;
		ElMessage.error(err?.message || '切换失败');
	} finally {
		togglingFeature.value = false;
	}
}

function openCreate() {
	isCreate.value = true;
	Object.assign(form, {
		id: '',
		providerId: providers.value.some(p => p.id === 'seedance') ? 'seedance' : providers.value[0]?.id || 'seedance',
		modelId: '',
		displayName: '',
		description: '',
		customBaseUrl: '',
		apiKey: '',
		hasModelKey: false,
		maskedKey: '',
		modes: ['t2v', 'i2v'],
		resolutions: ['480p', '720p'],
		durations: [5, 8, 10, 12],
		defaultResolution: '480p',
		defaultDuration: 5,
		creditsPerVideo: 100,
		minTier: 'free',
		isDefault: false,
		enabled: true,
		sortOrder: 40
	});
	dialogVisible.value = true;
}

function openEdit(row: any) {
	isCreate.value = false;
	Object.assign(form, {
		id: row.id,
		providerId: row.providerId || 'seedance',
		modelId: row.modelId,
		displayName: row.displayName,
		description: row.description || '',
		customBaseUrl: row.customBaseUrl || '',
		apiKey: '',
		hasModelKey: Boolean(row.hasModelKey),
		maskedKey: row.maskedKey || '',
		modes: [...(row.modes || ['t2v', 'i2v'])],
		resolutions: [...(row.resolutions || ['480p', '720p'])],
		durations: [...(row.durations || [5, 8, 10, 12])],
		defaultResolution: row.defaultResolution || '480p',
		defaultDuration: Number(row.defaultDuration) || 5,
		creditsPerVideo: Number(row.creditsPerVideo) || 0,
		minTier: row.minTier || 'free',
		isDefault: Boolean(row.isDefault),
		enabled: Boolean(row.enabled),
		sortOrder: Number(row.sortOrder) || 100
	});
	dialogVisible.value = true;
}

async function save() {
	if (!form.modelId.trim() || !form.displayName.trim()) {
		ElMessage.warning('请填写模型 ID 和前台展示名');
		return;
	}
	saving.value = true;
	try {
		const res = await lcApi.post('/videoModels/save', {
			...form,
			id: isCreate.value ? `${form.providerId}/${form.modelId.trim()}` : form.id
		});
		ElMessage.success(`视频模型已保存（${res.note || '已同步'}）`);
		dialogVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function toggleEnabled(row: any, enabled: boolean) {
	togglingId.value = row.id;
	try {
		await lcApi.post('/videoModels/toggle', { id: row.id, enabled });
		row.enabled = enabled;
		ElMessage.success(enabled ? `已上架 ${row.displayName}` : `已下架 ${row.displayName}`);
	} catch (err: any) {
		ElMessage.error(err?.message || '切换失败');
	} finally {
		togglingId.value = '';
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除视频模型「${row.displayName}」？已有历史视频记录不会受影响。`, '删除确认', {
		type: 'warning'
	});
	try {
		await lcApi.post('/videoModels/delete', { id: row.id });
		ElMessage.success('已删除');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '删除失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
