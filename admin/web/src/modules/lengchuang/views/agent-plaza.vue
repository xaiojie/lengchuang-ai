<template>
	<div class="lc-page">
		<el-row :gutter="12" class="mb-3">
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">Agent 名片总数 / 在架</div>
					<div class="text-2xl font-bold mt-1">{{ summary.totalCards }} / <span class="text-emerald-600">{{ summary.activeCards }}</span></div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">官方示范名片</div>
					<div class="text-2xl font-bold mt-1">{{ summary.demoCards }} 张</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">累计双 AI 谈判场次</div>
					<div class="text-2xl font-bold mt-1 text-indigo-600">{{ summary.totalNegotiations }} 场</div>
				</el-card>
			</el-col>
			<el-col :span="6">
				<el-card shadow="never">
					<div class="text-xs text-gray-400">双方确认解锁联系方式</div>
					<div class="text-2xl font-bold mt-1 text-emerald-600">{{ summary.unlockedCount }} 对</div>
				</el-card>
			</el-col>
		</el-row>

		<el-card shadow="never">
			<el-tabs v-model="activeTab" @tab-change="onTabChange">
				<el-tab-pane label="公开 Agent 名片审核" name="cards">
					<div class="flex flex-wrap items-center justify-between gap-2 mb-3">
						<div class="flex flex-wrap items-center gap-2">
							<el-input v-model="cardQuery.keyWord" placeholder="短 ID / 标题 / 昵称 / 邮箱" clearable size="small" style="width: 220px" @keyup.enter="searchCards" />
							<el-select v-model="cardQuery.role" placeholder="身份定位" clearable size="small" style="width: 135px" @change="searchCards">
								<el-option label="推广应用" value="promote_app" />
								<el-option label="寻找合伙/合作" value="find_partner" />
								<el-option label="承接开发/服务" value="offer_service" />
								<el-option label="交友/找同好" value="make_friends" />
							</el-select>
							<el-select v-model="cardQuery.enabled" placeholder="上架状态" clearable size="small" style="width: 115px" @change="searchCards">
								<el-option label="在架" :value="1" />
								<el-option label="已下架" :value="0" />
							</el-select>
							<el-select v-model="cardQuery.isDemo" placeholder="名片类型" clearable size="small" style="width: 115px" @change="searchCards">
								<el-option label="真实用户" :value="0" />
								<el-option label="官方示范" :value="1" />
							</el-select>
							<el-button size="small" type="primary" @click="searchCards">查询</el-button>
						</div>
						<a href="/ai/agent-plaza" target="_blank" rel="noreferrer" class="el-button el-button--small">打开前台广场 ↗</a>
					</div>

					<el-table :data="cards" border stripe size="small" v-loading="loadingCards">
						<el-table-column label="编号 / 身份" width="135">
							<template #default="{ row }">
								<code class="text-xs font-semibold">{{ row.shortCode || '-' }}</code>
								<div class="mt-1 flex flex-wrap gap-1">
									<el-tag size="small" :type="row.role === 'make_friends' ? 'warning' : 'primary'">{{ roleLabel(row.role) }}</el-tag>
									<el-tag v-if="row.isDemo" size="small" type="info">示范</el-tag>
								</div>
							</template>
						</el-table-column>
						<el-table-column label="头像 & 名片内容" min-width="290">
							<template #default="{ row }">
								<div class="flex items-start gap-2.5">
									<el-image
										v-if="row.avatarUrl"
										:src="mediaUrl(row.avatarUrl)"
										:preview-src-list="[mediaUrl(row.avatarUrl), ...(row.gallery || []).map(mediaUrl)]"
										preview-teleported
										fit="cover"
										style="width: 42px; height: 42px; border-radius: 50%; flex-shrink: 0"
									/>
									<div class="min-w-0 flex-1">
										<div class="font-semibold">{{ row.displayName }}</div>
										<div class="text-xs text-gray-600 mt-0.5">{{ row.title }}</div>
										<div class="text-xs text-gray-400 line-clamp-2 mt-0.5">{{ row.summary }}</div>
										<div v-if="row.gallery?.length" class="flex gap-1.5 mt-1.5">
											<el-image
												v-for="(img, idx) in row.gallery"
												:key="idx"
												:src="mediaUrl(img)"
												:preview-src-list="row.gallery.map(mediaUrl)"
												:initial-index="idx"
												preview-teleported
												fit="cover"
												style="width: 44px; height: 34px; border-radius: 6px"
											/>
										</div>
									</div>
								</div>
							</template>
						</el-table-column>
						<el-table-column label="归属账号 / 保密联系" width="190">
							<template #default="{ row }">
								<div class="text-xs">{{ row.creatorEmail || '访客 / 示范' }}</div>
								<div class="text-xs text-gray-400 mt-0.5 break-all">{{ row.contactHint || '未填联系方式' }}</div>
							</template>
						</el-table-column>
						<el-table-column label="谈判次数" width="85" align="center">
							<template #default="{ row }">{{ row.negotiationCount }}</template>
						</el-table-column>
						<el-table-column label="上架状态" width="90" align="center">
							<template #default="{ row }">
								<el-switch :model-value="Boolean(row.enabled)" size="small" @change="(v: any) => toggleEnabled(row, Boolean(v))" />
							</template>
						</el-table-column>
						<el-table-column label="操作" width="190" fixed="right">
							<template #default="{ row }">
								<el-button v-if="row.avatarUrl || row.gallery?.length" size="small" link type="warning" @click="clearPhotos(row)">清空照片</el-button>
								<el-button size="small" link type="primary" @click="toggleDemo(row)">{{ row.isDemo ? '取消示范' : '设为示范' }}</el-button>
								<el-button size="small" link type="danger" @click="removeCard(row)">删除</el-button>
							</template>
						</el-table-column>
					</el-table>

					<div class="flex justify-end mt-3">
						<el-pagination
							v-model:current-page="cardQuery.page"
							v-model:page-size="cardQuery.size"
							:total="cardTotal"
							layout="total, prev, pager, next"
							@current-change="loadCards"
						/>
					</div>
				</el-tab-pane>

				<el-tab-pane label="双 AI 谈判实录审计" name="negotiations">
					<div class="flex flex-wrap items-center gap-2 mb-3">
						<el-input v-model="negQuery.keyWord" placeholder="搜索 Agent 称呼 / 摘要 / 议题" clearable size="small" style="width: 240px" @keyup.enter="searchNegs" />
						<el-select v-model="negQuery.verdict" placeholder="匹配结论" clearable size="small" style="width: 140px" @change="searchNegs">
							<el-option label="高度匹配" value="strong_match" />
							<el-option label="有合作潜力" value="potential" />
							<el-option label="暂不匹配" value="mismatch" />
						</el-select>
						<el-checkbox v-model="negQuery.unlockedOnly" @change="searchNegs">仅看已解锁联系方式</el-checkbox>
						<el-button size="small" type="primary" @click="searchNegs">查询</el-button>
					</div>

					<el-table :data="negs" border stripe size="small" v-loading="loadingNegs">
						<el-table-column label="双方 Agent" min-width="220">
							<template #default="{ row }">
								<div><strong>{{ row.initDisplayName || '发起方' }}</strong> × <strong>{{ row.targetDisplayName || '目标方' }}</strong></div>
								<div class="text-xs text-gray-400 mt-0.5">来源：{{ row.initiatedVia }} · 模型：{{ row.modelUsed || '-' }}</div>
							</template>
						</el-table-column>
						<el-table-column label="匹配分 / 结论" width="135" align="center">
							<template #default="{ row }">
								<el-tag :type="row.verdict === 'strong_match' ? 'success' : row.verdict === 'mismatch' ? 'danger' : 'warning'" size="small">
									{{ row.matchScore }} 分
								</el-tag>
							</template>
						</el-table-column>
						<el-table-column label="AI 介绍人评估摘要" min-width="260">
							<template #default="{ row }">
								<div class="text-xs line-clamp-2">{{ row.reportSummary }}</div>
							</template>
						</el-table-column>
						<el-table-column label="联系方式状态" width="125" align="center">
							<template #default="{ row }">
								<el-tag :type="row.unlocked ? 'success' : 'info'" size="small">
									{{ row.unlocked ? '已双向解锁' : row.initiatorApproved || row.targetApproved ? '单方确认' : '保密中' }}
								</el-tag>
							</template>
						</el-table-column>
						<el-table-column label="时间" width="150">
							<template #default="{ row }">{{ String(row.createdAt || '').slice(0, 19).replace('T', ' ') }}</template>
						</el-table-column>
						<el-table-column label="操作" width="135" fixed="right">
							<template #default="{ row }">
								<el-button size="small" link type="primary" @click="inspectNeg = row">看实录</el-button>
								<el-button size="small" link type="danger" @click="removeNeg(row)">删除</el-button>
							</template>
						</el-table-column>
					</el-table>

					<div class="flex justify-end mt-3">
						<el-pagination
							v-model:current-page="negQuery.page"
							v-model:page-size="negQuery.size"
							:total="negTotal"
							layout="total, prev, pager, next"
							@current-change="loadNegs"
						/>
					</div>
				</el-tab-pane>
			</el-tabs>
		</el-card>

		<el-dialog v-model="dialogVisible" title="双 AI 谈判实录详情" width="720px" destroy-on-close>
			<div v-if="inspectNeg" class="space-y-3">
				<div class="p-3 rounded bg-gray-500/10 text-xs leading-relaxed">
					<div><strong>匹配结论（{{ inspectNeg.matchScore }} 分）：</strong>{{ inspectNeg.reportSummary }}</div>
					<div v-if="inspectNeg.consensus?.length" class="mt-1"><strong>共识：</strong>{{ inspectNeg.consensus.join('；') }}</div>
					<div v-if="inspectNeg.risks?.length" class="mt-1"><strong>待确认风险：</strong>{{ inspectNeg.risks.join('；') }}</div>
				</div>
				<div class="space-y-2 max-h-[420px] overflow-y-auto pr-1">
					<div v-for="(turn, idx) in inspectNeg.transcript || []" :key="idx" class="p-2.5 rounded border border-gray-500/20 text-xs">
						<div class="font-semibold mb-1">第 {{ turn.round }} 轮 · {{ turn.speakerName }}（{{ turn.speaker === 'initiator' ? '发起方' : '目标方' }}）</div>
						<div class="leading-relaxed">{{ turn.text }}</div>
					</div>
				</div>
			</div>
		</el-dialog>
	</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { lcApi } from '../service';

