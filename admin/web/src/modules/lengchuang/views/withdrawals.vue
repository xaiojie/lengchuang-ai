<template>
	<div class="lc-page">
		<el-row :gutter="12" class="mb-3">
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">待人工打款申请</div>
					<div class="text-2xl font-bold mt-1 text-amber-600">{{ summary.pendingCount }} 笔</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">待人工实付净额（80%）</div>
					<div class="text-2xl font-bold mt-1 text-amber-600">{{ yuan(summary.pendingNetFen) }}</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">累计已实付创作者</div>
					<div class="text-2xl font-bold mt-1 text-emerald-600">{{ yuan(summary.paidNetFen) }}</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">累计平台服务费收益（20%）</div>
					<div class="text-2xl font-bold mt-1 text-indigo-600">{{ yuan(summary.totalFeeFen) }}</div>
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>创作者提现管理（满 ¥100 提现 · 20% 平台费 · 人工转账）</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="提现单号 / 账号 / 姓名 / 邮箱" clearable size="small" style="width: 240px" @keyup.enter="search" />
						<el-select v-model="query.status" placeholder="状态" clearable size="small" style="width: 130px" @change="search">
							<el-option label="待人工打款" value="pending" />
							<el-option label="已打款" value="paid" />
							<el-option label="已驳回" value="rejected" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="提现单号 / 时间" width="190">
					<template #default="{ row }">
						<div class="font-mono text-xs">{{ row.withdrawalNo }}</div>
						<div class="text-xs text-gray-400">{{ row.createdAt?.slice(0, 19).replace('T', ' ') }}</div>
					</template>
				</el-table-column>
				<el-table-column label="创作者账号" width="175">
					<template #default="{ row }">
						<div>{{ row.creatorName || '未设昵称' }}</div>
						<div class="text-xs text-gray-400">{{ row.creatorEmail }}</div>
					</template>
				</el-table-column>
				<el-table-column label="申请金额" width="100" align="right">
					<template #default="{ row }">{{ yuan(row.grossAmountFen) }}</template>
				</el-table-column>
				<el-table-column label="平台费(20%)" width="100" align="right">
					<template #default="{ row }">-{{ yuan(row.platformFeeFen) }}</template>
				</el-table-column>
				<el-table-column label="应人工实付(80%)" width="125" align="right">
					<template #default="{ row }">
						<strong class="text-emerald-600 text-sm">{{ yuan(row.netPayoutFen) }}</strong>
					</template>
				</el-table-column>
				<el-table-column label="用户个人收款信息" min-width="240">
					<template #default="{ row }">
						<div>
							<el-tag size="small" class="mr-1">{{ methodLabel(row.payoutMethod) }}</el-tag>
							<strong>{{ row.payoutName }}</strong> · <span class="font-mono">{{ row.payoutAccount }}</span>
						</div>
						<div v-if="row.payoutExtra" class="text-xs text-gray-400 mt-0.5">{{ row.payoutExtra }}</div>
					</template>
				</el-table-column>
				<el-table-column label="状态与备注" width="160">
					<template #default="{ row }">
						<el-tag :type="row.status === 'paid' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'" size="small">
							{{ row.status === 'paid' ? '已人工打款' : row.status === 'rejected' ? '已驳回退回' : '待人工打款' }}
						</el-tag>
						<div v-if="row.adminRemark" class="text-xs text-gray-400 mt-0.5">{{ row.adminRemark }}</div>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="215" fixed="right">
					<template #default="{ row }">
						<el-button size="small" link type="info" @click="copyPayout(row)">复制收款</el-button>
						<el-button v-if="row.status === 'pending'" size="small" link type="success" @click="approve(row)">标记已打款</el-button>
						<el-button v-if="row.status === 'pending'" size="small" link type="danger" @click="reject(row)">驳回退回</el-button>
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
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const summary = reactive({ pendingCount: 0, pendingGrossFen: 0, pendingNetFen: 0, paidNetFen: 0, totalFeeFen: 0 });
const query = reactive({ page: 1, size: 20, status: '', keyWord: '' });
const yuan = (fen: number) => `¥${((Number(fen) || 0) / 100).toFixed(2)}`;
const methodLabel = (m: string) => (m === 'wechat' ? '微信收款' : m === 'bank' ? '银行卡' : '支付宝');

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/withdrawals/page', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
		Object.assign(summary, res.summary || {});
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

async function copyPayout(row: any) {
	const text = `提现单号：${row.withdrawalNo}\n收款方式：${methodLabel(row.payoutMethod)}\n姓名：${row.payoutName}\n账号：${row.payoutAccount}${row.payoutExtra ? `\n备注：${row.payoutExtra}` : ''}\n应实付金额（80%）：${yuan(row.netPayoutFen)}`;
	try {
		await navigator.clipboard.writeText(text);
		ElMessage.success('已复制收款与实付信息');
	} catch {
		ElMessage.warning('请手动复制收款信息');
	}
}

async function approve(row: any) {
	const { value } = await ElMessageBox.prompt(
		`请确认已人工向 ${row.payoutName}（${methodLabel(row.payoutMethod)}：${row.payoutAccount}）转账 ${yuan(row.netPayoutFen)}。可填写转账单号或备注：`,
		'标记已人工打款',
		{ inputValue: '已通过支付宝/微信完成人工转账', confirmButtonText: '确认已打款', cancelButtonText: '取消' }
	);
	try {
		await lcApi.post('/withdrawals/markPaid', { id: row.id, adminRemark: value });
		ElMessage.success('已标记打款完成');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '操作失败');
	}
}

async function reject(row: any) {
	const { value } = await ElMessageBox.prompt(
		`驳回后将自动退回 ${yuan(row.grossAmountFen)} 到用户创作者资金余额，请填写驳回原因：`,
		'驳回提现申请',
		{
			inputValidator: v => (v && v.trim() ? true : '请填写驳回原因'),
			confirmButtonText: '确认驳回',
			cancelButtonText: '取消'
		}
	);
	try {
		await lcApi.post('/withdrawals/reject', { id: row.id, adminRemark: value.trim() });
		ElMessage.success('已驳回并退回余额');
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
