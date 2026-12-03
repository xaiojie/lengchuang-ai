<template>
	<div class="lc-page">
		<el-card shadow="never">
			<template #header>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div>
						<strong>案例库管理（官网首页 & 工作台展示联动）</strong>
						<div class="text-xs text-gray-400 mt-1">
							可单独控制每个案例是否在「官网首页」或「工作台案例库」展示，保存后即时热刷新主站缓存。
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<el-input
							v-model="query.keyWord"
							placeholder="搜索标题 / ID / 简介"
							clearable
							size="small"
							style="width: 200px"
							@keyup.enter="load"
						/>
						<el-select v-model="query.category" placeholder="全部分类" clearable size="small" style="width: 130px" @change="load">
							<el-option v-for="c in CATEGORY_OPTIONS" :key="c" :label="c" :value="c" />
						</el-select>
						<el-button size="small" @click="load" :loading="loading">刷新</el-button>
						<el-button size="small" type="primary" @click="openForm()">新增案例</el-button>
					</div>
				</div>
			</template>

			<el-table :data="list" border stripe size="small" v-loading="loading">
				<el-table-column label="封面" width="110" align="center">
					<template #default="{ row }">
						<img
							:src="resolvePreviewImg(row.imageUrl)"
							alt=""
							style="width: 84px; height: 52px; object-fit: cover; border-radius: 6px; border: 1px solid rgba(128,128,128,0.2)"
						/>
					</template>
				</el-table-column>
				<el-table-column label="案例标题与标识" min-width="230">
					<template #default="{ row }">
						<div class="font-medium">{{ row.title }}</div>
						<div class="text-xs text-gray-400 mt-0.5">
							<code>{{ row.id }}</code>
							<span v-if="row.stack"> · {{ row.stack }}</span>
						</div>
					</template>
				</el-table-column>
				<el-table-column prop="category" label="分类" width="105" align="center">
					<template #default="{ row }">
						<el-tag size="small">{{ row.category }}</el-tag>
					</template>
				</el-table-column>
				<el-table-column label="公网预览地址" min-width="190" show-overflow-tooltip>
					<template #default="{ row }">
						<a
							v-if="row.previewUrl"
							:href="resolvePreviewLink(row.previewUrl)"
							target="_blank"
							rel="noopener noreferrer"
							class="text-blue-500 hover:underline text-xs"
						>
							{{ row.previewUrl }}
						</a>
						<span v-else class="text-xs text-gray-400">未配置</span>
					</template>
				</el-table-column>
				<el-table-column label="首页展示" width="95" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="row.showOnHome"
							size="small"
							:loading="togglingId === `${row.id}:home`"
							@change="(val: any) => quickToggle(row, 'showOnHome', Boolean(val))"
						/>
					</template>
				</el-table-column>
				<el-table-column label="工作台展示" width="100" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="row.showOnWorkspace"
							size="small"
							:loading="togglingId === `${row.id}:ws`"
							@change="(val: any) => quickToggle(row, 'showOnWorkspace', Boolean(val))"
						/>
					</template>
				</el-table-column>
				<el-table-column label="总开关" width="85" align="center">
					<template #default="{ row }">
						<el-switch
							:model-value="row.enabled"
							size="small"
							:loading="togglingId === `${row.id}:en`"
							@change="(val: any) => quickToggle(row, 'enabled', Boolean(val))"
						/>
					</template>
				</el-table-column>
				<el-table-column prop="sortOrder" label="排序" width="70" align="center" />
				<el-table-column label="操作" width="150" fixed="right">
					<template #default="{ row }">
						<el-button size="small" @click="openForm(row)">编辑</el-button>
						<el-button size="small" type="danger" plain @click="remove(row)">删除</el-button>
					</template>
				</el-table-column>
			</el-table>
		</el-card>

		<el-dialog v-model="visible" :title="isCreate ? '新增公开案例' : `编辑案例：${form.title}`" width="680px">
			<el-form :model="form" label-width="110px">
				<el-form-item label="案例 ID" required>
					<el-input v-model="form.id" :disabled="!isCreate" placeholder="如 maixu-bakery（小写字母/数字/横线）" />
				</el-form-item>
				<el-form-item label="案例标题" required>
					<el-input v-model="form.title" placeholder="例如：麦序 MAIXU · 社区烘焙店收银台" />
				</el-form-item>
				<el-form-item label="所属分类" required>
					<el-select v-model="form.category" allow-create filterable style="width: 100%">
						<el-option v-for="c in CATEGORY_OPTIONS" :key="c" :label="c" :value="c" />
					</el-select>
				</el-form-item>
				<el-form-item label="封面图 URL" required>
					<el-input v-model="form.imageUrl" placeholder="/cases/maixu-bakery.jpg 或 https://..." />
				</el-form-item>
				<el-form-item label="在线预览地址">
					<el-input v-model="form.previewUrl" placeholder="/p/<项目UUID> 或完整 https://... 地址" />
				</el-form-item>
				<el-form-item label="技术栈标签">
					<el-input v-model="form.stack" placeholder="React + TypeScript + Express + SQLite" />
				</el-form-item>
				<el-form-item label="卡片底色">
					<el-input v-model="form.coverBg" placeholder="#f8f4ec（可选）" style="width: 200px" />
				</el-form-item>
				<el-form-item label="使用模型 JSON">
					<el-input
						v-model="form.modelsText"
						type="textarea"
						:rows="2"
						placeholder='[{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]'
					/>
				</el-form-item>
				<el-form-item label="一句话简介" required>
					<el-input v-model="form.summary" type="textarea" :rows="2" />
				</el-form-item>
				<el-form-item label="完整提示词" required>
					<el-input v-model="form.prompt" type="textarea" :rows="5" />
				</el-form-item>
				<el-form-item label="展示位置">
					<div class="flex flex-wrap items-center gap-5">
						<el-checkbox v-model="form.showOnHome">官网首页展示</el-checkbox>
						<el-checkbox v-model="form.showOnWorkspace">工作台案例库展示</el-checkbox>
						<el-checkbox v-model="form.isLive">标记“在线可体验”</el-checkbox>
						<el-checkbox v-model="form.enabled">启用</el-checkbox>
					</div>
				</el-form-item>
				<el-form-item label="排序权重">
					<el-input-number v-model="form.sortOrder" :min="0" :max="9999" />
					<span class="text-xs text-gray-400 ml-2">数字越小越靠前</span>
				</el-form-item>
			</el-form>
			<template #footer>
				<el-button @click="visible = false">取消</el-button>
				<el-button type="primary" :loading="saving" @click="save">保存并热刷新</el-button>
			</template>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const CATEGORY_OPTIONS = ['品牌官网', '商业系统', '效率工作台', '交互创意', '会员点单', '数据看板'];

