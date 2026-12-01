<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>模型目录与收费倍率配置（全局倍率 {{ settings.globalBillingMultiplier }}x）</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="batchMult" placeholder="批量倍率如 1.8" style="width: 140px" size="small" />
						<el-button size="small" :disabled="!batchMult.trim()" @click="applyBatch(batchMult.trim())">
							全部设为该倍率
						</el-button>
						<el-button size="small" @click="applyBatch(null)">全部继承全局</el-button>
						<el-button size="small" @click="load" :loading="loading">刷新</el-button>
						<el-button size="small" type="primary" @click="openForm()">新增模型</el-button>
					</div>
				</div>
			</template>

			<div v-if="list.length" class="mb-4 p-3 rounded border border-gray-200 dark:border-gray-700">
				<div class="flex items-center justify-between mb-2">
					<span class="text-xs font-semibold text-gray-500">模型对外售价 (¥/百万Token) 与毛利率对比</span>
					<el-tag size="small" type="info">共 {{ list.length }} 个模型 · 已启用 {{ list.filter(m => m.enabled).length }} 个</el-tag>
				</div>
				<v-chart class="lc-model-chart" :option="modelPriceChartOption" autoresize />
			</div>

			<div v-if="selectedIds.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedIds.length }} 个模型：</span>
				<el-button size="small" type="success" plain @click="batchPatch({ enabled: true })">批量启用</el-button>
				<el-button size="small" type="warning" plain @click="batchPatch({ enabled: false })">批量停用</el-button>
				<el-select v-model="batchTier" placeholder="批量改门槛" size="small" style="width: 120px">
					<el-option label="免费可用" value="free" />
					<el-option label="VIP 起用" value="vip" />
					<el-option label="PRO 专属" value="pro" />
				</el-select>
				<el-button size="small" :disabled="!batchTier" @click="batchPatch({ minTier: batchTier })">应用门槛</el-button>
				<el-input v-model="batchMult" placeholder="勾选倍率如 1.8" style="width: 135px" size="small" />
				<el-button size="small" type="primary" plain :disabled="!batchMult.trim()" @click="batchPatch({ billingMultiplier: batchMult.trim() })">
					应用倍率到已选
				</el-button>
				<el-button size="small" @click="batchPatch({ billingMultiplier: null })">已选继承全局</el-button>
			</div>

			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column label="模型名称 / ID" min-width="210">
					<template #default="{ row }">
						<strong>{{ row.displayName }}</strong>
						<div class="text-xs text-gray-400">{{ row.id }}</div>
					</template>
				</el-table-column>
				<el-table-column label="官方基准价（元/百万 Token）" min-width="220">
					<template #default="{ row }">
						入 ¥{{ row.officialInputCny }} / 缓 ¥{{ row.officialCacheReadCny }} / 出 ¥{{ row.officialOutputCny }}
					</template>
				</el-table-column>
				<el-table-column label="生效倍率 & 理论毛利率" width="185">
					<template #default="{ row }">
						<strong>{{ effectiveMultOf(row) }}x</strong>
						<span class="text-xs text-gray-400 ml-1">({{ row.billingMultiplier ? '独立覆盖' : '继承全局' }})</span>
						<div class="text-xs text-green-600">
							毛利率 {{ marginPctOf(effectiveMultOf(row)) }}%
						</div>
					</template>
				</el-table-column>
				<el-table-column label="门槛 / 默认" width="145">
					<template #default="{ row }">
						<el-tag size="small" type="info">{{ row.minTier.toUpperCase() }}</el-tag>
						<el-tag v-if="row.isDefault" size="small" type="success" class="ml-1">默认</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="状态" width="85" align="center">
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
						<el-button size="small" @click="openForm(row)">编辑</el-button>
						<el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-dialog v-model="visible" :title="isCreate ? '快速添加上游模型' : `编辑模型：${form.displayName}`" :width="isCreate ? '580px' : '660px'">
			<el-form v-if="isCreate" label-width="110px" size="default">
				<el-form-item label="选择供应商" required>
					<div class="flex gap-2 w-full">
						<el-select v-model="quickForm.providerId" style="flex: 1" @change="onQuickProviderChange">
							<el-option v-for="p in providers" :key="p.id" :label="`${p.name} (${p.id})`" :value="p.id" />
						</el-select>
						<el-button type="primary" plain :loading="fetchingModels" @click="fetchUpstreamModels">
							拉取上游模型
						</el-button>
					</div>
				</el-form-item>
				<el-form-item label="选择模型" required>
					<el-select
						v-model="quickForm.modelIds"
						multiple
						filterable
						allow-create
						default-first-option
						collapse-tags
						collapse-tags-tooltip
						placeholder="先点右侧拉取上游模型，或直接输入模型 ID 后回车"
						style="width: 100%"
					>
						<el-option
							v-for="m in upstreamModels"
							:key="m.modelId"
							:label="m.added ? `${m.modelId}（已添加）` : m.modelId"
							:value="m.modelId"
							:disabled="m.added"
						/>
					</el-select>
					<div class="text-xs text-gray-400 mt-1">
						支持多选批量添加（已添加的自动跳过）；默认使用通用计费（2 / 0.04 / 8）与全思考强度，添加后可随时编辑调价。
					</div>
				</el-form-item>
				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="会员门槛">
							<el-select v-model="quickForm.minTier" style="width: 100%">
								<el-option label="免费可用 (free)" value="free" />
								<el-option label="VIP 起用 (vip)" value="vip" />
								<el-option label="PRO 专属 (pro)" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="独立倍率">
							<el-input
								v-model="quickForm.billingMultiplier"
								:placeholder="`留空继承全局 ${settings.globalBillingMultiplier}x`"
							/>
						</el-form-item>
					</el-col>
				</el-row>
				<el-form-item label="添加后状态">
					<el-switch v-model="quickForm.enabled" active-text="立即上架" inactive-text="先下架" />
				</el-form-item>
			</el-form>

			<el-form v-else :model="form" label-width="135px" size="default">
				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="所属供应商" required>
							<el-select v-model="form.providerId" :disabled="!isCreate" style="width: 100%">
								<el-option v-for="p in providers" :key="p.id" :label="`${p.name} (${p.id})`" :value="p.id" />
							</el-select>
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="上游模型 ID" required>
							<el-input v-model="form.modelId" :disabled="!isCreate" placeholder="deepseek-flash" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="展示名称" required>
							<el-input v-model="form.displayName" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="会员门槛">
							<el-select v-model="form.minTier" style="width: 100%">
								<el-option label="免费版及以上 (free)" value="free" />
								<el-option label="个人版及以上 (vip)" value="vip" />
								<el-option label="仅专业版 (pro)" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
					<el-col :span="8">
						<el-form-item label="输入基准(¥/1M)">
							<el-input v-model="form.officialInputCny" />
						</el-form-item>
					</el-col>
					<el-col :span="8">
						<el-form-item label="缓存基准(¥/1M)">
							<el-input v-model="form.officialCacheReadCny" />
						</el-form-item>
					</el-col>
					<el-col :span="8">
						<el-form-item label="输出基准(¥/1M)">
							<el-input v-model="form.officialOutputCny" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="独立扣费倍率">
							<el-input
								v-model="form.billingMultiplier"
								:placeholder="`留空继承全局 ${settings.globalBillingMultiplier}x`"
							/>
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="排序权重">
							<el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
						</el-form-item>
					</el-col>
				</el-row>

				<el-alert type="info" :closable="false" class="mb-3">
					<template #title>
						<strong>实时售价与毛利试算（生效倍率 {{ previewMult }}x · 1 元 = {{ settings.creditsPerYuan }} 积分）</strong>
					</template>
					<div class="text-xs mt-1">
						对外售价：输入 ¥{{ previewSellIn.toFixed(2) }}/M（{{ ((previewSellIn * settings.creditsPerYuan) / 100).toFixed(2) }} 积分/万 Token） ·
						缓存 ¥{{ previewSellCache.toFixed(2) }}/M ·
						输出 ¥{{ previewSellOut.toFixed(2) }}/M（{{ ((previewSellOut * settings.creditsPerYuan) / 100).toFixed(2) }} 积分/万 Token） ·
						<strong>预估毛利率 {{ marginPctOf(previewMult) }}%</strong>
					</div>
				</el-alert>

				<el-form-item label="支持思考强度">
					<el-checkbox-group v-model="form.effortOptions">
						<el-checkbox v-for="e in ALL_EFFORTS" :key="e" :value="e">{{ e }}</el-checkbox>
					</el-checkbox-group>
				</el-form-item>
				<el-form-item label="默认思考强度">
					<el-select v-model="form.defaultEffort" style="width: 180px">
						<el-option v-for="e in form.effortOptions" :key="e" :label="e" :value="e" />
					</el-select>
				</el-form-item>
				<el-form-item label="开关">
					<el-checkbox v-model="form.enabled">上架（对用户可见）</el-checkbox>
					<el-checkbox v-model="form.isDefault">设为默认模型</el-checkbox>
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="visible = false">取消</el-button>
				<el-button v-if="isCreate" type="primary" :loading="saving" @click="submitQuickAdd">
					一键添加所选模型（{{ quickForm.modelIds.length }}）
				</el-button>
				<el-button v-else type="primary" :loading="saving" @click="save">保存并秒级生效</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import VChart from 'vue-echarts';
