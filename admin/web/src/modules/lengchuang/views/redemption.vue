<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>兑换码批次与核销管理</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="兑换码 / 批次备注 / 核销邮箱" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-select v-model="query.status" placeholder="状态" clearable style="width: 110px" size="small" @change="search">
							<el-option label="可用" value="active" />
							<el-option label="已使用" value="used" />
							<el-option label="已停用" value="disabled" />
						</el-select>
						<el-button size="small" @click="search">查询</el-button>
						<el-button size="small" type="primary" @click="genVisible = true">批量生成兑换码</el-button>
					</div>
				</div>
			</template>

			<div v-if="selectedRows.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedRows.length }} 个兑换码：</span>
				<el-button size="small" type="success" plain @click="batchToggle('active')">批量启用</el-button>
				<el-button size="small" type="danger" plain @click="batchToggle('disabled')">批量停用</el-button>
				<el-button size="small" @click="exportSelectedCsv">导出选中 CSV</el-button>
			</div>

			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column prop="code" label="兑换码" min-width="195">
					<template #default="{ row }"><code>{{ row.code }}</code></template>
				</el-table-column>
				<el-table-column label="权益内容" min-width="170">
					<template #default="{ row }">
						<span v-if="row.grantCredits > 0">+{{ row.grantCredits }} 积分</span>
						<el-tag v-if="row.membershipTier" size="small" type="warning" class="ml-1">
							{{ row.membershipTier.toUpperCase() }} {{ row.durationDays }}天
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="状态" width="90" align="center">
					<template #default="{ row }">
						<el-tag :type="row.status === 'active' ? 'success' : row.status === 'used' ? 'info' : 'danger'" size="small">
							{{ row.status === 'active' ? '可用' : row.status === 'used' ? '已核销' : '已停用' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="usedByEmail" label="核销账号" min-width="170" show-overflow-tooltip />
				<el-table-column prop="batchNote" label="批次备注" min-width="150" show-overflow-tooltip />
				<el-table-column prop="expiresAt" label="过期时间" width="165" />
				<el-table-column label="操作" width="100" fixed="right">
					<template #default="{ row }">
						<el-button v-if="row.status !== 'used'" size="small" link :type="row.status === 'active' ? 'danger' : 'success'" @click="toggle(row)">
							{{ row.status === 'active' ? '停用' : '启用' }}
						</el-button>
					</template>
				</el-table-column>
			</el-table>

			<div class="flex justify-end mt-3">
				<el-pagination
					v-model:current-page="query.page"
					v-model:page-size="query.size"
					:total="total"
					layout="total, prev, pager, next"
					@current-change="load"
				/>
			</div>
		</el-card>

		<el-dialog v-model="genVisible" title="批量生成兑换码" width="540px">
			<el-form :model="genForm" label-width="110px">
				<el-form-item label="生成数量">
					<el-input-number v-model="genForm.count" :min="1" :max="200" />
				</el-form-item>
				<el-form-item label="前缀">
					<el-input v-model="genForm.prefix" placeholder="LC / VIP" style="width: 160px" />
				</el-form-item>
				<el-form-item label="赠送积分">
					<el-input-number v-model="genForm.grantCredits" :min="0" :step="100" />
				</el-form-item>
				<el-form-item label="赠送会员等级">
					<el-select v-model="genForm.membershipTier" clearable placeholder="不赠送会员" style="width: 180px">
						<el-option label="个人版 (VIP)" value="vip" />
						<el-option label="专业版 (Pro)" value="pro" />
					</el-select>
				</el-form-item>
				<el-form-item v-if="genForm.membershipTier" label="会员有效天数">
					<el-input-number v-model="genForm.durationDays" :min="1" :max="3650" />
				</el-form-item>
				<el-form-item label="批次备注">
					<el-input v-model="genForm.batchNote" placeholder="如：首批种子用户内测卡" />
				</el-form-item>
			</el-form>
			<div v-if="generatedCodes.length" class="mt-3">
				<div class="flex items-center justify-between mb-1">
					<strong>新生成 {{ generatedCodes.length }} 个兑换码：</strong>
					<el-button size="small" type="success" plain @click="copyCodes">一键复制全部</el-button>
				</div>
				<el-input type="textarea" :rows="5" readonly :model-value="generatedCodes.join('\n')" />
			</div>
			<template #footer>
				<el-button @click="genVisible = false">关闭</el-button>
				<el-button type="primary" :loading="generating" @click="generate">立即生成</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const genVisible = ref(false);
const generating = ref(false);
const generatedCodes = ref<string[]>([]);
const selectedRows = ref<any[]>([]);

function onSelectionChange(rows: any[]) {
	selectedRows.value = rows;
}

async function batchToggle(status: 'active' | 'disabled') {
	const codes = selectedRows.value.filter(r => r.status !== 'used').map(r => r.code);
	if (!codes.length) {
		ElMessage.warning('所选兑换码均已核销，无法变更状态');
		return;
	}
	try {
		const res = await lcApi.post('/redemption/batchToggle', { codes, status });
		ElMessage.success(`已${status === 'active' ? '启用' : '停用'} ${res.affected ?? codes.length} 个未核销兑换码`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量操作失败');
	}
}

function exportSelectedCsv() {
	if (!selectedRows.value.length) return;
	const header = '兑换码,赠送积分,会员等级,天数,状态,批次备注,过期时间';
	const lines = selectedRows.value.map(r =>
		[r.code, r.grantCredits, r.membershipTier || '', r.durationDays || 0, r.status, r.batchNote || '', r.expiresAt || '']
			.map(v => `"${String(v).replace(/"/g, '""')}"`)
			.join(',')
	);
	const blob = new Blob(['\ufeff' + [header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `redemption-codes-${Date.now()}.csv`;
	a.click();
	URL.revokeObjectURL(url);
}

const query = reactive({ page: 1, size: 20, status: '', keyWord: '' });
const genForm = reactive({ count: 5, prefix: 'LC', grantCredits: 1000, membershipTier: '', durationDays: 30, batchNote: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/redemption/page', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载失败');
	} finally {
		loading.value = false;
	}
}

function search() {
	query.page = 1;
	void load();
}

async function generate() {
	generating.value = true;
	try {
		const res = await lcApi.post('/redemption/generate', genForm);
		generatedCodes.value = res.codes || [];
		ElMessage.success(`成功生成 ${res.count} 个兑换码`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '生成失败');
	} finally {
		generating.value = false;
	}
}

async function copyCodes() {
	await navigator.clipboard.writeText(generatedCodes.value.join('\n'));
	ElMessage.success('已复制到剪贴板');
}

async function toggle(row: any) {
	const next = row.status === 'active' ? 'disabled' : 'active';
	try {
		await lcApi.post('/redemption/toggle', { code: row.code, status: next });
		ElMessage.success(next === 'disabled' ? '已停用' : '已启用');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '操作失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
