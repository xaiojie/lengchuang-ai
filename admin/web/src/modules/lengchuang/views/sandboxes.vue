<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>Docker 全栈沙箱容器运维监控（配额上限 {{ maxContainers }}）</strong>
					<div class="flex gap-2">
						<el-button size="small" @click="load" :loading="loading">刷新状态</el-button>
						<el-button size="small" type="warning" plain :disabled="!dockerAvailable" @click="pruneExited">
							清理全部已退出容器
						</el-button>
					</div>
				</div>
			</template>

			<el-alert v-if="!dockerAvailable && !loading" type="warning" :closable="false" show-icon class="mb-3">
				当前后端容器未挂载 Docker Socket 或 Docker 服务未启动：{{ dockerError || '不可用' }}
			</el-alert>

			<div v-if="selectedNames.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedNames.length }} 个容器：</span>
				<el-button size="small" type="warning" plain @click="batchRun('stop')">批量休眠停止</el-button>
				<el-button size="small" type="danger" plain @click="batchRun('remove')">批量强制删除</el-button>
			</div>

			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column prop="name" label="容器名称" min-width="210">
					<template #default="{ row }"><code>{{ row.name }}</code></template>
				</el-table-column>
				<el-table-column label="类型" width="110" align="center">
					<template #default="{ row }">
						<el-tag size="small" :type="row.kind === 'published' ? 'success' : 'primary'">
							{{ row.kind === 'published' ? '已发布' : '开发沙箱' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="运行状态" width="150">
					<template #default="{ row }">
						<el-tag :type="row.state === 'running' ? 'success' : 'info'" size="small">{{ row.status }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="cpuPerc" label="CPU" width="90" />
				<el-table-column prop="memUsage" label="内存占用" width="180" />
				<el-table-column label="操作" width="150" fixed="right">
					<template #default="{ row }">
						<el-button v-if="row.state === 'running'" size="small" link type="warning" @click="runAction('stop', row.name)">
							休眠停止
						</el-button>
						<el-button size="small" link type="danger" @click="runAction('remove', row.name)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const loading = ref(false);
const dockerAvailable = ref(true);
const dockerError = ref('');
const maxContainers = ref(10);
const selectedNames = ref<string[]>([]);

function onSelectionChange(rows: any[]) {
	selectedNames.value = rows.map(r => r.name).filter(Boolean);
}

async function batchRun(action: 'stop' | 'remove') {
	if (!selectedNames.value.length) return;
	await ElMessageBox.confirm(
		`确认对勾选的 ${selectedNames.value.length} 个沙箱容器执行「${action === 'stop' ? '批量休眠停止' : '批量强制删除'}」？`,
		'批量运维确认',
		{ type: 'warning' }
	);
	try {
		const res = await lcApi.post('/sandboxes/batchAction', { action, names: selectedNames.value });
		ElMessage.success(`已处理 ${res.affected ?? selectedNames.value.length} 个容器`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量操作失败');
	}
}

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/sandboxes/list');
		dockerAvailable.value = Boolean(res.dockerAvailable);
		dockerError.value = res.error || '';
		maxContainers.value = res.maxContainers || 10;
		list.value = res.list || [];
	} catch (err: any) {
		ElMessage.error(err?.message || '获取容器状态失败');
	} finally {
		loading.value = false;
	}
}

async function runAction(action: 'stop' | 'remove', containerName: string) {
	await ElMessageBox.confirm(`确认对容器 ${containerName} 执行「${action === 'stop' ? '休眠停止' : '强制删除'}」？`, '提示', {
		type: 'warning'
	});
	try {
		await lcApi.post('/sandboxes/action', { action, containerName });
		ElMessage.success('操作已执行');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '操作失败');
	}
}

async function pruneExited() {
	await ElMessageBox.confirm('确认清理所有已退出的棱创沙箱容器？', '清理孤儿容器', { type: 'warning' });
	try {
		const res = await lcApi.post('/sandboxes/action', { action: 'prune_exited' });
		ElMessage.success(`已清理 ${res.removed || 0} 个已退出容器`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '清理失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