import { lcApi } from '../service';

use([CanvasRenderer, BarChart, LineChart, GridComponent, TooltipComponent, LegendComponent]);

const ALL_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const list = ref<any[]>([]);
const providers = ref<any[]>([]);
const settings = ref({ creditsPerYuan: 100, globalBillingMultiplier: '1.5' });
const loading = ref(false);
const saving = ref(false);
const togglingId = ref('');
const fetchingModels = ref(false);
const visible = ref(false);
const isCreate = ref(true);
const batchMult = ref('');
const batchTier = ref('');
const selectedIds = ref<string[]>([]);
const upstreamModels = ref<Array<{ modelId: string; added: boolean }>>([]);
const quickForm = reactive({
	providerId: 'deepseek',
	modelIds: [] as string[],
	minTier: 'free',
	billingMultiplier: '',
	enabled: true
});

function onQuickProviderChange() {
	upstreamModels.value = [];
	quickForm.modelIds = [];
}

async function fetchUpstreamModels() {
	if (!quickForm.providerId) return ElMessage.warning('请先选择供应商');
	fetchingModels.value = true;
	try {
		const res = await lcApi.post('/providers/models', { id: quickForm.providerId });
		upstreamModels.value = res.models || [];
		const avail = upstreamModels.value.filter(m => !m.added).length;
		ElMessage.success(`拉取成功：共 ${upstreamModels.value.length} 个上游模型（${avail} 个可新增）`);
	} catch (err: any) {
		ElMessage.error(err?.message || '拉取上游模型失败');
	} finally {
		fetchingModels.value = false;
	}
}