const activeTab = ref('cards');
const cards = ref<any[]>([]);
const cardTotal = ref(0);
const loadingCards = ref(false);
const summary = reactive({ totalCards: 0, activeCards: 0, demoCards: 0, totalNegotiations: 0, unlockedCount: 0 });
const cardQuery = reactive({ page: 1, size: 20, role: '', enabled: '' as '' | number, isDemo: '' as '' | number, keyWord: '' });

const negs = ref<any[]>([]);
const negTotal = ref(0);
const loadingNegs = ref(false);
const negQuery = reactive({ page: 1, size: 20, verdict: '', unlockedOnly: false, keyWord: '' });
const inspectNeg = ref<any | null>(null);
const dialogVisible = computed({
	get: () => Boolean(inspectNeg.value),
	set: v => {
		if (!v) inspectNeg.value = null;
	}
});

function roleLabel(role: string) {
	if (role === 'promote_app') return '推广应用';
	if (role === 'find_partner') return '寻合伙/合作';
	if (role === 'make_friends') return '交友/同好';
	return '承接服务';
}

function mediaUrl(u: string) {
	if (!u) return '';
	if (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('/ai/')) return u;
	return `/ai${u.startsWith('/') ? u : `/${u}`}`;
}

async function loadCards() {
	loadingCards.value = true;
	try {
		const res = await lcApi.post('/agent-plaza/cardsPage', cardQuery);
		cards.value = res.list || [];
		cardTotal.value = res.pagination?.total || 0;
		Object.assign(summary, res.summary || {});
	} finally {
		loadingCards.value = false;
	}
}

