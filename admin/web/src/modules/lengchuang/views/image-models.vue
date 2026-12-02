<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div>
						<strong>AI 生图模型管理（复用统一模型供应商与加密密钥）</strong>
						<div class="text-xs text-gray-400 mt-1">
							直接从「模型供应商与加密密钥管理」中选择供应商并拉取生图模型，仅用于工作台「AI 生图」栏目，不与文本/视觉对话模型混用。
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
						<el-button type="primary" @click="openCreate">新增生图模型</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="生图模型" min-width="205">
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
								复用密钥 <code>{{ row.maskedKey }}</code>
							</template>
							<el-tag v-else type="danger" size="small">供应商尚未配置 API Key</el-tag>
						</div>
					</template>
				</el-table-column>
				<el-table-column prop="resolvedBaseUrl" label="生效生图端点（自动推导）" min-width="230" show-overflow-tooltip>
					<template #default="{ row }">
						<span class="text-xs">{{ row.resolvedBaseUrl || '请先关联供应商' }}</span>
					</template>
				</el-table-column>
				<el-table-column label="计费 / 门槛" width="125" align="center">
					<template #default="{ row }">
						<div><strong>{{ row.creditsPerImage }}</strong> 积分/张</div>
						<div class="text-xs text-gray-400">最低 {{ row.minTier.toUpperCase() }}</div>
					</template>
				</el-table-column>
				<el-table-column label="支持尺寸" min-width="175">
					<template #default="{ row }">
						<div class="flex flex-wrap gap-1">
							<el-tag v-for="s in row.sizes" :key="s" size="small" effect="plain">{{ s }}</el-tag>
						</div>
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

		<!-- 新增：从已有供应商拉取并筛选生图模型（与「模型与收费配置」完全同源） -->
		<el-dialog v-model="createVisible" title="从已有供应商添加生图模型" width="600px">
			<el-form label-width="115px">
				<el-form-item label="选择供应商" required>
					<div class="flex gap-2 w-full">
						<el-select
							v-model="quickForm.providerId"
							placeholder="选择已在「供应商与密钥」配置的供应商"
							style="flex: 1"
							@change="onProviderChange"
						>
							<el-option
								v-for="p in providers"
								:key="p.id"
								:label="`${p.name} (${p.id})${p.maskedKey ? '' : ' · 未配密钥'}`"
								:value="p.id"
							/>
						</el-select>
						<el-button type="primary" plain :loading="fetchingModels" @click="fetchUpstreamImageModels">
							拉取上游模型
						</el-button>
					</div>
					<div class="text-xs text-gray-400 mt-1">
						自动复用该供应商已加密保存的 API Key 与网关地址（自动推导 <code>/images/generations</code>），无需重复填写密钥。
					</div>
				</el-form-item>

				<el-form-item label="模型过滤">
					<div class="flex items-center gap-3">
						<el-checkbox v-model="onlyImageModels">仅显示识别出的生图模型</el-checkbox>
						<span v-if="upstreamModels.length" class="text-xs text-gray-400">
							共拉取 {{ upstreamModels.length }} 个，识别生图模型 {{ imageCandidateCount }} 个
						</span>
					</div>
				</el-form-item>

				<el-form-item label="选择生图模型" required>
					<el-select
						v-model="quickForm.modelIds"
						multiple
						filterable
						allow-create
						default-first-option
						collapse-tags
						collapse-tags-tooltip
						placeholder="先点右侧拉取上游模型，或直接输入生图模型 ID（如 gpt-image-1）后回车"
						style="width: 100%"
					>
						<el-option
							v-for="m in visibleUpstreamModels"
							:key="m.modelId"
							:label="`${m.modelId}${m.isImageCandidate ? ' · 生图' : ''}${m.added ? '（已添加）' : ''}`"
							:value="m.modelId"
							:disabled="m.added"
						/>
					</el-select>
					<div class="text-xs text-gray-400 mt-1">
						支持多选批量添加（已添加的自动跳过）；若中转站使用了自定义生图模型名，取消上方勾选或直接输入模型 ID 回车即可。
					</div>
				</el-form-item>

				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="单张扣费积分">
							<el-input-number v-model="quickForm.creditsPerImage" :min="0" :max="10000" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="最低会员等级">
							<el-select v-model="quickForm.minTier" style="width: 100%">
								<el-option label="免费用户可用 (free)" value="free" />
								<el-option label="个人版及以上 (vip)" value="vip" />
								<el-option label="专业版专属 (pro)" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
				</el-row>

				<el-form-item label="添加后状态">
					<el-switch v-model="quickForm.enabled" active-text="立即上架" inactive-text="先下架" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="createVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="submitQuickAdd">
					一键添加所选生图模型（{{ quickForm.modelIds.length }}）
				</el-button>
			</template>
		</el-dialog>

		<!-- 编辑：只调整展示名、尺寸、画质、积分、门槛与可选端点覆盖 -->
		<el-dialog v-model="editVisible" :title="`编辑生图模型：${editForm.displayName}`" width="580px">
			<el-form :model="editForm" label-width="115px">
				<el-form-item label="所属供应商">
					<el-select v-model="editForm.providerId" style="width: 100%" placeholder="选择关联供应商">
						<el-option
							v-for="p in providers"
							:key="p.id"
							:label="`${p.name} (${p.id})${p.maskedKey ? '' : ' · 未配密钥'}`"
							:value="p.id"
						/>
					</el-select>
				</el-form-item>
				<el-form-item label="上游模型 ID">
					<el-input :model-value="editForm.modelId" disabled />
				</el-form-item>
				<el-form-item label="展示名称" required>
					<el-input v-model="editForm.displayName" placeholder="例如：GPT Image 1" />
				</el-form-item>
				<el-form-item label="支持尺寸列表">
					<el-input v-model="editForm.sizesText" placeholder="1024x1024, 1536x1024, 1024x1536" />
				</el-form-item>
				<el-form-item label="画质选项列表">
					<el-input v-model="editForm.qualitiesText" placeholder="auto, low, medium, high" />
				</el-form-item>
				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="单张扣费积分">
							<el-input-number v-model="editForm.creditsPerImage" :min="0" :max="10000" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="最低会员等级">
							<el-select v-model="editForm.minTier" style="width: 100%">
								<el-option label="免费用户可用 (free)" value="free" />
								<el-option label="个人版及以上 (vip)" value="vip" />
								<el-option label="专业版专属 (pro)" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
				</el-row>
				<el-form-item label="模型简介">
					<el-input v-model="editForm.description" type="textarea" :rows="2" />
				</el-form-item>
				<el-form-item label="高级端点覆盖">
					<el-input
						v-model="editForm.customBaseUrl"
						placeholder="留空则自动沿用所属供应商地址推导 /images/generations"
					/>
				</el-form-item>
				<el-form-item label="状态设置">
					<div class="flex items-center gap-5">
						<el-checkbox v-model="editForm.enabled">上架该生图模型</el-checkbox>
						<el-checkbox v-model="editForm.isDefault">设为默认生图模型</el-checkbox>
					</div>
				</el-form-item>
				<el-form-item label="排序权重">
					<el-input-number v-model="editForm.sortOrder" :min="0" :max="9999" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="editVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="saveEdit">保存并热刷新</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

