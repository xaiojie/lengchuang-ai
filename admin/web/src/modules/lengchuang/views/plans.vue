<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex items-center justify-between">
					<strong>定价方案与积分充值包管理（修改后实时同步官网与工作台收银台）</strong>
					<div class="flex gap-2">
						<el-button @click="load" :loading="loading">刷新</el-button>
						<el-button type="primary" @click="openForm()">新增方案</el-button>
					</div>
				</div>
			</template>

			<el-tabs v-model="activeKind" class="mb-2">
				<el-tab-pane label="会员订阅套餐" name="subscription" />
				<el-tab-pane label="积分充值包" name="credit_pack" />
			</el-tabs>

			<div v-if="selectedIds.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedIds.length }} 个方案：</span>
				<el-button size="small" type="success" plain @click="batchToggle(true)">批量上架</el-button>
				<el-button size="small" type="warning" plain @click="batchToggle(false)">批量下架</el-button>
			</div>

			<el-table :data="filteredList" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column prop="name" label="方案名称" min-width="160">
					<template #default="{ row }">
						<strong>{{ row.name }}</strong>
						<el-tag v-if="row.badge" size="small" type="warning" class="ml-1">{{ row.badge }}</el-tag>
						<div class="text-xs text-gray-400">{{ row.id }}</div>
					</template>
				</el-table-column>
				<el-table-column v-if="activeKind === 'subscription'" label="会员等级 / 周期" width="145">
					<template #default="{ row }">
						<el-tag size="small">{{ (row.tier || 'free').toUpperCase() }}</el-tag>
						<span class="ml-1 text-xs">{{ row.durationDays ? `${row.durationDays} 天` : '长期' }}</span>
					</template>
				</el-table-column>
				<el-table-column label="实付售价" width="130" align="right">
					<template #default="{ row }">
						<strong>¥{{ (row.priceFen / 100).toFixed(2) }}</strong>
						<s v-if="row.originalPriceFen" class="text-xs text-gray-400 ml-1">
							¥{{ (row.originalPriceFen / 100).toFixed(2) }}
						</s>
					</template>
				</el-table-column>
				<el-table-column label="赠送积分" width="110" align="right">
					<template #default="{ row }">{{ fmt(row.grantCredits) }}</template>
				</el-table-column>
				<el-table-column v-if="activeKind === 'subscription'" label="模型折扣" width="95" align="center">
					<template #default="{ row }">{{ row.discountMultiplier }}x</template>
				</el-table-column>
				<el-table-column label="状态" width="120" align="center">
					<template #default="{ row }">
						<el-tag :type="row.enabled ? 'success' : 'danger'" size="small">
							{{ row.enabled ? '上架中' : '已下架' }}
						</el-tag>
						<el-tag v-if="row.isFeatured" size="small" type="warning" class="ml-1">主推</el-tag>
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

		<el-dialog v-model="visible" :title="isCreate ? '新增定价方案' : `编辑方案：${form.name}`" width="640px">
			<el-form :model="form" label-width="115px">
				<el-row :gutter="12">
					<el-col :span="12">
						<el-form-item label="方案 ID" required>
							<el-input v-model="form.id" :disabled="!isCreate" placeholder="plan_vip_yearly / pack_credits_50" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="商品类型">
							<el-select v-model="form.kind" style="width: 100%">
								<el-option label="会员订阅套餐" value="subscription" />
								<el-option label="积分充值包" value="credit_pack" />
							</el-select>
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="展示名称" required>
							<el-input v-model="form.name" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="推荐角标">
							<el-input v-model="form.badge" placeholder="如 最受欢迎 / 立省 15%" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="实付售价(分)">
							<el-input-number v-model="form.priceFen" :min="0" :step="100" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="划线原价(分)">
							<el-input v-model="form.originalPriceFen" placeholder="留空不显示划线价" />
						</el-form-item>
					</el-col>
					<el-col :span="12">
						<el-form-item label="赠送积分数">
							<el-input-number v-model="form.grantCredits" :min="0" :step="100" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12" v-if="form.kind === 'subscription'">
						<el-form-item label="会员等级">
							<el-select v-model="form.tier" style="width: 100%">
								<el-option label="免费版 (free)" value="free" />
								<el-option label="个人版 (vip)" value="vip" />
								<el-option label="专业版 (pro)" value="pro" />
							</el-select>
						</el-form-item>
					</el-col>
					<el-col :span="12" v-if="form.kind === 'subscription'">
						<el-form-item label="有效天数">
							<el-input-number v-model="form.durationDays" :min="0" style="width: 100%" />
						</el-form-item>
					</el-col>
					<el-col :span="12" v-if="form.kind === 'subscription'">
						<el-form-item label="模型折扣系数">
							<el-input v-model="form.discountMultiplier" placeholder="1 / 0.9 / 0.8" />
						</el-form-item>
					</el-col>
				</el-row>
				<el-form-item label="一句话说明">
					<el-input v-model="form.description" />
				</el-form-item>
				<el-form-item label="权益文案（每行一条）">
					<el-input v-model="form.featuresText" type="textarea" :rows="4" />
				</el-form-item>
				<el-form-item label="排序与开关">
					<el-input-number v-model="form.sortOrder" :min="0" :max="9999" class="mr-4" />
					<el-checkbox v-model="form.enabled">上架销售</el-checkbox>
					<el-checkbox v-model="form.isFeatured">主推高亮</el-checkbox>
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="visible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="save">保存并同步主站</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const activeKind = ref<'subscription' | 'credit_pack'>('subscription');
const list = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const visible = ref(false);
const isCreate = ref(true);
const selectedIds = ref<string[]>([]);

