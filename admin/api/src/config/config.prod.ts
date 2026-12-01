import { CoolConfig } from '@cool-midway/core';
import { MidwayConfig } from '@midwayjs/core';
import { entities } from '../entities';
import { TenantSubscriber } from '../modules/base/db/tenant';
import { mysqlAuthOptions } from '../comm/mysql-auth';

/**
 * 生产环境配置：从环境变量读取独立的 lengchuang_cool_admin 库配置
 */
export default {
  typeorm: {
    dataSource: {
      default: {
        type: 'mysql',
        host: process.env.LC_ADMIN_DB_HOST || '127.0.0.1',
        port: Number(process.env.LC_ADMIN_DB_PORT || 3306),
        username: process.env.LC_ADMIN_DB_USER || 'root',
        password: process.env.LC_ADMIN_DB_PASSWORD || '',
        database: process.env.LC_ADMIN_DB_NAME || 'lengchuang_cool_admin',
        synchronize: false,
        logging: false,
        charset: 'utf8mb4',
        extra: mysqlAuthOptions(),
        cache: true,
        entities,
        subscribers: [TenantSubscriber],
      },
    },
  },
  cool: {
    eps: process.env.LC_ADMIN_EPS === '1',
    initDB: process.env.LC_ADMIN_INIT_DB === '1',
    initJudge: 'db',
    initMenu: process.env.LC_ADMIN_INIT_MENU === '1',
  } as CoolConfig,
} as MidwayConfig;
