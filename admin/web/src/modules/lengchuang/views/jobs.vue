<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>生成任务记录</strong>
					<div class="flex flex-wrap gap-2">
						<el-input v-model="query.keyWord" placeholder="任务 ID / 项目 / 邮箱" clearable style="width: 210px" size="small" @keyup.enter="search" />
						<el-select v-model="query.statuses" multiple collapse-tags placeholder="状态（多选）" clearable style="width: 175px" size="small" @change="search">
							<el-option label="排队中 queued" value="queued" />
							<el-option label="执行中 running" value="running" />
							<el-option label="取消中 cancelling" value="cancelling" />
							<el-option label="已完成 ready" value="ready" />
							<el-option label="失败 failed" value="failed" />
							<el-option label="已取消 cancelled" value="cancelled" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>
			<div v-if="selectedIds.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedIds.length }} 个任务：</span>
				<el-button size="small" type="danger" plain @click="batchCancel">批量强制终止（排队/执行中）</el-button>
			</div>
			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column prop="projectTitle" label="所属项目" min-width="180" show-overflow-tooltip>
					<template #default="{ row }">
						<a v-if="row.projectId" :href="workspaceShortPath(row.projectId)" target="_blank" rel="noreferrer" class="text-blue-500 hover:underline">
							{{ row.projectTitle || row.projectId }}
						</a>
						<span v-else>{{ row.projectTitle }}</span>
					</template>
				</el-table-column>
				<el-table-column prop="ownerEmail" label="账号" min-width="170" show-overflow-tooltip />
				<el-table-column label="模型与强度" min-width="195">
					<template #default="{ row }">
						{{ row.provider }}/{{ row.model }}
						<el-tag v-if="row.reasoningEffort" size="small" type="info" class="ml-1">{{ row.reasoningEffort }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="状态" width="110" align="center">
					<template #default="{ row }">
						<el-tag :type="row.status === 'ready' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'" size="small">
							{{ row.status }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="createdAt" label="提交时间" width="175" />
				<el-table-column prop="updatedAt" label="更新时间" width="175" />
			</el-table>
			<div class="flex justify-end mt-3">
				<el-pagination v-model:current-page="query.page" v-model:page-size="query.size" :total="total" layout="total, prev, pager, next" @current-change="load" />
			</div>
		</el-card>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';
import { workspaceShortPath } from '../utils/short-id';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const selectedIds = ref<string[]>([]);
const query = reactive({ page: 1, size: 20, statuses: [] as string[], keyWord: '' });

function onSelectionChange(rows: any[]) {
	selectedIds.value = rows.map(r => r.id);
}

async function batchCancel() {
	if (!selectedIds.value.length) return;
	await ElMessageBox.confirm(`确认强制终止勾选的 ${selectedIds.value.length} 个任务中仍在排队/执行中的任务？`, '批量终止确认', { type: 'warning' });
	try {
		const res = await lcApi.post('/business/batchCancelJobs', { ids: selectedIds.value });
		ElMessage.success(`已终止 ${res.affected ?? 0} 个任务`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量终止失败');
	}
}

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/business/jobs', query);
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
