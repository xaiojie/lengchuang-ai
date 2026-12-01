import { type ModuleConfig } from '/@/cool';

export default (): ModuleConfig => {
	if (!import.meta.env.DEV) return {};

	return {
		index: {
			component: import('./components/index.vue')
		}
	};
};
