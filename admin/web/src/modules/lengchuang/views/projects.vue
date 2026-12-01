<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>项目管理（含新版全栈沙箱与静态作品）</strong>
					<div class="flex gap-2">
						<el-input v-model="query.keyWord" placeholder="项目名称 / ID / 邮箱" clearable style="width: 220px" size="small" @keyup.enter="search" />
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>
			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column prop="title" label="项目名称" min-width="200" show-overflow-tooltip />
				<el-table-column prop="ownerEmail" label="所属账号" min-width="175" show-overflow-tooltip />
				<el-table-column label="运行环境" width="125" align="center">
					<template #default="{ row }">
						<el-tag size="small" :type="row.runtime === 'sandbox-node' ? 'success' : 'info'">
							{{ row.runtime || 'html' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="默认模型" min-width="175">
					<template #default="{ row }">{{ row.provider }}/{{ row.model }}</template>
				</el-table-column>
				<el-table-column label="发布状态" width="100" align="center">
					<template #default="{ row }">
						<el-tag :type="row.publishedAt ? 'success' : 'info'" size="small">
							{{ row.publishedAt ? '已发布' : '草稿' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="updatedAt" label="最近更新" width="175" />
				<el-table-column label="直达" width="110" fixed="right" align="center">
					<template #default="{ row }">
						<a :href="workspaceShortPath(row.id)" target="_blank" rel="noreferrer" class="text-blue-500 hover:underline">
							打开工作台
						</a>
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
import { ElMessage } from 'element-plus';
import { lcApi } from '../service';
import { workspaceShortPath } from '../utils/short-id';

const list = ref<any[]>([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, size: 20, keyWord: '' });

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/business/projects', query);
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
