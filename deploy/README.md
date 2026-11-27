# 棱创AI 服务器发布

生产域名是 `lengchuang.papaclaoud.top`。Nginx 把主站请求交给本机 18753 端口的 Next.js 服务，把 `/runtime/` 下的编辑器和 WebSocket 请求交给 18664 端口的生成服务。MySQL 使用独立的数据库账号连接本机 13317 端口。

## 更新服务

在项目根目录完成主站生产构建后，执行以下命令。每个新镜像使用独立的发布标签。脚本通过 SSH 别名 `sub2api-US` 上传这一项服务所需的文件，在服务器安装锁定的 Linux 依赖，然后启动并检查容器。

```sh
npm run build
deploy/release.sh web 20261127-02
```

更新生成服务时单独发布。候选镜像会在独立的临时目录、无外网连接的 Linux 容器中实际启动一个官方 Harness 项目，验证预览和项目数据库。等正在生成的项目处理完这一轮再切换镜像。

```sh
deploy/release.sh runner 20261127-02
```

仅准备镜像时，在发布命令前设置 `LC_BUILD_ONLY=1`。之后在服务器执行 `bash /srv/lengchuang-ai/deploy/activate.sh web <已有标签>` 切换。

服务器记录最近通过检查的两个镜像标签。需要恢复时，在服务器执行 `bash /srv/lengchuang-ai/deploy/activate.sh web <已有标签>`。生成服务用同样的方式指定 `runner`。运行数据独立保存在 `/srv/lengchuang-ai/harness-data` 和 MySQL 中。

## 服务器初次配置

将本目录复制到 `/srv/lengchuang-ai/deploy`，执行 `bash /srv/lengchuang-ai/deploy/prepare-host.sh`。脚本复用服务器的 Certbot Webroot，以及 `/var/www/letsencrypt` 下的验证文件。这个域名有独立证书，由现有的每日 Certbot 续期任务维护。

主站和生成服务使用各自的 `/srv/lengchuang-ai/config/web.env` 和 `runner.env`，由 root 持有，权限为 600。

| 配置 | 用途 |
| --- | --- |
| 主站的 `DATABASE_URL`、`DSH_PROJECT_SECRET` | 连接平台数据库，以及继续读取旧账户已加密的模型密钥 |
| 主站的 `DSH_LOCAL_BROKER=http://127.0.0.1:18664`、`DSH_MODEL_GATEWAY=1` | 经项目级凭据调用生成服务 |
| 主站的 `TRUSTED_CLIENT_IP_HEADER=X-Real-IP` | 使用本域名 Nginx 覆盖写入的访客地址控制登录频率 |
| 主站的 `LC_QUEUE_SINCE` | 首次迁移的任务分界时间。更新应用时保留其原值 |
| 两个服务的 `LC_SITE_ORIGIN=https://lengchuang.papaclaoud.top` | 识别公网请求来源和 HTTPS 会话 |
| 生成服务的 `DSH_PROJECT_SECRET`、`LC_PLATFORM_ORIGIN=http://127.0.0.1:18753` | 为项目请求签名，通过主站模型网关调用供应商 |
| 生成服务的 `LC_EDITOR_PREFIXED=1`、`LC_EDITOR_SECURE=1`、`LC_MAX_INSTANCES=2` | 启用带项目前缀的 HTTPS 编辑器，同时最多运行两个项目 |

四个旧项目保存在 `/srv/lengchuang-ai/harness-data/projects`。容器以 UID 1000 读取此目录，`LC_LOCAL_DATA` 与挂载点都设为 `/Users/jay/Library/Application Support/棱创AI`，以匹配旧会话记录的绝对工作区路径。用户在个人中心保存自己的供应商密钥。当前线上共享密钥为空。

首次启用域名时，证书就绪后会先显示维护状态。验证两个后端和历史发布页后，在服务器执行 `bash /srv/lengchuang-ai/deploy/activate.sh publish` 接通公网流量。
