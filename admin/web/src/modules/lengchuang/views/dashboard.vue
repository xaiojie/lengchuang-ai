<template>
	<div class="lc-page">
		<el-alert
			v-if="data"
			:type="data.settings.trialFreeMode ? 'warning' : 'success'"
			:closable="false"
			show-icon
			class="mb-4"
		>
			<template #title>
				<div class="flex flex-wrap items-center justify-between gap-2 w-full">
					<span>
						当前运营模式：
						<strong>{{
							data.settings.trialFreeMode
								? '试运营免扣费（记录成本与应收，暂不扣用户余额）'
								: '正式商业计费（自动扣积分 + 余额不足 402 引导充值）'
						}}</strong>
						· 全局倍率 <strong>{{ data.settings.globalBillingMultiplier }}x</strong>
						· 汇率 <strong>1 元 = {{ data.settings.creditsPerYuan }} 积分</strong>
					</span>
					<div class="flex gap-2">
						<el-button size="small" @click="router.push('/lengchuang/settings')">
							调整计费参数
						</el-button>
						<el-button size="small" type="primary" :loading="loading" @click="load">
							刷新看板
						</el-button>
					</div>
				</div>
			</template>
		</el-alert>

		<el-row :gutter="14" class="mb-4" v-if="data">
			<el-col :xs="24" :sm="12" :lg="6">
				<el-card shadow="never" class="lc-kpi-card">
					<div class="lc-kpi-label">近 30 天实付营收（今日 ¥{{ data.kpis.todayRevenueCny.toFixed(2) }}）</div>
					<div class="lc-kpi-val text-primary">¥{{ data.kpis.monthRevenueCny.toFixed(2) }}</div>
					<div class="lc-kpi-sub">
						累计营收 ¥{{ data.kpis.totalRevenueCny.toFixed(2) }} · {{ data.kpis.paidOrders }} 笔已付订单
					</div>
				</el-card>
			</el-col>
			<el-col :xs="24" :sm="12" :lg="6">
				<el-card shadow="never" class="lc-kpi-card">
					<div class="lc-kpi-label">近 30 天上游 API 成本（今日 ¥{{ data.kpis.todayOfficialCostCny.toFixed(4) }}）</div>
					<div class="lc-kpi-val">¥{{ data.kpis.monthOfficialCostCny.toFixed(4) }}</div>
					<div class="lc-kpi-sub">
						应收折合 ¥{{ data.kpis.monthBilledCny.toFixed(4) }} · {{ fmt(data.kpis.monthCalls) }} 次调用
					</div>
				</el-card>
			</el-col>
			<el-col :xs="24" :sm="12" :lg="6">
				<el-card shadow="never" class="lc-kpi-card">
					<div class="lc-kpi-label">近 30 天平台毛利 & 毛利率</div>
					<div
						class="lc-kpi-val"
						:style="{ color: data.kpis.monthGrossProfitCny >= 0 ? '#15844a' : '#c43131' }"
					>
						¥{{ data.kpis.monthGrossProfitCny.toFixed(2) }}
					</div>
					<div class="lc-kpi-sub">
						实付毛利率 {{ data.kpis.monthGrossMarginPct ?? '—' }}% · 定价毛利率
						{{ data.kpis.monthBilledMarginPct ?? '—' }}%
					</div>
				</el-card>
			</el-col>
			<el-col :xs="24" :sm="12" :lg="6">
				<el-card shadow="never" class="lc-kpi-card">
					<div class="lc-kpi-label">用户规模 & 活跃沙箱容器</div>
					<div class="lc-kpi-val">{{ fmt(data.kpis.totalAccounts) }} 账号</div>
					<div class="lc-kpi-sub">
						付费会员 {{ data.kpis.paidMembers }} · 作品 {{ data.kpis.totalPublications }} · 沙箱
						{{ data.kpis.dockerAvailable ? `${data.kpis.runningSandboxes}/${data.kpis.totalSandboxes}` : '未接入' }}
					</div>
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never" class="mb-4" v-if="data">
			<template #header>
				<div class="flex items-center justify-between">
					<strong>近 14 天「实付营收 vs 上游 API 成本 vs 毛利」趋势</strong>
					<el-tag size="small" type="info">单位：人民币（元）</el-tag>
				</div>
			</template>
			<v-chart class="lc-chart" :option="chartOption" autoresize />
		</el-card>

		<el-row :gutter="14" class="mb-4" v-if="data">
			<el-col :xs="24" :lg="10">
				<el-card shadow="never">
					<template #header><strong>近 30 天大模型调用次数占比</strong></template>
					<v-chart class="lc-chart-sm" :option="modelPieOption" autoresize />
				</el-card>
			</el-col>
			<el-col :xs="24" :lg="14">
				<el-card shadow="never">
					<template #header><strong>近 30 天各模型成本 vs 应收金额 (¥)</strong></template>
					<v-chart class="lc-chart-sm" :option="modelBarOption" autoresize />
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never" v-if="data">
			<template #header>
				<div class="flex items-center justify-between">
					<strong>近 30 天模型消耗与毛利分布</strong>
					<el-button size="small" @click="router.push('/lengchuang/models')">配置模型与倍率</el-button>
				</div>
			</template>
			<el-table :data="data.modelLeaderboard" border stripe size="small">
				<el-table-column prop="model" label="模型" min-width="180">
					<template #default="{ row }">
						<strong>{{ row.model }}</strong>
						<div class="text-xs text-gray-400">{{ row.provider }}</div>
					</template>
				</el-table-column>
				<el-table-column prop="calls" label="调用次数" width="100" align="right" />
				<el-table-column label="总 Token" width="130" align="right">
					<template #default="{ row }">{{ fmt(row.totalTokens) }}</template>
				</el-table-column>
				<el-table-column label="官方成本 (¥)" width="130" align="right">
					<template #default="{ row }">¥{{ row.officialCostCny.toFixed(4) }}</template>
				</el-table-column>
				<el-table-column label="应收金额 (¥)" width="130" align="right">
					<template #default="{ row }">¥{{ row.billedCostCny.toFixed(4) }}</template>
				</el-table-column>
				<el-table-column label="实扣积分" width="110" align="right">
					<template #default="{ row }">{{ fmt(row.billedCredits) }}</template>
				</el-table-column>
				<el-table-column label="理论毛利 / 毛利率" width="160" align="right">
					<template #default="{ row }">
						<el-tag :type="row.profitCny >= 0 ? 'success' : 'danger'" size="small">
							¥{{ row.profitCny.toFixed(4) }} ({{ row.marginPct }}%)
						</el-tag>
					</template>
				</el-table-column>
			</el-table>
		</el-card>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { use } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import VChart from 'vue-echarts';
