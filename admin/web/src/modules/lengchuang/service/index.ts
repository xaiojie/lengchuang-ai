import { BaseService } from '/@/cool/service/base';

class LengchuangApi extends BaseService {
	constructor() {
		super('admin/lengchuang');
	}

	post<T = any>(path: string, data: Record<string, any> = {}): Promise<T> {
		return this.request({
			url: path,
			method: 'POST',
			data
		});
	}
}

export const lcApi = new LengchuangApi();
export default LengchuangApi;
