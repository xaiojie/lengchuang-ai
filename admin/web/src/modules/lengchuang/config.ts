import { type ModuleConfig } from '/@/cool';

export default (): ModuleConfig => {
	return {
		order: 100,
		views: [
			{
				path: '/lengchuang/dashboard',
				meta: { label: '经营总览', isHome: true },
				component: () => import('./views/dashboard.vue')
			},
			{
				path: '/lengchuang/providers',
				meta: { label: '供应商与密钥' },
				component: () => import('./views/providers.vue')
			},
			{
				path: '/lengchuang/models',
				meta: { label: '模型与收费' },
				component: () => import('./views/models.vue')
			},
			{
				path: '/lengchuang/settings',
				meta: { label: '全局计费参数' },
				component: () => import('./views/settings.vue')
			},
			{
				path: '/lengchuang/plans',
				meta: { label: '定价方案与套餐' },
				component: () => import('./views/plans.vue')
			},
			{
				path: '/lengchuang/orders',
				meta: { label: '支付订单管理' },
				component: () => import('./views/orders.vue')
			},
			{
				path: '/lengchuang/redemption',
				meta: { label: '兑换码管理' },
				component: () => import('./views/redemption.vue')
			},
			{
				path: '/lengchuang/credits',
				meta: { label: '积分账本与调账' },
				component: () => import('./views/credits.vue')
			},
			{
				path: '/lengchuang/withdrawals',
				meta: { label: '创作者提现管理' },
				component: () => import('./views/withdrawals.vue')
			},
			{
				path: '/lengchuang/accounts',
				meta: { label: '账号与会员管理' },
				component: () => import('./views/accounts.vue')
			},
			{
				path: '/lengchuang/projects',
				meta: { label: '项目管理' },
				component: () => import('./views/projects.vue')
			},
			{
				path: '/lengchuang/jobs',
				meta: { label: '生成任务' },
				component: () => import('./views/jobs.vue')
			},
			{
				path: '/lengchuang/publications',
				meta: { label: '公开作品' },
				component: () => import('./views/publications.vue')
			},
			{
				path: '/lengchuang/plaza',
				meta: { label: '应用广场管理' },
				component: () => import('./views/plaza.vue')
			},
			{
				path: '/lengchuang/agent-plaza',
				meta: { label: 'Agent 广场与谈判' },
				component: () => import('./views/agent-plaza.vue')
			},
			{
				path: '/lengchuang/agent-mcp',
				meta: { label: 'MCP 协同与令牌' },
				component: () => import('./views/agent-mcp.vue')
			},
			{
				path: '/lengchuang/usage',
				meta: { label: '模型用量明细' },
				component: () => import('./views/usage.vue')
			},
			{
				path: '/lengchuang/sandboxes',
				meta: { label: '沙箱容器运维' },
				component: () => import('./views/sandboxes.vue')
			}
		]
	};
};
