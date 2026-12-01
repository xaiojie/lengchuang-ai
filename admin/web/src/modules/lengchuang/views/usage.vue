<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>模型用量与成本/应收核算明细</strong>
					<div class="flex gap-2">
						<el-input v-model="query.keyWord" placeholder="模型 / 项目 / 邮箱" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>
			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="ownerEmail" label="用户" min-width="160" show-overflow-tooltip />
				<el-table-column label="模型" min-width="175">
					<template #default="{ row }">{{ row.provider }}/{{ row.model }}</template>
				</el-table-column>
				<el-table-column label="Token（入/出/缓）" width="190">
					<template #default="{ row }">
						{{ row.inputTokens ?? '-' }} / {{ row.outputTokens ?? '-' }} / {{ row.cacheReadTokens ?? 0 }}
					</template>
				</el-table-column>
				<el-table-column label="官方成本 (¥)" width="115" align="right">
					<template #default="{ row }">{{ row.officialCostCny ? `¥${Number(row.officialCostCny).toFixed(5)}` : '—' }}</template>
				</el-table-column>
				<el-table-column label="应收金额 (¥)" width="115" align="right">
					<template #default="{ row }">{{ row.billedCostCny ? `¥${Number(row.billedCostCny).toFixed(5)}` : '—' }}</template>
				</el-table-column>
				<el-table-column label="实扣积分" width="95" align="right">
					<template #default="{ row }">{{ row.billedCredits ?? '—' }}</template>
				</el-table-column>
				<el-table-column label="生效倍率" width="90" align="center">
					<template #default="{ row }">{{ row.billingMultiplier ? `${row.billingMultiplier}x` : '—' }}</template>
				</el-table-column>
				<el-table-column prop="createdAt" label="时间" width="170" />
			</el-table>
			<div class="flex justify-end mt-3">
				<el-pagination v-model:current-page="query.page" v-model:page-size="query.size" :total="total" layout="total, prev, pager, next" @current-change="load" />
			</div>
		</el-card>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 25, keyWord: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/business/usage', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载失败');
	} finally {
		loading.value = false;
	}
}
const search = () => { query.page = 1; void load(); };
onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