import { lcApi } from '../service';

use([CanvasRenderer, BarChart, LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent]);

const router = useRouter();
const loading = ref(false);
const data = ref<any>(null);
const fmt = (n: number) => new Intl.NumberFormat('zh-CN').format(Number(n) || 0);

const chartOption = computed(() => {
	const trend = data.value?.trend || [];
	return {
		tooltip: { trigger: 'axis' },
		legend: { data: ['实付营收(元)', '上游成本(元)', '净毛利(元)'] },
		grid: { left: 48, right: 20, top: 36, bottom: 28 },
		xAxis: { type: 'category', data: trend.map((i: any) => i.day.slice(5)) },
		yAxis: { type: 'value' },
		series: [
			{ name: '实付营收(元)', type: 'bar', data: trend.map((i: any) => i.revenueCny), itemStyle: { color: '#7853ce' } },
			{ name: '上游成本(元)', type: 'bar', data: trend.map((i: any) => i.officialCostCny), itemStyle: { color: '#f59e0b' } },
			{ name: '净毛利(元)', type: 'line', smooth: true, data: trend.map((i: any) => i.grossProfitCny), itemStyle: { color: '#15844a' } }
		]
	};
});

const modelPieOption = computed(() => {
	const items = data.value?.modelLeaderboard || [];
	return {
		tooltip: { trigger: 'item', formatter: '{b}: {c} 次 ({d}%)' },
		legend: { bottom: 0, type: 'scroll' },
		series: [
			{
				name: '调用次数',
				type: 'pie',
				radius: ['42%', '68%'],
				center: ['50%', '44%'],
				itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
				data: items.map((i: any) => ({ name: i.model, value: i.calls }))
			}
		]
	};
});

const modelBarOption = computed(() => {
	const items = (data.value?.modelLeaderboard || []).slice(0, 8);
	return {
		tooltip: { trigger: 'axis' },
		legend: { data: ['官方成本(¥)', '应收金额(¥)', '毛利(¥)'] },
		grid: { left: 48, right: 16, top: 34, bottom: 36 },
		xAxis: { type: 'category', data: items.map((i: any) => i.model), axisLabel: { interval: 0, rotate: items.length > 4 ? 18 : 0 } },
		yAxis: { type: 'value' },
		series: [
			{ name: '官方成本(¥)', type: 'bar', data: items.map((i: any) => i.officialCostCny), itemStyle: { color: '#f59e0b' } },
			{ name: '应收金额(¥)', type: 'bar', data: items.map((i: any) => i.billedCostCny), itemStyle: { color: '#7853ce' } },
			{ name: '毛利(¥)', type: 'bar', data: items.map((i: any) => i.profitCny), itemStyle: { color: '#15844a' } }
		]
	};
});

async function load() {
	loading.value = true;
	try {
		data.value = await lcApi.post('/dashboard/summary');
	} catch (err: any) {
		ElMessage.error(err?.message || '加载经营看板失败');
	} finally {
		loading.value = false;
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
.lc-kpi-card { border-radius: 10px; }
.lc-kpi-label { font-size: 12px; color: #6b7280; margin-bottom: 6px; }
.lc-kpi-val { font-size: 24px; font-weight: 700; line-height: 1.25; margin-bottom: 4px; }
.lc-kpi-sub { font-size: 12px; color: #9ca3af; }
.lc-chart { height: 290px; width: 100%; }
.lc-chart-sm { height: 260px; width: 100%; }
</style>