interface UpstreamModelItem {
	modelId: string;
	added: boolean;
	isImageCandidate: boolean;
}

const list = ref<any[]>([]);
const providers = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const createVisible = ref(false);
const editVisible = ref(false);
const fetchingModels = ref(false);
const togglingId = ref('');
const featureEnabled = ref(true);
const togglingFeature = ref(false);
const onlyImageModels = ref(true);
const upstreamModels = ref<UpstreamModelItem[]>([]);

const quickForm = reactive({
	providerId: '',
	modelIds: [] as string[],
	creditsPerImage: 20,
	minTier: 'free',
	enabled: true
});

const editForm = reactive({
	id: '',
	providerId: '',
	modelId: '',
	displayName: '',
	description: '',
	customBaseUrl: '',
	sizesText: '1024x1024, 1536x1024, 1024x1536',
	qualitiesText: 'auto, low, medium, high',
	creditsPerImage: 20,
	minTier: 'free',
	isDefault: false,
	enabled: true,
	sortOrder: 100
});

const imageCandidateCount = computed(() => upstreamModels.value.filter(m => m.isImageCandidate).length);

const visibleUpstreamModels = computed(() => {
	if (!onlyImageModels.value) return upstreamModels.value;
	const filtered = upstreamModels.value.filter(m => m.isImageCandidate);
	return filtered.length ? filtered : upstreamModels.value;
});

