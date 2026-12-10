<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>账号、会员与风控管理</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="邮箱 / 昵称 / ID" clearable style="width: 210px" size="small" @keyup.enter="search" />
						<el-select v-model="query.tiers" multiple collapse-tags collapse-tags-tooltip placeholder="会员等级（多选）" clearable style="width: 175px" size="small" @change="search">
							<el-option label="免费版" value="free" />
							<el-option label="个人版" value="vip" />
							<el-option label="专业版" value="pro" />
						</el-select>
						<el-select v-model="query.statuses" multiple collapse-tags placeholder="状态（多选）" clearable style="width: 155px" size="small" @change="search">
							<el-option label="正常" value="active" />
							<el-option label="已封禁" value="suspended" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>

			<div v-if="selectedIds.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedIds.length }} 个账号：</span>
				<el-button size="small" type="primary" plain @click="openBatchCredits">批量赠扣积分</el-button>
				<el-button size="small" type="warning" plain @click="openBatchTier">批量改会员等级</el-button>
				<el-button size="small" type="danger" plain @click="batchBan('suspended')">批量封禁</el-button>
				<el-button size="small" type="success" plain @click="batchBan('active')">批量解封</el-button>
			</div>

			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column label="账号 / 昵称" min-width="220">
					<template #default="{ row }">
						<div class="flex items-center gap-2">
							<el-avatar :size="30" :src="row.avatarUrl ? (row.avatarUrl.startsWith('/ai/') || row.avatarUrl.startsWith('http') ? row.avatarUrl : `/ai${row.avatarUrl}`) : undefined">
								{{ (row.displayName || row.email || 'U').slice(0, 1).toUpperCase() }}
							</el-avatar>
							<div class="min-w-0">
								<strong>{{ row.email }}</strong>
								<div class="text-xs text-gray-400">{{ row.displayName || '未设昵称' }} · {{ row.projectCount }} 个项目</div>
							</div>
						</div>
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
				<el-table-column label="外部 SSH" width="90" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="Boolean(row.sshEnabled)"
							size="small"
							@change="(val: any) => toggleSsh(row, Boolean(val))"
						/>
					</template>
				</el-table-column>
				<el-table-column label="本机 SSH" width="90" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="Boolean(row.sshAllowSelfHost)"
							size="small"
							style="--el-switch-on-color: #e6a23c"
							@change="(val: any) => toggleSelfHostSsh(row, Boolean(val))"
						/>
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
		<el-dialog v-model="batchCreditsVisible" :title="`批量赠扣积分（已选 ${selectedIds.length} 人）`" width="460px">
			<el-form :model="batchCreditsForm" label-width="100px">
				<el-form-item label="变动积分" required>
					<el-input-number v-model="batchCreditsForm.delta" :min="-1000000" :max="1000000" :step="100" />
					<div class="text-xs text-gray-400 ml-2">正数赠送，负数扣减</div>
				</el-form-item>
				<el-form-item label="调账原因" required>
					<el-input v-model="batchCreditsForm.remark" placeholder="如：内测用户统一发放补偿积分" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="batchCreditsVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="submitBatchCredits">确认批量发放</el-button>
			</template>
		</el-dialog>

		<el-dialog v-model="batchTierVisible" :title="`批量调整会员（已选 ${selectedIds.length} 人）`" width="460px">
			<el-form :model="batchTierForm" label-width="100px">
				<el-form-item label="会员等级" required>
					<el-select v-model="batchTierForm.membershipTier" style="width: 100%">
						<el-option label="FREE（免费版）" value="free" />
						<el-option label="VIP（个人版）" value="vip" />
						<el-option label="PRO（专业版）" value="pro" />
					</el-select>
				</el-form-item>
				<el-form-item label="到期时间">
					<el-input v-model="batchTierForm.membershipExpiresAt" placeholder="ISO 时间如 2027-01-01T00:00:00Z，留空不修改" />
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="batchTierVisible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="submitBatchTier">确认批量修改</el-button>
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