async function submitQuickAdd() {
	if (!quickForm.modelIds.length) return ElMessage.warning('请至少选择或输入 1 个模型 ID');
	saving.value = true;
	try {
		const res = await lcApi.post('/models/quickAdd', {
			providerId: quickForm.providerId,
			modelIds: quickForm.modelIds,
			minTier: quickForm.minTier,
			billingMultiplier: quickForm.billingMultiplier.trim() || null,
			enabled: quickForm.enabled
		});
		ElMessage.success(`已新增 ${res.added || 0} 个模型${res.skipped ? `（跳过 ${res.skipped} 个已存在）` : ''}`);
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '快速添加失败');
	} finally {
		saving.value = false;
	}
}

async function toggleEnabled(row: any, enabled: boolean) {
	togglingId.value = row.id;
	try {
		const res = await lcApi.post('/models/batchUpdate', { ids: [row.id], enabled });
		row.enabled = enabled;
		ElMessage.success(`${row.displayName} 已${enabled ? '启用' : '停用'}${res.note ? `（${res.note}）` : ''}`);
	} catch (err: any) {
		ElMessage.error(err?.message || '切换状态失败');
	} finally {
		togglingId.value = '';
	}
}

function onSelectionChange(rows: any[]) {
	selectedIds.value = rows.map(r => r.id);
}

async function batchPatch(payload: Record<string, any>) {
	if (!selectedIds.value.length) return;
	try {
		const res = await lcApi.post('/models/batchUpdate', { ids: selectedIds.value, ...payload });
		ElMessage.success(`已批量更新 ${res.affected ?? selectedIds.value.length} 个模型${res.note ? `（${res.note}）` : ''}`);
		batchMult.value = '';
		batchTier.value = '';
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量更新失败');
	}
}

const form = reactive({
	id: '',
	providerId: 'deepseek',
	modelId: '',
	displayName: '',
	description: '',
	contextLength: 128000,
	effortOptions: ['none', 'low', 'high', 'max'] as string[],
	defaultEffort: 'high',
	officialInputCny: '2',
	officialCacheReadCny: '0.04',
	officialOutputCny: '8',
	billingMultiplier: '',
	minTier: 'free',
	isDefault: false,
	enabled: true,
	sortOrder: 100
});