async function load() {
	loading.value = true;
	try {
		const [modelsRes, providersRes, featureRes] = await Promise.all([
			lcApi.post('/imageModels/list'),
			lcApi.post('/providers/list').catch(() => []),
			lcApi.post('/imageModels/feature').catch(() => ({ enabled: true }))
		]);
		list.value = modelsRes || [];
		providers.value = providersRes || [];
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

function openCreate() {
	const preferred =
		providers.value.find(p => p.id === 'openai') ||
		providers.value.find(p => p.enabled && p.maskedKey) ||
		providers.value[0];
	quickForm.providerId = preferred?.id || '';
	quickForm.modelIds = [];
	quickForm.creditsPerImage = 20;
	quickForm.minTier = 'free';
	quickForm.enabled = true;
	upstreamModels.value = [];
	onlyImageModels.value = true;
	createVisible.value = true;
}

function onProviderChange() {
	upstreamModels.value = [];
	quickForm.modelIds = [];
}

async function fetchUpstreamImageModels() {
	if (!quickForm.providerId) {
		ElMessage.warning('请先选择一个供应商');
		return;
	}
	fetchingModels.value = true;
	try {
		const res = await lcApi.post('/providers/models', { id: quickForm.providerId, kind: 'image' });
		const rows: UpstreamModelItem[] = Array.isArray(res?.models) ? res.models : [];
		upstreamModels.value = rows;
		const imgCount = rows.filter(m => m.isImageCandidate).length;
		if (!rows.length) {
			ElMessage.warning('上游未返回模型列表，你也可以直接在下方手动输入生图模型 ID 回车添加');
		} else if (imgCount > 0) {
			onlyImageModels.value = true;
			ElMessage.success(`已拉取 ${rows.length} 个模型，智能筛选出 ${imgCount} 个生图模型`);
		} else {
			onlyImageModels.value = false;
			ElMessage.info(`已拉取 ${rows.length} 个模型（未匹配常见生图名称，已自动展示全部模型供选择）`);
		}
	} catch (err: any) {
		ElMessage.error(err?.message || '拉取上游模型失败');
	} finally {
		fetchingModels.value = false;
	}
}

async function submitQuickAdd() {
	if (!quickForm.providerId) {
		ElMessage.warning('请选择所属供应商');
		return;
	}
	if (!quickForm.modelIds.length) {
		ElMessage.warning('请至少选择或输入 1 个生图模型');
		return;
	}
	saving.value = true;
	try {
		const res = await lcApi.post('/imageModels/quickAdd', {
			providerId: quickForm.providerId,
			modelIds: quickForm.modelIds,
			creditsPerImage: quickForm.creditsPerImage,
			minTier: quickForm.minTier,
			enabled: quickForm.enabled
		});
		ElMessage.success(`已添加 ${res?.added ?? 0} 个生图模型${res?.skipped ? `（跳过已存在 ${res.skipped} 个）` : ''}`);
		createVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '添加生图模型失败');
	} finally {
		saving.value = false;
	}
}

function openEdit(row: any) {
	Object.assign(editForm, {
		id: row.id,
		providerId: row.providerId || '',
		modelId: row.modelId,
		displayName: row.displayName,
		description: row.description || '',
		customBaseUrl: row.customBaseUrl || '',
		sizesText: (row.sizes || []).join(', '),
		qualitiesText: (row.qualities || []).join(', '),
		creditsPerImage: Number(row.creditsPerImage) || 0,
		minTier: row.minTier || 'free',
		isDefault: Boolean(row.isDefault),
		enabled: Boolean(row.enabled),
		sortOrder: Number(row.sortOrder) || 100
	});
	editVisible.value = true;
}

async function saveEdit() {
	saving.value = true;
	try {
		const sizes = editForm.sizesText.split(/[,\n\s]+/).map(s => s.trim()).filter(Boolean);
		const qualities = editForm.qualitiesText.split(/[,\n\s]+/).map(s => s.trim()).filter(Boolean);
		await lcApi.post('/imageModels/save', {
			...editForm,
			sizes,
			qualities,
			defaultSize: sizes[0] || '1024x1024',
			defaultQuality: qualities[0] || 'auto'
		});
		ElMessage.success('生图模型已保存并刷新主站缓存');
		editVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function toggleEnabled(row: any, next: boolean) {
	togglingId.value = row.id;
	try {
		await lcApi.post('/imageModels/toggle', { id: row.id, enabled: next });
		row.enabled = next;
		ElMessage.success(next ? `已上架「${row.displayName}」` : `已下架「${row.displayName}」`);
	} catch (err: any) {
		ElMessage.error(err?.message || '切换状态失败');
	} finally {
		togglingId.value = '';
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
