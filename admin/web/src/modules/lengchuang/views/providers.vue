<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex items-center justify-between">
					<strong>模型供应商与加密密钥管理</strong>
					<div class="flex gap-2">
						<el-button @click="refreshAllBalances" :loading="refreshingAll">刷新全部额度</el-button>
						<el-button @click="load" :loading="loading">刷新</el-button>
						<el-button type="primary" @click="openForm()">新增供应商</el-button>
					</div>
				</div>
			</template>

			<div v-if="selectedIds.length" class="flex flex-wrap items-center gap-2 mb-3 p-2 rounded bg-blue-500/10 border border-blue-500/20">
				<span class="text-xs font-medium">已勾选 {{ selectedIds.length }} 个供应商：</span>
				<el-button size="small" type="success" plain @click="batchToggle(true)">批量启用</el-button>
				<el-button size="small" type="warning" plain @click="batchToggle(false)">批量停用</el-button>
			</div>

			<el-table :data="list" border stripe size="small" v-loading="loading" @selection-change="onSelectionChange">
				<el-table-column type="selection" width="44" align="center" />
				<el-table-column prop="id" label="ID" width="120" />
				<el-table-column prop="name" label="展示名称" width="150" />
				<el-table-column prop="protocol" label="协议" width="155">
					<template #default="{ row }">
						<el-tag size="small">{{ row.protocol }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column prop="baseUrl" label="API 根地址" min-width="240" show-overflow-tooltip />
				<el-table-column label="托管密钥" width="210">
					<template #default="{ row }">
						<div v-if="row.maskedKey">
							<code>{{ row.maskedKey }}</code>
							<div class="text-xs text-gray-400">
								{{ row.keySource === 'db' ? '数据库 AES-256-GCM 密文' : '环境变量兜底' }}
							</div>
						</div>
						<el-tag v-else type="danger" size="small">未配置密钥</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="可用额度" width="175">
					<template #default="{ row }">
						<div class="flex items-center justify-between gap-2">
							<div class="min-w-0">
								<template v-if="balanceMap[row.id]">
									<el-tag :type="balanceMap[row.id].ok ? 'success' : 'info'" size="small" :title="balanceMap[row.id].detail || ''">
										{{ balanceMap[row.id].balanceText }}
									</el-tag>
									<div v-if="balanceMap[row.id].detail" class="text-xs text-gray-400 truncate">
										{{ balanceMap[row.id].detail }}
									</div>
								</template>
								<span v-else class="text-xs text-gray-400">未查询</span>
							</div>
							<el-button size="small" link type="primary" :loading="balanceLoadingId === row.id" @click="refreshBalance(row)">
								刷新
							</el-button>
						</div>
					</template>
				</el-table-column>
				<el-table-column label="状态" width="90" align="center">
					<template #default="{ row }">
						<el-tag :type="row.enabled ? 'success' : 'danger'" size="small">
							{{ row.enabled ? '已启用' : '已停用' }}
						</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="操作" width="230" fixed="right">
					<template #default="{ row }">
						<el-button size="small" type="success" plain :loading="testingId === row.id" @click="testConn(row)">
							测连通
						</el-button>
						<el-button size="small" @click="openForm(row)">编辑</el-button>
						<el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-dialog v-model="visible" :title="isCreate ? '新增模型供应商' : `编辑供应商：${form.name}`" width="560px">
			<el-form :model="form" label-width="110px">
				<el-form-item label="供应商 ID" required>
					<el-input v-model="form.id" :disabled="!isCreate" placeholder="例如 deepseek / moonshotai / zhipu" />
				</el-form-item>
				<el-form-item label="展示名称" required>
					<el-input v-model="form.name" placeholder="例如 DeepSeek / Kimi" />
				</el-form-item>
				<el-form-item label="协议类型">
					<el-select v-model="form.protocol" style="width: 100%">
						<el-option label="OpenAI Chat Completions" value="openai_chat" />
						<el-option label="Anthropic Messages" value="anthropic_messages" />
					</el-select>
				</el-form-item>
				<el-form-item label="API 完整地址" required>
					<el-input v-model="form.baseUrl" placeholder="https://api.deepseek.com/v1/chat/completions" />
				</el-form-item>
				<el-form-item label="API Key">
					<el-input
						v-model="form.apiKey"
						type="password"
						show-password
						placeholder="留空则保持原密钥不变，填写后 AES-256-GCM 加密入库"
					/>
				</el-form-item>
				<el-form-item label="排序权重">
					<el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
				</el-form-item>
				<el-form-item label="开关配置">
					<el-checkbox v-model="form.enabled">启用</el-checkbox>
					<el-checkbox v-model="form.isDomestic">国产合规模型</el-checkbox>
					<el-checkbox v-if="!isCreate && editingHasDbKey" v-model="form.clearApiKey">
						清除库中密钥（改用环境变量）
					</el-checkbox>
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="visible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="save">保存并刷新缓存</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const list = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const testingId = ref('');
const balanceLoadingId = ref('');
const refreshingAll = ref(false);
const balanceMap = reactive<Record<string, { ok: boolean; balanceText: string; detail?: string }>>({});
const visible = ref(false);
const isCreate = ref(true);
const editingHasDbKey = ref(false);
const selectedIds = ref<string[]>([]);

function onSelectionChange(rows: any[]) {
	selectedIds.value = rows.map(r => r.id);
}

async function batchToggle(enabled: boolean) {
	if (!selectedIds.value.length) return;
	try {
		const res = await lcApi.post('/providers/batchToggle', { ids: selectedIds.value, enabled });
		ElMessage.success(`已${enabled ? '启用' : '停用'} ${res.affected ?? selectedIds.value.length} 个供应商`);
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '批量操作失败');
	}
}

