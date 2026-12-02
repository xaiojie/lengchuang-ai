<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>支付订单与对账中心</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="订单号 / 流水号 / 邮箱" clearable style="width: 210px" size="small" @keyup.enter="search" />
						<el-select v-model="query.status" placeholder="状态" clearable style="width: 110px" size="small" @change="search">
							<el-option label="待支付" value="pending" />
							<el-option label="已支付" value="paid" />
							<el-option label="已关闭" value="closed" />
							<el-option label="已退款" value="refunded" />
						</el-select>
						<el-select v-model="query.channel" placeholder="渠道" clearable style="width: 110px" size="small" @change="search">
							<el-option label="微信支付" value="wechat" />
							<el-option label="支付宝" value="alipay" />
							<el-option label="兑换码" value="redemption" />
							<el-option label="人工录单" value="manual" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
						<el-button size="small" @click="exportCsv">导出 CSV</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="orderNo" label="商户订单号" min-width="190" />
				<el-table-column prop="accountEmail" label="用户邮箱" min-width="180" show-overflow-tooltip />
				<el-table-column prop="planName" label="商品方案" min-width="140" />
				<el-table-column prop="channel" label="渠道" width="100" align="center">
					<template #default="{ row }">
						<el-tag size="small" effect="plain">{{ channelLabel(row.channel) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="应付 / 实付" width="140" align="right">
					<template #default="{ row }">
						¥{{ (row.amountFen / 100).toFixed(2) }} / <strong>¥{{ (row.paidFen / 100).toFixed(2) }}</strong>
					</template>
				</el-table-column>
				<el-table-column label="状态" width="95" align="center">
					<template #default="{ row }">
						<el-tag :type="statusType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="createdAt" label="下单时间" width="175" />
				<el-table-column label="操作" width="220" fixed="right">
					<template #default="{ row }">
						<el-button size="small" link type="primary" @click="inspect(row)">回调报文</el-button>
						<el-button v-if="row.status === 'pending'" size="small" link type="success" @click="manualSettle(row)">
							人工补单
						</el-button>
						<el-button v-if="row.status === 'paid'" size="small" link type="danger" @click="refundOrder(row)">
							退款回收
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

		<el-dialog v-model="rawVisible" title="订单快照与原始回调报文" width="640px">
			<pre class="lc-pre">{{ rawContent }}</pre>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const rawVisible = ref(false);
const rawContent = ref('');

const query = reactive({ page: 1, size: 20, status: '', channel: '', keyWord: '' });

const statusType = (s: string) => (s === 'paid' ? 'success' : s === 'pending' ? 'warning' : s === 'refunded' ? 'danger' : 'info');
const statusLabel = (s: string) => ({ pending: '待支付', paid: '已支付', closed: '已关闭', refunded: '已退款' }[s] || s);
const channelLabel = (c: string) => ({ wechat: '微信支付', alipay: '支付宝', redemption: '兑换码', manual: '人工录单' }[c] || c);

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/orders/page', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载订单失败');
	} finally {
		loading.value = false;
	}
}

function search() {
	query.page = 1;
	void load();
}

function inspect(row: any) {
	rawContent.value = JSON.stringify(
		{ orderNo: row.orderNo, tradeNo: row.tradeNo, planSnapshot: row.planSnapshotJson, rawNotify: row.rawNotifyJson },
		null,
		2
	);
	rawVisible.value = true;
}

async function manualSettle(row: any) {
	const { value } = await ElMessageBox.prompt(`确认手工核销订单 ${row.orderNo}（¥${(row.amountFen / 100).toFixed(2)}）并发放权益？请输入备注：`, '人工确认入账', {
		inputValue: '对公转账已核实收款'
	});
	try {
		await lcApi.post('/orders/manualSettle', { orderNo: row.orderNo, reason: value });
		ElMessage.success('补单成功，权益已原子入账');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '操作失败');
	}
}

async function refundOrder(row: any) {
	const { value } = await ElMessageBox.prompt(`确认标记订单 ${row.orderNo} 为已退款并回收对应赠送积分？请填写退款原因：`, '订单退款', {
		inputValidator: v => Boolean(v && v.trim()) || '请填写退款原因'
	});
	try {
		await lcApi.post('/orders/refund', { orderNo: row.orderNo, reason: value });
		ElMessage.success('已标记退款并回收积分');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '退款失败');
	}
}

function exportCsv() {
	const header = ['订单号', '渠道流水号', '用户邮箱', '方案', '渠道', '状态', '应付(元)', '实付(元)', '下单时间', '支付时间'];
	const escape = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
	const lines = [
		header.map(escape).join(','),
		...list.value.map(o =>
			[o.orderNo, o.tradeNo, o.accountEmail, o.planName, o.channel, o.status, (o.amountFen / 100).toFixed(2), (o.paidFen / 100).toFixed(2), o.createdAt, o.paidAt]
				.map(escape)
				.join(',')
		)
	];
	const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `lengchuang-orders-${new Date().toISOString().slice(0, 10)}.csv`;
	a.click();
	URL.revokeObjectURL(url);
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
.lc-pre { background: #141625; color: #e2e8f0; padding: 14px; border-radius: 8px; overflow: auto; max-height: 420px; font-size: 12px; }
</style>
