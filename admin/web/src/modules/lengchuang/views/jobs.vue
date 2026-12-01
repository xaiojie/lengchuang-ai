<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>生成任务记录</strong>
					<div class="flex gap-2">
						<el-input v-model="query.keyWord" placeholder="任务 ID / 项目 / 邮箱 / 状态" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>
			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="projectTitle" label="所属项目" min-width="180" show-overflow-tooltip />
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
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 20, keyWord: '' });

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
