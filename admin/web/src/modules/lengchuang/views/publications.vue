<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>公开作品管理</strong>
					<div class="flex gap-2">
						<el-input v-model="query.keyWord" placeholder="作品名称 / 项目 ID / 邮箱" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>
			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="projectTitle" label="作品名称" min-width="200" show-overflow-tooltip />
				<el-table-column prop="ownerEmail" label="作者账号" min-width="175" show-overflow-tooltip />
				<el-table-column label="运行模式" width="125" align="center">
					<template #default="{ row }">
						<el-tag size="small" :type="row.runtime === 'sandbox-node' ? 'success' : 'info'">{{ row.runtime }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="publishedAt" label="发布时间" width="175" />
				<el-table-column label="操作" width="160" fixed="right">
					<template #default="{ row }">
						<el-link :href="`/p/${row.projectId}`" target="_blank" type="primary" class="mr-3">打开作品</el-link>
						<el-button size="small" link type="danger" @click="unpublish(row)">下架</el-button>
					</template>
				</el-table-column>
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

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 20, keyWord: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/business/publications', query);
		list.value = res.list || [];
		total.value = res.pagination?.total || 0;
	} catch (err: any) {
		ElMessage.error(err?.message || '加载失败');
	} finally {
		loading.value = false;
	}
}
const search = () => { query.page = 1; void load(); };

async function unpublish(row: any) {
	await ElMessageBox.confirm(`确认下架公开作品「${row.projectTitle}」？`, '提示', { type: 'warning' });
	try {
		await lcApi.post('/business/unpublish', { projectId: row.projectId });
		ElMessage.success('已下架');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '下架失败');
	}
}
onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