const effectiveMultOf = (row: any) => Number(row.billingMultiplier || settings.value.globalBillingMultiplier) || 1;
const marginPctOf = (mult: number) => (mult > 0 ? (((mult - 1) / mult) * 100).toFixed(1) : '0.0');

const previewMult = computed(() => Number(form.billingMultiplier.trim() || settings.value.globalBillingMultiplier) || 1);
const previewSellIn = computed(() => (Number(form.officialInputCny) || 0) * previewMult.value);
const previewSellCache = computed(() => (Number(form.officialCacheReadCny) || 0) * previewMult.value);
const previewSellOut = computed(() => (Number(form.officialOutputCny) || 0) * previewMult.value);

const modelPriceChartOption = computed(() => {
	const rows = list.value.slice(0, 12);
	return {
		tooltip: { trigger: 'axis' },
		legend: { data: ['输入售价(¥/1M)', '输出售价(¥/1M)', '毛利率(%)'] },
		grid: { left: 46, right: 48, top: 32, bottom: 32 },
		xAxis: { type: 'category', data: rows.map(r => r.modelId), axisLabel: { interval: 0, rotate: rows.length > 5 ? 16 : 0 } },
		yAxis: [{ type: 'value', name: '¥/1M' }, { type: 'value', name: '%', min: 0, max: 100 }],
		series: [
			{ name: '输入售价(¥/1M)', type: 'bar', data: rows.map(r => Number(((Number(r.officialInputCny) || 0) * effectiveMultOf(r)).toFixed(2))), itemStyle: { color: '#6366f1' } },
			{ name: '输出售价(¥/1M)', type: 'bar', data: rows.map(r => Number(((Number(r.officialOutputCny) || 0) * effectiveMultOf(r)).toFixed(2))), itemStyle: { color: '#10b981' } },
			{ name: '毛利率(%)', type: 'line', yAxisIndex: 1, smooth: true, data: rows.map(r => Number(marginPctOf(effectiveMultOf(r)))), itemStyle: { color: '#f59e0b' } }
		]
	};
});

async function load() {
	loading.value = true;
	try {
		const [mRes, pRes] = await Promise.all([lcApi.post('/models/list'), lcApi.post('/providers/list')]);
		list.value = mRes.list || [];
		if (mRes.settings) settings.value = mRes.settings;
		providers.value = pRes || [];
	} catch (err: any) {
		ElMessage.error(err?.message || '加载模型失败');
	} finally {
		loading.value = false;
	}
}

function openForm(row?: any) {
	isCreate.value = !row;
	if (!row) {
		quickForm.providerId = providers.value[0]?.id || 'deepseek';
		quickForm.modelIds = [];
		quickForm.minTier = 'free';
		quickForm.billingMultiplier = '';
		quickForm.enabled = true;
		upstreamModels.value = [];
	}
	Object.assign(form, {
		id: row?.id || '',
		providerId: row?.providerId || providers.value[0]?.id || 'deepseek',
		modelId: row?.modelId || '',
		displayName: row?.displayName || '',
		description: row?.description || '',
		contextLength: row?.contextLength || 128000,
		effortOptions: row?.effortOptions ? [...row.effortOptions] : ['none', 'low', 'high'],
		defaultEffort: row?.defaultEffort || 'high',
		officialInputCny: row?.officialInputCny ?? '2',
		officialCacheReadCny: row?.officialCacheReadCny ?? '0.2',
		officialOutputCny: row?.officialOutputCny ?? '8',
		billingMultiplier: row?.billingMultiplier ?? '',
		minTier: row?.minTier || 'free',
		isDefault: Boolean(row?.isDefault),
		enabled: row ? row.enabled : true,
		sortOrder: row?.sortOrder ?? 100
	});
	visible.value = true;
}

async function save() {
	saving.value = true;
	try {
		const res = await lcApi.post('/models/save', {
			...form,
			billingMultiplier: form.billingMultiplier.trim() || null,
			isCreate: isCreate.value
		});
		ElMessage.success(`模型已保存（${res.note || '已生效'}）`);
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function applyBatch(multiplier: string | null) {
	try {
		const res = await lcApi.post('/models/batchMultiplier', { multiplier });
		ElMessage.success(multiplier === null ? `已重置全部模型继承全局倍率（${res.note || ''}）` : `已批量调整为 ${multiplier}x`);
		batchMult.value = '';
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量调整失败');
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除模型 ${row.displayName}？`, '提示', { type: 'warning' });
	try {
		await lcApi.post('/models/delete', { id: row.id });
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
.lc-model-chart { height: 220px; width: 100%; }
</style>