const query = reactive({ page: 1, size: 20, tiers: [] as string[], statuses: [] as string[], keyWord: '' });
const editForm = reactive({ accountId: '', email: '', membershipTier: 'free', membershipExpiresAt: '' });
const selectedIds = ref<string[]>([]);
const batchCreditsVisible = ref(false);
const batchTierVisible = ref(false);
const batchCreditsForm = reactive({ delta: 500, remark: '' });
const batchTierForm = reactive({ membershipTier: 'vip', membershipExpiresAt: '' });

function onSelectionChange(rows: any[]) {
	selectedIds.value = rows.map(r => r.id);
}

function openBatchCredits() {
	batchCreditsForm.delta = 500;
	batchCreditsForm.remark = '';
	batchCreditsVisible.value = true;
}

async function submitBatchCredits() {
	if (!batchCreditsForm.remark.trim()) return ElMessage.warning('请填写调账原因');
	saving.value = true;
	try {
		const res = await lcApi.post('/accounts/batchAdjustCredits', {
			accountIds: selectedIds.value,
			delta: batchCreditsForm.delta,
			remark: batchCreditsForm.remark.trim()
		});
		ElMessage.success(`已为 ${res.affected ?? selectedIds.value.length} 个账号调整积分`);
		batchCreditsVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量调账失败');
	} finally {
		saving.value = false;
	}
}

function openBatchTier() {
	batchTierForm.membershipTier = 'vip';
	batchTierForm.membershipExpiresAt = '';
	batchTierVisible.value = true;
}

async function submitBatchTier() {
	saving.value = true;
	try {
		const payload: any = { accountIds: selectedIds.value, membershipTier: batchTierForm.membershipTier };
		if (batchTierForm.membershipExpiresAt.trim()) payload.membershipExpiresAt = batchTierForm.membershipExpiresAt.trim();
		const res = await lcApi.post('/accounts/batchUpdateCommercial', payload);
		ElMessage.success(`已更新 ${res.affected ?? selectedIds.value.length} 个账号的会员等级`);
		batchTierVisible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量更新失败');
	} finally {
		saving.value = false;
	}
}

async function batchBan(status: 'active' | 'suspended') {
	const text = status === 'suspended' ? '批量封禁' : '批量解封';
	await ElMessageBox.confirm(`确认对已勾选的 ${selectedIds.value.length} 个账号执行「${text}」？`, '批量操作', { type: 'warning' });
	try {
		const res = await lcApi.post('/accounts/batchUpdateCommercial', { accountIds: selectedIds.value, status });
		ElMessage.success(`已${text} ${res.affected ?? selectedIds.value.length} 个账号`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || `${text}失败`);
	}
}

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

async function toggleSsh(row: any, nextVal: boolean) {
	try {
		await lcApi.post('/accounts/updateCommercial', {
			accountId: row.id,
			sshEnabled: nextVal
		});
		row.sshEnabled = nextVal;
		if (!nextVal) row.sshAllowSelfHost = false;
		ElMessage.success(nextVal ? `已为 ${row.email} 开通外部 SSH 运维权限` : `已关闭 ${row.email} 的 SSH 权限（含本机）`);
	} catch (err: any) {
		ElMessage.error(err?.message || '更新 SSH 权限失败');
		await load();
	}
}

async function toggleSelfHostSsh(row: any, nextVal: boolean) {
	if (nextVal) {
		try {
			await ElMessageBox.confirm(
				`确认给 ${row.email} 开启「本机 SSH」权限？开启后该账号可配置并连接当前平台服务器本机（8.140.223.30），仅建议对管理员及核心负责人开启。`,
				'高权限授权确认',
				{ type: 'warning', confirmButtonText: '确认开启', cancelButtonText: '取消' }
			);
		} catch {
			return;
		}
	}
	try {
		await lcApi.post('/accounts/updateCommercial', {
			accountId: row.id,
			sshAllowSelfHost: nextVal
		});
		row.sshAllowSelfHost = nextVal;
		if (nextVal) row.sshEnabled = true;
		ElMessage.success(
			nextVal
				? `已为 ${row.email} 开启「本机 SSH」权限（同时保持外部 SSH 开启）`
				: `已关闭 ${row.email} 的「本机 SSH」权限`
		);
	} catch (err: any) {
		ElMessage.error(err?.message || '更新本机 SSH 权限失败');
		await load();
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
