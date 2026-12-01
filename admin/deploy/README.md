# 棱创AI 管理后台（Cool Admin 8.x Vue 3 + Midway.js）

## 目录结构
- `admin/api`：Cool Admin Midway 后端（新增 `src/modules/lengchuang/` 商业化与运维模块，复用原有三库分离架构：`lengchuang_cool_admin` + `lengchuang_ai`）。
- `admin/web`：Cool Admin Vue 3 + Element Plus + ECharts 前端（新增 `src/modules/lengchuang/` 14 个运营与运维页面，生产构建基准路径 `/ops/`，接口前缀 `/ops/api`）。
- `admin/deploy`：数据库权限授权 SQL、菜单权限升级 SQL 与 Nginx 路由配置。

## 本地开发
```bash
# 1. 启动后台 API（默认监听 8001，或通过 PORT=18981 指定）
cd admin/api && npm run dev

# 2. 启动后台前端（默认监听 9000，自动代理 /dev -> 127.0.0.1:8001）
cd admin/web && pnpm dev
```

## 生产构建与上线步骤（sub2api-US）
1. 在 `lengchuang_ai` 执行主站增量迁移 `db/mysql/0010_commercialization.sql`；
2. 执行 `admin/deploy/business-grants-0010.sql` 为 `lc_cool_business` 授予新商业化表最小权限；
3. 在 `lengchuang_cool_admin` 执行 `admin/deploy/menu-commercialization.sql` 注册 4 大菜单组与 14 个页面；
4. 在 `/srv/lengchuang-ops/secrets/cool-cloud.env` 中补充：
   - `DSH_PROJECT_SECRET`（与主站一致，用于加密/解密 `ai_providers.encrypted_api_key`）
   - `LC_WEB_INTERNAL_ORIGIN=https://lengchuang.papaclaoud.top`（改价/调倍率后秒级刷新主站热缓存）
   - MySQL 8 使用 `caching_sha2_password` 且通过容器专网连接时，从数据库容器取得其 RSA 公钥，以只读文件挂载到后台容器。将 `LC_MYSQL_SERVER_PUBLIC_KEY_FILE` 指向挂载路径。后台库与业务库连接都会使用该公钥。
5. 构建产物：
   ```bash
   cd admin/api && npm run build
   cd admin/web && pnpm build
   ```
6. 生产后台通过 `DOCKER_HOST` 连接专用只读监控 socket，仅接收项目沙箱的列表和资源统计。主站继续通过自己的连接管理沙箱。
