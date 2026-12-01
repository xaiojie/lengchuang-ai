<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>全站积分账本与人工调账</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="用户邮箱 / 备注 / 关联单号" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-select v-model="query.kind" placeholder="变动类型" clearable style="width: 130px" size="small" @change="search">
							<el-option label="注册赠分" value="register_bonus" />
							<el-option label="积分充值" value="recharge" />
							<el-option label="套餐赠分" value="subscription_grant" />
							<el-option label="模型扣费" value="usage_deduct" />
							<el-option label="兑换码" value="redeem" />
							<el-option label="人工调账" value="admin_adjust" />
							<el-option label="退款回收" value="refund" />
						</el-select>
						<el-button size="small" @click="search">查询</el-button>
						<el-button size="small" type="primary" @click="adjustVisible = true">人工赠/扣积分</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="accountEmail" label="用户邮箱" min-width="180" show-overflow-tooltip />
				<el-table-column prop="kind" label="类型" width="120" align="center">
					<template #default="{ row }">
						<el-tag size="small" type="info">{{ kindLabel(row.kind) }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="变动积分" width="120" align="right">
					<template #default="{ row }">
						<strong :style="{ color: row.deltaCredits >= 0 ? '#15844a' : '#c43131' }">
							{{ row.deltaCredits >= 0 ? `+${row.deltaCredits}` : row.deltaCredits }}
						</strong>
					</template>
				</el-table-column>
				<el-table-column prop="balanceAfter" label="变动后余额" width="115" align="right" />
				<el-table-column prop="remark" label="备注与审计说明" min-width="240" show-overflow-tooltip />
				<el-table-column prop="createdAt" label="时间" width="175" />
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

		<el-dialog v-model="adjustVisible" title="管理员手工赠扣积分（记入审计账本）" width="480px">
			<el-form :model="adj" label-width="100px">
				<el-form-item label="目标账号" required>
					<el-input v-model="adj.accountIdOrEmail" placeholder="用户邮箱或账号 ID" />
				</el-form-item>
				<el-form-item label="变动积分" required>
					<el-input-number v-model="adj.deltaCredits" :step="100" style="width: 100%" />
					<div class="text-xs text-gray-400">正数为赠送入账，负数为扣减回收</div>
				</el-form-item>
				<el-form-item label="调账原因" required>
					<el-input v-model="adj.remark" type="textarea" :rows="3" placeholder="必填，将持久化写入不可篡改财务账本" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="adjustVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="submitAdjust">确认入账</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';

const LABELS: Record<string, string> = {
	register_bonus: '注册赠分',
	recharge: '积分充值',
	subscription_grant: '套餐赠分',
	usage_deduct: '模型扣费',
	redeem: '兑换码',
	admin_adjust: '人工调账',
	refund: '退款回收'
};
const kindLabel = (k: string) => LABELS[k] || k;

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const adjustVisible = ref(false);
const saving = ref(false);

const query = reactive({ page: 1, size: 25, kind: '', keyWord: '' });
const adj = reactive({ accountIdOrEmail: '', deltaCredits: 500, remark: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/credits/page', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载账本失败');
	} finally {
		loading.value = false;
	}
}

function search() {
	query.page = 1;
	void load();
}

async function submitAdjust() {
	saving.value = true;
	try {
		const res = await lcApi.post('/credits/adjust', adj);
		ElMessage.success(`调账成功：${res.email} 当前余额 ${res.balanceAfter} 积分`);
		adjustVisible.value = false;
		adj.remark = '';
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '调账失败');
	} finally {
		saving.value = false;
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
