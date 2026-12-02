<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div>
						<strong>AI 生图模型管理（独立于文本/视觉对话模型）</strong>
						<div class="text-xs text-gray-400 mt-1">
							专门管理工作台「AI 生图」栏目使用的 GPT Image / OpenAI 兼容生图模型、独立网关密钥与单张积分扣费。
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-3">
						<div class="flex items-center gap-2 px-3 py-1.5 rounded border border-gray-200 bg-gray-50">
							<span class="text-xs text-gray-600 font-medium">工作台「AI 生图」栏目</span>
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
						<el-button type="primary" @click="openForm()">新增生图模型</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="生图模型" min-width="200">
					<template #default="{ row }">
						<div class="flex items-center gap-1.5">
							<strong>{{ row.displayName }}</strong>
							<el-tag v-if="row.isDefault" type="success" size="small">默认</el-tag>
						</div>
						<div class="text-xs text-gray-400 mt-0.5">
							{{ row.providerName }} · <code>{{ row.modelId }}</code>
						</div>
					</template>
				</el-table-column>
				<el-table-column prop="baseUrl" label="生图 API 地址" min-width="230" show-overflow-tooltip />
				<el-table-column label="独立托管密钥" width="195">
					<template #default="{ row }">
						<div v-if="row.maskedKey">
							<code>{{ row.maskedKey }}</code>
							<div class="text-xs text-gray-400">
								{{ row.keySource === 'db' ? 'AES-256-GCM 独立密文' : '环境变量兜底' }}
							</div>
						</div>
						<el-tag v-else type="danger" size="small">未配置密钥</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="计费 / 门槛" width="130" align="center">
					<template #default="{ row }">
						<div><strong>{{ row.creditsPerImage }}</strong> 积分/张</div>
						<div class="text-xs text-gray-400">最低 {{ row.minTier.toUpperCase() }}</div>
					</template>
				</el-table-column>
				<el-table-column label="支持尺寸" min-width="170">
					<template #default="{ row }">
						<div class="flex flex-wrap gap-1">
							<el-tag v-for="s in row.sizes" :key="s" size="small" effect="plain">{{ s }}</el-tag>
						</div>
					</template>
				</el-table-column>
				<el-table-column prop="totalGenerated" label="累计生成" width="85" align="center" />
				<el-table-column label="状态" width="80" align="center">
					<template #default="{ row }">
						<el-tag :type="row.enabled ? 'success' : 'info'" size="small">
							{{ row.enabled ? '已启用' : '已停用' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="215" fixed="right">
					<template #default="{ row }">
						<el-button size="small" type="success" plain :loading="testingId === row.id" @click="testConn(row)">
							测连通
						</el-button>
						<el-button size="small" @click="openForm(row)">编辑</el-button>
						<el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-dialog v-model="visible" :title="isCreate ? '新增生图模型' : `编辑生图模型：${form.displayName}`" width="600px">
			<el-form :model="form" label-width="115px">
				<el-form-item v-if="isCreate" label="快捷预设">
					<el-select v-model="preset" placeholder="一键填充 GPT 生图预设" style="width: 100%" @change="applyPreset">
						<el-option label="OpenAI · GPT Image 1（推荐）" value="gpt-image-1" />
						<el-option label="OpenAI · GPT Image 1.5（高阶）" value="gpt-image-1.5" />
						<el-option label="OpenAI · DALL·E 3" value="dall-e-3" />
						<el-option label="自定义 OpenAI 兼容生图网关" value="custom" />
					</el-select>
				</el-form-item>
				<el-form-item label="唯一标识 ID" required>
					<el-input v-model="form.id" :disabled="!isCreate" placeholder="如 openai/gpt-image-1" />
				</el-form-item>
				<el-form-item label="上游模型 ID" required>
					<el-input v-model="form.modelId" placeholder="如 gpt-image-1 / gpt-image-1.5 / dall-e-3" />
				</el-form-item>
				<el-form-item label="展示名称" required>
					<el-input v-model="form.displayName" placeholder="例如：GPT Image 1" />
				</el-form-item>
				<el-form-item label="供应商标签">
					<el-input v-model="form.providerName" placeholder="例如：OpenAI 生图 / 中转网关" />
				</el-form-item>
				<el-form-item label="生图 API 地址" required>
					<el-input v-model="form.baseUrl" placeholder="https://api.openai.com/v1/images/generations" />
				</el-form-item>
				<el-form-item label="独立 API Key">
					<el-input
						v-model="form.apiKey"
						type="password"
						show-password
						:placeholder="isCreate ? '填入生图接口专属 API Key（AES-256-GCM 加密入库）' : '留空保持原密钥不变，填写则加密覆盖'"
					/>
				</el-form-item>
				<el-form-item label="支持尺寸列表">
					<el-input v-model="form.sizesText" placeholder="1024x1024, 1536x1024, 1024x1536" />
				</el-form-item>
				<el-form-item label="画质选项列表">
					<el-input v-model="form.qualitiesText" placeholder="auto, low, medium, high" />
				</el-form-item>
				<el-form-item label="单张扣费积分">
					<el-input-number v-model="form.creditsPerImage" :min="0" :max="10000" />
					<span class="text-xs text-gray-400 ml-2">1 元 = 100 积分（试运营期间免扣）</span>
				</el-form-item>
				<el-form-item label="最低会员等级">
					<el-select v-model="form.minTier" style="width: 180px">
						<el-option label="免费用户可用 (FREE)" value="free" />
						<el-option label="个人版及以上 (VIP)" value="vip" />
						<el-option label="专业版专属 (PRO)" value="pro" />
					</el-select>
				</el-form-item>
				<el-form-item label="模型简介">
					<el-input v-model="form.description" type="textarea" :rows="2" />
				</el-form-item>
				<el-form-item label="状态设置">
					<div class="flex items-center gap-5">
						<el-checkbox v-model="form.enabled">启用该生图模型</el-checkbox>
						<el-checkbox v-model="form.isDefault">设为工作台默认模型</el-checkbox>
					</div>
				</el-form-item>
				<el-form-item label="排序权重">
					<el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="visible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="save">保存并热刷新</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const visible = ref(false);
const isCreate = ref(true);
const testingId = ref('');
const preset = ref('gpt-image-1');
const featureEnabled = ref(true);
const togglingFeature = ref(false);

const form = reactive({
	id: '',
	providerName: 'OpenAI 生图',
	modelId: '',
	displayName: '',
	description: '',
	baseUrl: 'https://api.openai.com/v1/images/generations',
	apiKey: '',
	sizesText: '1024x1024, 1536x1024, 1024x1536',
	qualitiesText: 'auto, low, medium, high',
	defaultSize: '1024x1024',
	defaultQuality: 'auto',
	creditsPerImage: 20,
	minTier: 'free',
	isDefault: false,
	enabled: true,
	sortOrder: 100
});

function applyPreset(val: string) {
	if (val === 'gpt-image-1') {
		Object.assign(form, {
			id: 'openai/gpt-image-1',
			providerName: 'OpenAI 生图',
			modelId: 'gpt-image-1',
			displayName: 'GPT Image 1',
			baseUrl: 'https://api.openai.com/v1/images/generations',
			sizesText: '1024x1024, 1536x1024, 1024x1536',
			qualitiesText: 'auto, low, medium, high',
			creditsPerImage: 20,
			description: 'OpenAI 新一代原生多模态生图模型，精准文字渲染与高质量商业视觉。'
		});
	} else if (val === 'gpt-image-1.5') {
		Object.assign(form, {
			id: 'openai/gpt-image-1.5',
			providerName: 'OpenAI 生图',
			modelId: 'gpt-image-1.5',
			displayName: 'GPT Image 1.5',
			baseUrl: 'https://api.openai.com/v1/images/generations',
			sizesText: '1024x1024, 1536x1024, 1024x1536',
			qualitiesText: 'auto, low, medium, high',
			creditsPerImage: 30,
			description: '专业级细节还原与复杂构图能力。'
		});
	} else if (val === 'dall-e-3') {
		Object.assign(form, {
			id: 'openai/dall-e-3',
			providerName: 'OpenAI 生图',
			modelId: 'dall-e-3',
			displayName: 'DALL·E 3',
			baseUrl: 'https://api.openai.com/v1/images/generations',
			sizesText: '1024x1024, 1792x1024, 1024x1792',
			qualitiesText: 'standard, hd',
			creditsPerImage: 25,
			description: '经典创意艺术插画与概念生图模型。'
		});
	}
}

async function load() {
	loading.value = true;
	try {
		const [modelsRes, featureRes] = await Promise.all([
			lcApi.post('/imageModels/list'),
			lcApi.post('/imageModels/feature').catch(() => ({ enabled: true }))
		]);
		list.value = modelsRes || [];
		featureEnabled.value = featureRes?.enabled !== false;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载生图模型失败');
	} finally {
		loading.value = false;
	}
}

async function toggleFeature(val: boolean | string | number) {
	togglingFeature.value = true;
	const next = Boolean(val);
	try {
		const res = await lcApi.post('/imageModels/toggleFeature', { enabled: next });
		featureEnabled.value = Boolean(res?.enabled);
		ElMessage.success(
			featureEnabled.value
				? `已开启工作台「AI 生图」栏目（${res?.note || '已同步'}）`
				: `已隐藏工作台「AI 生图」栏目（${res?.note || '已同步'}）`
		);
	} catch (err: any) {
		featureEnabled.value = !next;
		ElMessage.error(err?.message || '切换开关失败');
	} finally {
		togglingFeature.value = false;
	}
}

function openForm(row?: any) {
	isCreate.value = !row;
	if (row) {
		Object.assign(form, {
			id: row.id,
			providerName: row.providerName,
			modelId: row.modelId,
			displayName: row.displayName,
			description: row.description || '',
			baseUrl: row.baseUrl,
			apiKey: '',
			sizesText: (row.sizes || []).join(', '),
			qualitiesText: (row.qualities || []).join(', '),
			defaultSize: row.defaultSize,
			defaultQuality: row.defaultQuality,
			creditsPerImage: Number(row.creditsPerImage) || 0,
			minTier: row.minTier || 'free',
			isDefault: Boolean(row.isDefault),
			enabled: Boolean(row.enabled),
			sortOrder: Number(row.sortOrder) || 100
		});
	} else {
		preset.value = 'gpt-image-1';
		form.apiKey = '';
		form.isDefault = list.value.length === 0;
		form.enabled = true;
		form.minTier = 'free';
		form.sortOrder = 100;
		applyPreset('gpt-image-1');
	}
	visible.value = true;
}

async function save() {
	saving.value = true;
	try {
		const sizes = form.sizesText.split(/[,\n\s]+/).map(s => s.trim()).filter(Boolean);
		const qualities = form.qualitiesText.split(/[,\n\s]+/).map(s => s.trim()).filter(Boolean);
		await lcApi.post('/imageModels/save', {
			...form,
			sizes,
			qualities,
			defaultSize: sizes[0] || '1024x1024',
			defaultQuality: qualities[0] || 'auto',
			isCreate: isCreate.value
		});
		ElMessage.success('生图模型已保存并刷新主站缓存');
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function testConn(row: any) {
	testingId.value = row.id;
	try {
		const res = await lcApi.post('/imageModels/test', { id: row.id });
		if (res.ok) ElMessage.success(res.message);
		else ElMessage.warning(res.message);
	} catch (err: any) {
		ElMessage.error(err?.message || '连通性测试失败');
	} finally {
		testingId.value = '';
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除生图模型「${row.displayName}」？`, '删除确认', { type: 'warning' });
	try {
		await lcApi.post('/imageModels/delete', { id: row.id });
		ElMessage.success('已删除');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '删除失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page {
	padding: 12px;
}
</style>
