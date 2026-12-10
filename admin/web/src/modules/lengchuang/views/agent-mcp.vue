<template>
	<div class="lc-page">
		<el-row :gutter="12" class="mb-3">
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">有效 MCP 令牌</div>
					<div class="text-2xl font-bold mt-1 text-emerald-600">{{ summary.activeTokens }} 个</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">累计发放令牌</div>
					<div class="text-2xl font-bold mt-1">{{ summary.totalTokens }} 个</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">跨 Agent 共享记忆总数</div>
					<div class="text-2xl font-bold mt-1 text-indigo-600">{{ summary.totalEntries }} 条</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">活跃协同工作区用户</div>
					<div class="text-2xl font-bold mt-1">{{ summary.activeOwners }} 人</div>
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never">
			<el-tabs v-model="activeTab" @tab-change="onTabChange">
				<el-tab-pane label="MCP 协同令牌管理" name="tokens">
					<div class="flex flex-wrap items-center gap-2 mb-3">
						<el-input v-model="tokenQuery.keyWord" placeholder="标签 / 令牌前缀 / 用户邮箱" clearable size="small" style="width: 240px" @keyup.enter="searchTokens" />
						<el-select v-model="tokenQuery.status" placeholder="状态" clearable size="small" style="width: 120px" @change="searchTokens">
							<el-option label="使用中" value="active" />
							<el-option label="已吊销" value="revoked" />
						</el-select>
						<el-button size="small" type="primary" @click="searchTokens">查询</el-button>
					</div>

					<el-table :data="tokens" border stripe size="small" v-loading="loadingTokens">
						<el-table-column prop="label" label="令牌名称" min-width="170" />
						<el-table-column label="令牌前缀" width="155">
							<template #default="{ row }"><code>{{ row.tokenPrefix }}…</code></template>
						</el-table-column>
						<el-table-column label="归属账号" min-width="190">
							<template #default="{ row }">
								<div>{{ row.accountEmail || '访客' }}</div>
								<div class="text-xs text-gray-400">{{ row.accountName || row.ownerId }}</div>
							</template>
						</el-table-column>
						<el-table-column label="最近活跃" width="160">
							<template #default="{ row }">{{ row.lastUsedAt ? String(row.lastUsedAt).slice(0, 19).replace('T', ' ') : '尚未使用' }}</template>
						</el-table-column>
						<el-table-column label="状态" width="95" align="center">
							<template #default="{ row }">
								<el-tag :type="row.revoked ? 'danger' : 'success'" size="small">{{ row.revoked ? '已吊销' : '正常' }}</el-tag>
							</template>
						</el-table-column>
						<el-table-column label="操作" width="100" fixed="right">
							<template #default="{ row }">
								<el-button v-if="!row.revoked" size="small" link type="danger" @click="revoke(row)">吊销</el-button>
								<span v-else class="text-xs text-gray-400">已失效</span>
							</template>
						</el-table-column>
					</el-table>

					<div class="flex justify-end mt-3">
						<el-pagination
							v-model:current-page="tokenQuery.page"
							v-model:page-size="tokenQuery.size"
							:total="tokenTotal"
							layout="total, prev, pager, next"
							@current-change="loadTokens"
						/>
					</div>
				</el-tab-pane>

				<el-tab-pane label="跨 Agent 共享记忆审计" name="entries">
					<div class="flex flex-wrap items-center gap-2 mb-3">
						<el-input v-model="entryQuery.keyWord" placeholder="标题 / 项目名 / 内容 / 邮箱" clearable size="small" style="width: 240px" @keyup.enter="searchEntries" />
						<el-select v-model="entryQuery.agentSource" placeholder="来源工具" clearable size="small" style="width: 130px" @change="searchEntries">
							<el-option label="棱创 AI" value="lengchuang" />
							<el-option label="Codex" value="codex" />
							<el-option label="WorkBuddy" value="workbuddy" />
							<el-option label="Cursor" value="cursor" />
							<el-option label="Claude" value="claude" />
						</el-select>
						<el-select v-model="entryQuery.kind" placeholder="记忆类型" clearable size="small" style="width: 130px" @change="searchEntries">
							<el-option label="工作进展" value="work_log" />
							<el-option label="架构决策" value="decision" />
							<el-option label="交接待办" value="todo" />
							<el-option label="导入对话" value="imported_chat" />
							<el-option label="文件同步" value="file_sync" />
						</el-select>
						<el-button size="small" type="primary" @click="searchEntries">查询</el-button>
					</div>

					<el-table :data="entries" border stripe size="small" v-loading="loadingEntries">
						<el-table-column label="来源 / 类型" width="145">
							<template #default="{ row }">
								<el-tag size="small" type="primary">{{ row.agentSource }}</el-tag>
								<el-tag size="small" type="info" class="ml-1">{{ row.kind }}</el-tag>
							</template>
						</el-table-column>
						<el-table-column label="项目 & 标题" min-width="240">
							<template #default="{ row }">
								<div class="font-semibold">{{ row.title }}</div>
								<div class="text-xs text-gray-400 mt-0.5">{{ row.projectName || '全局记忆' }} · {{ row.accountEmail || row.ownerId }}</div>
							</template>
						</el-table-column>
						<el-table-column label="摘要内容" min-width="260">
							<template #default="{ row }">
								<div class="text-xs line-clamp-2">{{ row.content }}</div>
							</template>
						</el-table-column>
						<el-table-column label="写入时间" width="150">
							<template #default="{ row }">{{ String(row.createdAt || '').slice(0, 19).replace('T', ' ') }}</template>
						</el-table-column>
						<el-table-column label="操作" width="120" fixed="right">
							<template #default="{ row }">
								<el-button size="small" link type="primary" @click="inspectEntry = row">详情</el-button>
								<el-button size="small" link type="danger" @click="removeEntry(row)">删除</el-button>
							</template>
						</el-table-column>
					</el-table>

					<div class="flex justify-end mt-3">
						<el-pagination
							v-model:current-page="entryQuery.page"
							v-model:page-size="entryQuery.size"
							:total="entryTotal"
							layout="total, prev, pager, next"
							@current-change="loadEntries"
						/>
					</div>
				</el-tab-pane>
			</el-tabs>
		</el-card>

		<el-dialog v-model="entryDialog" title="共享记忆详情" width="680px" destroy-on-close>
			<div v-if="inspectEntry" class="space-y-2 text-xs">
				<div><strong>标题：</strong>{{ inspectEntry.title }}</div>
				<div><strong>项目：</strong>{{ inspectEntry.projectName || '全局' }} · <strong>来源：</strong>{{ inspectEntry.agentSource }}</div>
				<pre class="p-3 rounded bg-gray-500/10 whitespace-pre-wrap break-words max-h-[380px] overflow-y-auto">{{ inspectEntry.content }}</pre>
			</div>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const activeTab = ref('tokens');
