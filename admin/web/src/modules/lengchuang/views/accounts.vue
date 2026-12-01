<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>账号、会员与风控管理</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="邮箱 / 昵称 / ID" clearable style="width: 210px" size="small" @keyup.enter="search" />
						<el-select v-model="query.tier" placeholder="会员等级" clearable style="width: 115px" size="small" @change="search">
							<el-option label="免费版" value="free" />
							<el-option label="个人版" value="vip" />
							<el-option label="专业版" value="pro" />
						</el-select>
						<el-select v-model="query.status" placeholder="状态" clearable style="width: 105px" size="small" @change="search">
							<el-option label="正常" value="active" />
							<el-option label="已封禁" value="suspended" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="账号 / 昵称" min-width="200">
					<template #default="{ row }">
						<strong>{{ row.email }}</strong>
						<div class="text-xs text-gray-400">{{ row.displayName || '未设昵称' }} · {{ row.projectCount }} 个项目</div>
					</template>
				</el-table-column>
				<el-table-column label="会员等级 & 到期" width="175">
					<template #default="{ row }">
						<el-tag :type="row.effectiveTier === 'pro' ? 'danger' : row.effectiveTier === 'vip' ? 'warning' : 'info'" size="small">
							{{ row.effectiveTier.toUpperCase() }}
						</el-tag>
						<div class="text-xs text-gray-400 mt-1">{{ row.membershipExpiresAt ? row.membershipExpiresAt.slice(0, 10) : '长期/无' }}</div>
					</template>
				</el-table-column>
				<el-table-column label="可用积分" width="110" align="right">
					<template #default="{ row }"><strong>{{ fmt(row.balanceCredits) }}</strong></template>
				</el-table-column>
				<el-table-column label="累计充值 / 消耗" width="160" align="right">
					<template #default="{ row }">
						¥{{ (row.totalRechargedFen / 100).toFixed(2) }} / {{ fmt(row.totalSpentCredits) }} 积分
					</template>
				</el-table-column>
				<el-table-column label="状态" width="110" align="center">
					<template #default="{ row }">
						<el-tag :type="row.status === 'suspended' ? 'danger' : 'success'" size="small">
							{{ row.status === 'suspended' ? '已封禁' : '正常' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="createdAt" label="注册时间" width="170" />
				<el-table-column label="操作" width="230" fixed="right">
					<template #default="{ row }">
						<el-button size="small" link type="primary" @click="openEdit(row)">调会员</el-button>
						<el-button size="small" link type="success" @click="quickAdjust(row)">充/扣积分</el-button>
						<el-button size="small" link :type="row.status === 'suspended' ? 'warning' : 'danger'" @click="toggleSuspend(row)">
							{{ row.status === 'suspended' ? '解封' : '封禁' }}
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

		<el-dialog v-model="editVisible" :title="`调整会员：${editForm.email}`" width="460px">
			<el-form :model="editForm" label-width="105px">
				<el-form-item label="会员等级">
					<el-select v-model="editForm.membershipTier" style="width: 100%">
						<el-option label="免费版 (free)" value="free" />
						<el-option label="个人版 (vip)" value="vip" />
						<el-option label="专业版 (pro)" value="pro" />
					</el-select>
				</el-form-item>
				<el-form-item v-if="editForm.membershipTier !== 'free'" label="到期时间">
					<el-date-picker
						v-model="editForm.membershipExpiresAt"
						type="datetime"
						value-format="YYYY-MM-DDTHH:mm:ss.000Z"
						placeholder="留空表示长期有效"
						style="width: 100%"
					/>
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="editVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="saveEdit">保存</el-button>
			</template>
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
const saving = ref(false);
const editVisible = ref(false);
const fmt = (n: number) => new Intl.NumberFormat('zh-CN').format(Number(n) || 0);

const query = reactive({ page: 1, size: 20, tier: '', status: '', keyWord: '' });
const editForm = reactive({ accountId: '', email: '', membershipTier: 'free', membershipExpiresAt: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/accounts/page', query);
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

function openEdit(row: any) {
	Object.assign(editForm, {
		accountId: row.id,
		email: row.email,
		membershipTier: row.membershipTier || 'free',
		membershipExpiresAt: row.membershipExpiresAt || ''
	});
	editVisible.value = true;
}

async function saveEdit() {
	saving.value = true;
	try {
		await lcApi.post('/accounts/updateCommercial', {
			accountId: editForm.accountId,
			membershipTier: editForm.membershipTier,
			membershipExpiresAt: editForm.membershipExpiresAt || null
		});
		ElMessage.success('会员信息已更新');
		editVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function quickAdjust(row: any) {
	const { value } = await ElMessageBox.prompt(`给 ${row.email} 赠/扣积分（如 500 或 -200）：`, '快捷调账', {
		inputValidator: v => (/^-?[1-9]\d*$/.test((v || '').trim()) ? true : '请输入非零整数')
	});
	const { value: remark } = await ElMessageBox.prompt('请填写调账原因（记入财务账本）：', '审计原因', {
		inputValue: '管理员后台手工调整'
	});
	try {
		const res = await lcApi.post('/credits/adjust', {
			accountIdOrEmail: row.id,
			deltaCredits: Number(value.trim()),
			remark
		});
		ElMessage.success(`调账完成，最新余额 ${res.balanceAfter} 积分`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '调账失败');
	}
}

async function toggleSuspend(row: any) {
	const next = row.status === 'suspended' ? 'active' : 'suspended';
	let reason = '';
	if (next === 'suspended') {
		const res = await ElMessageBox.prompt(`确认封禁账号 ${row.email}？请填写封禁原因：`, '风控封禁', {
			inputValue: '涉嫌异常刷量或违规使用'
		});
		reason = res.value;
	} else {
		await ElMessageBox.confirm(`确认解封账号 ${row.email}？`, '解除封禁', { type: 'info' });
	}
	try {
		await lcApi.post('/accounts/updateCommercial', {
			accountId: row.id,
			status: next,
			suspendReason: reason || null
		});
		ElMessage.success(next === 'suspended' ? '已封禁该账号' : '已解封该账号');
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
