<template>
	<div class="lc-page">
		<el-row :gutter="12" class="mb-3">
			<el-col :span="8">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">当前在架广场应用</div>
					<div class="text-2xl font-bold mt-1">{{ summary.listedCount }} 个</div>
				</el-card>
			</el-col>
			<el-col :span="8">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">累计付费解锁单量</div>
					<div class="text-2xl font-bold mt-1">{{ summary.totalPurchases }} 单</div>
				</el-card>
			</el-col>
			<el-col :span="8">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">应用广场总成交额</div>
					<div class="text-2xl font-bold mt-1 text-emerald-600">{{ yuan(summary.totalRevenueFen) }}</div>
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong>应用广场管理</strong>
					<div class="flex flex-wrap items-center gap-2">
						<el-input v-model="query.keyWord" placeholder="应用名 / 简介 / 作者邮箱" clearable size="small" style="width: 220px" @keyup.enter="search" />
						<el-select v-model="query.status" placeholder="上架状态" clearable size="small" style="width: 130px" @change="search">
							<el-option label="在架" value="listed" />
							<el-option label="作者下架" value="unlisted" />
							<el-option label="管理员下架" value="removed" />
						</el-select>
						<el-button size="small" type="primary" @click="search">查询</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="应用名称与简介" min-width="240">
					<template #default="{ row }">
						<div class="flex items-center gap-1.5">
							<strong>{{ row.title }}</strong>
							<el-tag v-if="row.appKind === 'miniprogram'" size="small" type="success">小程序</el-tag>
						</div>
						<div class="text-xs text-gray-400 line-clamp-2 mt-0.5">{{ row.summary || '无简介' }}</div>
					</template>
				</el-table-column>
				<el-table-column label="创作者" width="180">
					<template #default="{ row }">
						<div>{{ row.creatorName || '未设昵称' }}</div>
						<div class="text-xs text-gray-400">{{ row.creatorEmail }}</div>
					</template>
				</el-table-column>
				<el-table-column prop="category" label="分类" width="100" align="center" />
				<el-table-column label="定价" width="95" align="right">
					<template #default="{ row }">
						<span :class="row.priceFen > 0 ? 'font-semibold text-amber-600' : 'text-emerald-600'">
							{{ row.priceFen > 0 ? yuan(row.priceFen) : '免费' }}
						</span>
					</template>
				</el-table-column>
				<el-table-column label="销量 / 流水" width="130" align="right">
					<template #default="{ row }">
						{{ row.purchaseCount }} 单 / {{ yuan(row.totalRevenueFen) }}
					</template>
				</el-table-column>
				<el-table-column label="精选推荐" width="85" align="center">
					<template #default="{ row }">
						<el-switch :model-value="Boolean(row.featured)" size="small" @change="(v: any) => toggleFeatured(row, Boolean(v))" />
					</template>
				</el-table-column>
				<el-table-column label="状态" width="105" align="center">
					<template #default="{ row }">
						<el-tag :type="row.status === 'listed' ? 'success' : row.status === 'removed' ? 'danger' : 'info'" size="small">
							{{ row.status === 'listed' ? '已上架' : row.status === 'removed' ? '强制下架' : '已下架' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="190" fixed="right">
					<template #default="{ row }">
						<a :href="`/ai/p/${row.projectId}/`" target="_blank" rel="noreferrer" class="el-button el-button--small is-link el-button--primary" style="text-decoration:none;margin-right:8px">访问</a>
						<el-button v-if="row.status !== 'listed'" size="small" link type="success" @click="setStatus(row, 'listed')">恢复上架</el-button>
						<el-button v-if="row.status === 'listed'" size="small" link type="danger" @click="setStatus(row, 'removed')">强制下架</el-button>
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
const summary = reactive({ listedCount: 0, totalPurchases: 0, totalRevenueFen: 0 });
const query = reactive({ page: 1, size: 20, status: '', category: '', keyWord: '' });
const yuan = (fen: number) => `¥${((Number(fen) || 0) / 100).toFixed(2)}`;

async function load() {
	loading.value = true;
	try {
		const res = await lcApi.post('/plaza/page', query);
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

async function toggleFeatured(row: any, featured: boolean) {
	try {
		await lcApi.post('/plaza/update', { projectId: row.projectId, featured });
		row.featured = featured;
		ElMessage.success(featured ? '已设为精选推荐' : '已取消精选');
	} catch (err: any) {
		ElMessage.error(err?.message || '更新失败');
		await load();
	}
}

async function setStatus(row: any, status: 'listed' | 'removed') {
	if (status === 'removed') {
		await ElMessageBox.confirm(`确认强制下架「${row.title}」？下架后作者无法自行重新上架。`, '强制下架', { type: 'warning' });
	}
	try {
		await lcApi.post('/plaza/update', { projectId: row.projectId, status });
		ElMessage.success(status === 'listed' ? '已恢复上架' : '已强制下架');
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