function onSelectionChange(rows: any[]) {
	selectedIds.value = rows.map(r => r.id);
}

async function batchToggle(enabled: boolean) {
	if (!selectedIds.value.length) return;
	try {
		const res = await lcApi.post('/plans/batchToggle', { ids: selectedIds.value, enabled });
		ElMessage.success(`已${enabled ? '上架' : '下架'} ${res.affected ?? selectedIds.value.length} 个方案`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量操作失败');
	}
}
const fmt = (n: number) => new Intl.NumberFormat('zh-CN').format(Number(n) || 0);

const form = reactive({
	id: '',
	kind: 'subscription',
	tier: 'vip',
	name: '',
	description: '',
	badge: '',
	priceFen: 2900,
	originalPriceFen: '',
	durationDays: 30,
	grantCredits: 3500,
	discountMultiplier: '0.9',
	maxProjects: 15,
	maxSandboxes: 2,
	featuresText: '',
	isFeatured: false,
	enabled: true,
	sortOrder: 100
});

const filteredList = computed(() => list.value.filter(i => i.kind === activeKind.value));

async function load() {
	loading.value = true;
	try {
		list.value = await lcApi.post('/plans/list');
	} catch (err: any) {
		ElMessage.error(err?.message || '加载失败');
	} finally {
		loading.value = false;
	}
}

function openForm(row?: any) {
	isCreate.value = !row;
	Object.assign(form, {
		id: row?.id || '',
		kind: row?.kind || activeKind.value,
		tier: row?.tier || 'vip',
		name: row?.name || '',
		description: row?.description || '',
		badge: row?.badge || '',
		priceFen: row?.priceFen ?? 1000,
		originalPriceFen: row?.originalPriceFen != null ? String(row.originalPriceFen) : '',
		durationDays: row?.durationDays ?? (activeKind.value === 'subscription' ? 30 : 0),
		grantCredits: row?.grantCredits ?? 1000,
		discountMultiplier: row?.discountMultiplier ?? '1',
		maxProjects: row?.maxProjects ?? 10,
		maxSandboxes: row?.maxSandboxes ?? 2,
		featuresText: Array.isArray(row?.features) ? row.features.join('\n') : '',
		isFeatured: Boolean(row?.isFeatured),
		enabled: row ? row.enabled : true,
		sortOrder: row?.sortOrder ?? 100
	});
	visible.value = true;
}

async function save() {
	saving.value = true;
	try {
		const res = await lcApi.post('/plans/save', { ...form, isCreate: isCreate.value });
		ElMessage.success(`套餐已保存（${res.note || '已生效'}）`);
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除方案 ${row.name}？`, '提示', { type: 'warning' });
	try {
		await lcApi.post('/plans/delete', { id: row.id });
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