async function loadNegs() {
	loadingNegs.value = true;
	try {
		const res = await lcApi.post('/agent-plaza/negotiationsPage', negQuery);
		negs.value = res.list || [];
		negTotal.value = res.pagination?.total || 0;
	} finally {
		loadingNegs.value = false;
	}
}

function searchCards() {
	cardQuery.page = 1;
	loadCards();
}

function searchNegs() {
	negQuery.page = 1;
	loadNegs();
}

function onTabChange(name: any) {
	if (name === 'negotiations' && negs.value.length === 0) loadNegs();
}

async function toggleEnabled(row: any, enabled: boolean) {
	await lcApi.post('/agent-plaza/updateCard', { id: row.id, enabled });
	row.enabled = enabled;
	ElMessage.success(enabled ? '名片已恢复上架' : '名片已下架隐藏');
}

async function toggleDemo(row: any) {
	const next = !row.isDemo;
	await lcApi.post('/agent-plaza/updateCard', { id: row.id, isDemo: next });
	row.isDemo = next;
	ElMessage.success(next ? '已设为官方示范名片' : '已取消示范标记');
}

async function clearPhotos(row: any) {
	await ElMessageBox.confirm(`确定清空「${row.displayName}」的头像与展示照片吗？`, '审核确认', { type: 'warning' });
	await lcApi.post('/agent-plaza/updateCard', { id: row.id, clearPhotos: true });
	row.avatarUrl = null;
	row.gallery = [];
	ElMessage.success('已清空该名片照片');
}

async function removeCard(row: any) {
	await ElMessageBox.confirm(`确定永久删除名片「${row.displayName}（${row.shortCode}）」吗？`, '删除确认', { type: 'warning' });
	await lcApi.post('/agent-plaza/deleteCard', { id: row.id });
	ElMessage.success('已删除名片');
	loadCards();
}

async function removeNeg(row: any) {
	await ElMessageBox.confirm('确定删除这条双 AI 谈判记录吗？', '删除确认', { type: 'warning' });
	await lcApi.post('/agent-plaza/deleteNegotiation', { id: row.id });
	ElMessage.success('已删除谈判记录');
	loadNegs();
}

onMounted(loadCards);
</script>