const tokens = ref<any[]>([]);
const tokenTotal = ref(0);
const loadingTokens = ref(false);
const summary = reactive({ totalTokens: 0, activeTokens: 0, totalEntries: 0, activeOwners: 0 });
const tokenQuery = reactive({ page: 1, size: 20, status: '' as '' | 'active' | 'revoked', keyWord: '' });

const entries = ref<any[]>([]);
const entryTotal = ref(0);
const loadingEntries = ref(false);
const entryQuery = reactive({ page: 1, size: 20, agentSource: '', kind: '', keyWord: '' });
const inspectEntry = ref<any | null>(null);
const entryDialog = computed({
	get: () => Boolean(inspectEntry.value),
	set: v => {
		if (!v) inspectEntry.value = null;
	}
});

async function loadTokens() {
	loadingTokens.value = true;
	try {
		const res = await lcApi.post('/agent-mcp/tokensPage', tokenQuery);
		tokens.value = res.list || [];
		tokenTotal.value = res.pagination?.total || 0;
		Object.assign(summary, res.summary || {});
	} finally {
		loadingTokens.value = false;
	}
}

async function loadEntries() {
	loadingEntries.value = true;
	try {
		const res = await lcApi.post('/agent-mcp/entriesPage', entryQuery);
		entries.value = res.list || [];
		entryTotal.value = res.pagination?.total || 0;
	} finally {
		loadingEntries.value = false;
	}
}

function searchTokens() {
	tokenQuery.page = 1;
	loadTokens();
}

function searchEntries() {
	entryQuery.page = 1;
	loadEntries();
}

function onTabChange(name: any) {
	if (name === 'entries' && entries.value.length === 0) loadEntries();
}

async function revoke(row: any) {
	await ElMessageBox.confirm(`确定立即吊销令牌「${row.label}（${row.tokenPrefix}…）」吗？吊销后对应客户端将无法连接 MCP。`, '吊销确认', { type: 'warning' });
	await lcApi.post('/agent-mcp/revokeToken', { id: row.id });
	row.revoked = true;
	ElMessage.success('令牌已吊销');
	loadTokens();
}

async function removeEntry(row: any) {
	await ElMessageBox.confirm(`确定删除共享记忆「${row.title}」吗？`, '删除确认', { type: 'warning' });
	await lcApi.post('/agent-mcp/deleteEntry', { id: row.id });
	ElMessage.success('已删除记忆条目');
	loadEntries();
}

onMounted(loadTokens);
</script>