const form = reactive({
	id: '',
	name: '',
	protocol: 'openai_chat',
	baseUrl: 'https://',
	apiKey: '',
	clearApiKey: false,
	isDomestic: true,
	enabled: true,
	sortOrder: 100
});

async function load() {
	loading.value = true;
	try {
		list.value = await lcApi.post('/providers/list');
	} catch (err: any) {
		ElMessage.error(err?.message || '加载失败');
	} finally {
		loading.value = false;
	}
}

function openForm(row?: any) {
	isCreate.value = !row;
	editingHasDbKey.value = Boolean(row?.hasDbKey);
	Object.assign(form, {
		id: row?.id || '',
		name: row?.name || '',
		protocol: row?.protocol || 'openai_chat',
		baseUrl: row?.baseUrl || 'https://',
		apiKey: '',
		clearApiKey: false,
		isDomestic: row ? row.isDomestic : true,
		enabled: row ? row.enabled : true,
		sortOrder: row?.sortOrder ?? 100
	});
	visible.value = true;
}

async function save() {
	saving.value = true;
	try {
		const res = await lcApi.post('/providers/save', { ...form, isCreate: isCreate.value });
		ElMessage.success(`保存成功（${res.note || '已生效'}）`);
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function testConn(row: any) {
	testingId.value = row.id;
	try {
		const res = await lcApi.post('/providers/test', { id: row.id });
		if (res.ok) {
			ElMessage.success(
				`${row.name} 连通正常（${res.latencyMs}ms，可用模型 ${res.modelCount} 个${res.sampleModels?.length ? `：${res.sampleModels.slice(0, 3).join(', ')}` : ''}）`
			);
		} else {
			ElMessage.error(res.error || '连通性测试失败');
		}
	} catch (err: any) {
		ElMessage.error(err?.message || '探测异常');
	} finally {
		testingId.value = '';
	}
}

async function refreshBalance(row: any, silent = false) {
	balanceLoadingId.value = row.id;
	try {
		const res = await lcApi.post('/providers/balance', { id: row.id });
		balanceMap[row.id] = {
			ok: Boolean(res.ok),
			balanceText: res.balanceText || '未知',
			detail: res.detail || res.error || ''
		};
		if (!silent) {
			if (res.ok) ElMessage.success(`${row.name} 可用额度：${res.balanceText}`);
			else ElMessage.info(`${row.name}：${res.detail || res.balanceText || '暂不支持查询'}`);
		}
	} catch (err: any) {
		if (!silent) ElMessage.error(err?.message || '查询额度失败');
	} finally {
		balanceLoadingId.value = '';
	}
}

async function refreshAllBalances() {
	if (!list.value.length) return;
	refreshingAll.value = true;
	try {
		await Promise.all(list.value.map(row => refreshBalance(row, true)));
		ElMessage.success('已刷新全部供应商额度');
	} finally {
		refreshingAll.value = false;
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除供应商 ${row.name}（${row.id}）？`, '提示', { type: 'warning' });
	try {
		await lcApi.post('/providers/delete', { id: row.id });
		ElMessage.success('已删除');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '删除失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page { padding: 14px; }
</style>