const list = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const visible = ref(false);
const isCreate = ref(true);
const togglingId = ref('');

const query = reactive({ keyWord: '', category: '' });

const form = reactive({
	id: '',
	title: '',
	category: '商业系统',
	summary: '',
	prompt: '',
	imageUrl: '',
	coverBg: '',
	previewUrl: '',
	stack: 'React + TypeScript + Express + SQLite',
	modelsText: '[{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]',
	showOnHome: true,
	showOnWorkspace: true,
	isLive: true,
	enabled: true,
	sortOrder: 100
});

const siteBase = (import.meta.env.BASE_URL || '/ops/').replace(/\/ops\/?$/, '').replace(/\/+$/, '');

function resolvePreviewImg(url: string) {
	if (!url) return '';
	if (/^https?:\/\//i.test(url)) return url;
	return `${window.location.origin}${siteBase}${url.startsWith('/') ? '' : '/'}${url}`;
}

function resolvePreviewLink(url: string) {
	if (/^https?:\/\//i.test(url)) return url;
	return `${window.location.origin}${siteBase}${url.startsWith('/') ? '' : '/'}${url}`;
}

async function load() {
	loading.value = true;
	try {
		list.value = (await lcApi.post('/cases/list', query)) || [];
	} catch (err: any) {
		ElMessage.error(err?.message || '加载案例库失败');
	} finally {
		loading.value = false;
	}
}

function openForm(row?: any) {
	isCreate.value = !row;
	if (row) {
		Object.assign(form, {
			id: row.id,
			title: row.title,
			category: row.category,
			summary: row.summary,
			prompt: row.prompt,
			imageUrl: row.imageUrl,
			coverBg: row.coverBg || '',
			previewUrl: row.previewUrl || '',
			stack: row.stack || '',
			modelsText: JSON.stringify(row.models || []),
			showOnHome: Boolean(row.showOnHome),
			showOnWorkspace: Boolean(row.showOnWorkspace),
			isLive: Boolean(row.isLive),
			enabled: Boolean(row.enabled),
			sortOrder: Number(row.sortOrder) || 100
		});
	} else {
		Object.assign(form, {
			id: '',
			title: '',
			category: '商业系统',
			summary: '',
			prompt: '',
			imageUrl: '/cases/',
			coverBg: '#f8f9fc',
			previewUrl: '/p/',
			stack: 'React + TypeScript + Express + SQLite',
			modelsText: '[{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]',
			showOnHome: true,
			showOnWorkspace: true,
			isLive: true,
			enabled: true,
			sortOrder: 100
		});
	}
	visible.value = true;
}

async function save() {
	saving.value = true;
	try {
		let models: any[] = [];
		if (form.modelsText.trim()) {
			try {
				models = JSON.parse(form.modelsText);
			} catch {
				ElMessage.warning('使用模型 JSON 格式有误，请检查');
				saving.value = false;
				return;
			}
		}
		await lcApi.post('/cases/save', { ...form, models, isCreate: isCreate.value });
		ElMessage.success('案例已保存并同步刷新主站');
		visible.value = false;
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '保存失败');
	} finally {
		saving.value = false;
	}
}

async function quickToggle(row: any, field: 'showOnHome' | 'showOnWorkspace' | 'enabled', value: boolean) {
	const key = `${row.id}:${field === 'showOnHome' ? 'home' : field === 'showOnWorkspace' ? 'ws' : 'en'}`;
	togglingId.value = key;
	try {
		await lcApi.post('/cases/toggle', { id: row.id, [field]: value });
		row[field] = value;
		ElMessage.success('展示状态已更新');
	} catch (err: any) {
		ElMessage.error(err?.message || '更新失败');
	} finally {
		togglingId.value = '';
	}
}

async function remove(row: any) {
	await ElMessageBox.confirm(`确认删除案例「${row.title}」？`, '删除确认', { type: 'warning' });
	try {
		await lcApi.post('/cases/delete', { id: row.id });
		ElMessage.success('已删除');
		await load();
	} catch (err: any) {
		ElMessage.error(err?.message || '删除失败');
	}
}

onMounted(load);
</script>

<style scoped>
.lc-page {
	padding: 12px;
}
</style>
