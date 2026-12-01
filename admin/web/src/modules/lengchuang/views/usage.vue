<template>
	<div class="lc-page">
		<el-card shadow="never" class="mb-4" v-if="leaderboard.length">
			<template #header>
				<div class="flex items-center justify-between">
					<strong>近 30 天大模型调用量与成本/应收分布</strong>
					<el-tag size="small" type="info">Top {{ leaderboard.length }} 模型</el-tag>
				</div>
			</template>
			<v-chart class="lc-usage-chart" :option="usageChartOption" autoresize />
		</el-card>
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
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import VChart from 'vue-echarts';
import { lcApi } from '../service';

use([CanvasRenderer, BarChart, LineChart, GridComponent, TooltipComponent, LegendComponent]);

const list = ref<any[]>([]);
const leaderboard = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 25, keyWord: '' });

const usageChartOption = computed(() => {
	const items = leaderboard.value.slice(0, 10);
	return {
		tooltip: { trigger: 'axis' },
		legend: { data: ['官方成本(¥)', '应收金额(¥)', '调用次数'] },
		grid: { left: 48, right: 48, top: 34, bottom: 32 },
		xAxis: { type: 'category', data: items.map(i => i.model), axisLabel: { interval: 0, rotate: items.length > 5 ? 16 : 0 } },
		yAxis: [{ type: 'value', name: '金额(¥)' }, { type: 'value', name: '次数' }],
		series: [
			{ name: '官方成本(¥)', type: 'bar', data: items.map(i => i.officialCostCny), itemStyle: { color: '#f59e0b' } },
			{ name: '应收金额(¥)', type: 'bar', data: items.map(i => i.billedCostCny), itemStyle: { color: '#7853ce' } },
			{ name: '调用次数', type: 'line', yAxisIndex: 1, smooth: true, data: items.map(i => i.calls), itemStyle: { color: '#10b981' } }
		]
	};
});

async function load() {
	loading.value = true;
	try {
		const [res, dash] = await Promise.all([
			lcApi.post('/business/usage', query),
			lcApi.post('/dashboard/summary').catch(() => null)
		]);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
		if (dash?.modelLeaderboard) leaderboard.value = dash.modelLeaderboard;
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
.lc-usage-chart { height: 240px; width: 100%; }
</style>
