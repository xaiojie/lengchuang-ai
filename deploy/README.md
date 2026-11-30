# 棱创AI 服务器发布

生产域名是 `lengchuang.papaclaoud.top`。Nginx 把主站请求交给本机 18753 端口的 Next.js 服务，把 `/runtime/` 下的编辑器和 WebSocket 请求交给 18664 端口的生成服务。MySQL 使用独立的数据库账号连接本机 13317 端口。

## 更新服务

在项目根目录完成主站生产构建后，执行以下命令。每个新镜像使用独立的发布标签。脚本通过 SSH 别名 `sub2api-US` 上传这一项服务所需的文件，在服务器安装锁定的 Linux 依赖，然后启动并检查容器。

```sh
npm run build
deploy/release.sh web 20261127-02
```

更新生成服务时单独发布。脚本在独立目录启动测试管理服务、两个官方 Harness 和回环模拟模型，验证并发、目录和推理隔离、系统资源上限、按消息取消、主站会话授权、空闲回收与重启恢复。首次从旧共享进程迁移时，选择已提交任务处理完毕的时间切换。

```sh
deploy/release.sh runner 20261127-02
```

仅准备镜像与验收时，在发布命令前设置 `LC_BUILD_ONLY=1`。候选部署文件保存在对应标签目录。切换时在服务器执行 `bash /srv/lengchuang-ai/releases/<标签>/deploy/activate.sh <web或runner> <标签>`。

`config/releases.env` 记录已通过回环健康检查的主站和生成服务标签。需要恢复时，可用同样方式激活已有标签。激活和自动回滚都按对应发布记录选择生成器镜像。`lengchuang-runner` 对应 `unix-v1`，`lengchuang-runner-vm` 对应 `vm-v1`。缺少镜像名前缀的历史发布记录按 `lengchuang-runner` 读取。主站数据、工作磁盘与镜像版本分别保存。

### 专精 Web Agent、组件工程与引擎切换

本分支默认使用 `lc-agent`。主站与生成器镜像内都预装锁定的 esbuild、React 和 React DOM。先在本机构建主站，再生成同标签的候选镜像。下面沿用现有 `unix-v1` 运行方式；选择生成器虚拟机时，将两处 `runner` 服务参数改成 `runner-vm`。

```sh
tag=20261130-web-agent-01
npm run build
LC_BUILD_ONLY=1 deploy/release.sh web "$tag"
LC_BUILD_ONLY=1 deploy/release.sh runner "$tag"
```

本次浏览器诊断同时更新了云浏览器的宿主与客体代码。主站发布包已带上所需源文件。在服务器的 `/srv/lengchuang-ai/releases/$tag` 目录按下文云浏览器部署步骤构建和实测候选浏览器镜像。旧浏览器仍可返回原格式的检查结果，升级浏览器后，启用私有诊断的生成任务才能收到溢出元素、错误信息等细节。

负责人确认私有站验收并等在途生成结束后，在本机激活已构建的候选版本。先升级主站，使其能读取新交付的组件工程。

```sh
ssh sub2api-US "bash /srv/lengchuang-ai/releases/$tag/deploy/activate.sh web $tag"
ssh sub2api-US "bash /srv/lengchuang-ai/releases/$tag/deploy/activate.sh runner $tag"
```

同一个候选生成器镜像可以切换两种引擎。以下命令在服务器上执行。将 `engine=dsh` 改为 `engine=lc-agent` 即可切回。配置由 broker 传给新启动的对话单元，已有单元空闲回收后再次打开时生效。切换保留已交付源码、版本和回执。

```sh
cd /srv/lengchuang-ai
engine=dsh
(
  set -eu
  case "$engine" in lc-agent|dsh) ;; *) exit 2 ;; esac
  tmp=$(mktemp config/.runner-env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  awk '!/^LC_AGENT_ENGINE=/' config/runner.env > "$tmp"
  printf 'LC_AGENT_ENGINE=%s\n' "$engine" >> "$tmp"
  chmod --reference=config/runner.env "$tmp"
  chown --reference=config/runner.env "$tmp"
  mv -f "$tmp" config/runner.env
  docker compose --env-file config/releases.env -f deploy/compose.yaml up -d --no-deps --force-recreate runner
)
```

### 首次启用多对话时的发布与回滚

1. 在私有测试库验证迁移，使用模拟供应商运行两个账号的八任务验收。生产构建使用 `LC_BUILD_ONLY=1`，对应标签下的主站镜像包含完整的 MySQL 迁移脚本。
2. 执行 `public-window.sh prepare 20261127-03`，在回环 18756 端口启动旧版公开页服务。其数据库账号仅可读取公开指针和版本，服务会逐一比对已发布网页。用 `check-legacy-drain.sh` 检查旧队列和真正运行的 Harness 轮次。将候选的 `routes-public-window.conf` 安装到服务器部署目录后，执行 `public-window.sh enter` 暂停工作台写入，复查当前任务已收尾。现有作品由只读服务持续提供。
3. 运行仓库中的 `scripts/verify-server-backup.sh`。它在服务器私有目录备份数据库、连接配置、工作文件和已有的独立工作盘，实际恢复到独立位置并校验。新版本的工作盘应先释放挂载。使用候选镜像的 `scripts/verify-migration-state.mjs` 在迁移前记录原始字段摘要，再运行 `scripts/migrate-mysql.mjs`，最后传入先前的摘要文件逐表比对。各命令使用生产主站的数据库连接。
4. 从候选目录的 `activate.sh` 依次切换生成服务和主站。验证迁移重复运行、旧项目和现有作品链接，创建 `/srv/lengchuang-ai/config/threads-live` 标记，再执行 `public-window.sh leave` 开放工作台。发布脚本等待本域名的 HTTPS 工作台实际返回 200 后报告就绪。随后从外网复核官网、工作台及旧作品。已启用的站点可切回经过测试、同样支持多对话的主站镜像。
5. 如需退回旧版公开页服务，执行 `public-window.sh enter`。工作台在这个窗口内显示维护提示，已发布的作品沿用原网址。恢复编辑时启用兼容多对话的镜像并执行 `public-window.sh leave`。旧共享生成器的数据目录用于历史恢复。

主站的 `LC_QUEUE_SLOTS` 控制总名额，`LC_QUEUE_USER_SLOTS` 控制每个账号的名额。两个变量默认均为 2。排队候选优先考虑占用较少、等待较久的账号。单个账号也可同时运行不同项目或不同对话。`LC_QUEUE_SINCE` 使用首次迁移的既有分界，供后台轮询和旧任务归档共用。运维日志中的项目、对话和任务 ID 可将排队时间、生成耗时与用量记录关联起来。

## 服务器初次配置

将本目录复制到 `/srv/lengchuang-ai/deploy`，执行 `bash /srv/lengchuang-ai/deploy/prepare-host.sh`。脚本复用服务器的 Certbot Webroot，以及 `/var/www/letsencrypt` 下的验证文件。这个域名有独立证书，由现有的每日 Certbot 续期任务维护。

主站和生成服务使用各自的 `/srv/lengchuang-ai/config/web.env` 和 `runner.env`，由 root 持有，权限为 600。

| 配置 | 用途 |
| --- | --- |
| 主站的 `DATABASE_URL`、`DSH_PROJECT_SECRET` | 连接平台数据库，以及继续读取旧账户已加密的模型密钥 |
| 主站的 `DSH_LOCAL_BROKER=http://127.0.0.1:18664`、`DSH_MODEL_GATEWAY=1` | 经项目级凭据调用生成服务 |
| 主站的 `TRUSTED_CLIENT_IP_HEADER=X-Real-IP` | 使用本域名 Nginx 覆盖写入的访客地址控制登录频率 |
| 主站的 `LC_REQUIRE_JOB_INFERENCE=1` | 生成请求必须关联本对话中已经领取的任务。生产 compose 固定开启 |
| 主站的 `LC_QUEUE_SINCE` | 首次迁移的任务分界时间。更新应用时保留其原值 |
| 主站的 `LC_MODEL_PRICING_CNY` | 可选的模型费率 JSON，按每百万 token 的人民币金额计价 |
| 两个服务的 `LC_SITE_ORIGIN=https://lengchuang.papaclaoud.top` | 识别公网请求来源和 HTTPS 会话 |
| 生成服务的 `DSH_PROJECT_SECRET`、`LC_PLATFORM_ORIGIN=http://127.0.0.1:18753` | 为项目请求签名，通过主站模型网关调用供应商 |
| 生成服务的 `LC_EDITOR_PREFIXED=1`、`LC_EDITOR_SECURE=1`、`LC_MAX_INSTANCES=2` | 启用带项目前缀的 HTTPS 编辑器，同时最多运行两个项目 |

在 `web.env` 中配置 `LC_MODEL_PRICING_CNY`。JSON 对象的键是模型清单里的完整 `provider/model`，例如 `openai/gpt-4.1-mini`。每个模型填写 `input`、`output` 两个单价，有独立缓存价格时再填写 `cacheRead`、`cacheWrite`。单价可用非负十进制字符串，最多六位小数。省略缓存单价表示该类 token 按配置的输入价计算。空配置 `LC_MODEL_PRICING_CNY={}` 只记录用量，尚未配置的模型会显示“未定价”。

主站在转发每次调用前记录当时的费率。重新加载配置只影响后续调用。同轮各次调用按供应商确认的用量分别计价，缓存命中和写入只计一次。模型拒答但仍回报完整的最终用量时，可以记录相应金额。响应中断或缺少区分费率所需的用量时，保留已报告的 token，并标注“用量不完整”。个人密钥的金额供参考，由供应商结算。平台密钥的金额作为账面记录。DeepSeek Messages 的输入分项与 Chat Completions 的计数口径见[DeepSeek 接口说明](https://api-docs.deepseek.com/guides/anthropic_api/)和[OpenAI 缓存说明](https://developers.openai.com/api/docs/guides/prompt-caching)。

## 对话运行单元

主站和控制服务持有平台签名密钥。控制服务以 UID 1000 连接宿主的专用管理 socket，仅挂载通道目录和取消记录。宿主管理器由 `lengchuang-units.service` 运行，通过 UUID 管理当前部署自己的容器。工作容器拿到该对话的派生令牌，进程以 UID 1000、只读根文件系统、零 capabilities、no-new-privileges 运行。网络命名空间仅有回环。专属 Unix socket 只转发本对话的供应商推理路径。

| 资源 | 默认上限与行为 |
| --- | --- |
| 同时工作容器 | 2 个。两个繁忙时，新投递返回 HTTP 429 |
| CPU、内存、PID | 每个容器 1 CPU、512 MiB 内存、80 个进程或线程，内存加交换总量同为 512 MiB |
| 持久存储 | 每个 runtime 一个固定 128 MiB 的 ext4 文件系统，工作副本、Harness 状态和 HOME 共用此配额。新建工作盘时保留宿主至少 2 GiB 可用空间 |
| 临时存储 | `/tmp` 最多 32 MiB，共享内存 8 MiB，容器日志最多 2 个 1 MiB 文件 |
| 时间 | 单轮执行 10 分钟，容器最长寿命 30 分钟。关闭编辑器后，空闲 10 分钟回收容器和挂载。队列满时可提前回收空闲单元 |
| 编辑器 | 每次请求调用 `/api/runtime-access/<runtimeUUID>`，每 15 秒复查 WebSocket。原生界面可查看本对话的记录和文件 |

`config/units.json` 保存宿主管理服务的限额。生产工作盘保存在 `/srv/lengchuang-ai/unit-store/disks`。第一次打开旧项目的默认对话时，在独立工作盘内复制 `harness-data/projects/<项目UUID>` 的 workspace、state 和 user。旧目录保留，容器内使用原绝对路径 `/Users/jay/Library/Application Support/棱创AI/projects/<UUID>`。切换后产生的文件位于工作盘。备份需要包含工作盘、`broker-state` 和主站数据库，正在挂载的工作盘应在空闲后备份或使用一致的存储快照。

服务启动时收养同部署、同隔离协议且仍在有效期内的运行单元，清理已退出或超过寿命的容器及未使用挂载。执行中的工作意外退出后，可以按消息 ID 查询官方会话已保存的结果。每轮完成时保留当时的 HTML 快照。若生成的 index.html 超过 512 KiB，回执记录为失败并说明限制，源文件留在工作盘。

单元停止时，宿主管理器将内核内存峰值、CPU 累计用时、PID 高水位（内核支持时）、采样观察到的 CPU 和 PID 峰值、停止原因、OOM 状态和磁盘占用写入 `unit-store/usage.jsonl`。记录仅含经过哈希的 runtime 标识，单个文件 2 MiB，最多保留 3 个归档。内核计数器在异常退出后已消失时，记录使用最近一次观测，可用字段随内核版本变化。

首次启用域名时，证书就绪后会先显示维护状态。验证两个后端和历史发布页后，在服务器执行 `bash /srv/lengchuang-ai/deploy/activate.sh publish` 接通公网流量。

## 生成作品的 Node.js 与 Python 后端

主站通过 `LC_APP_EXECUTOR_SOCKET` 请求独立执行器。每次请求仅携带已选版本的文件、请求和这一数据空间的状态。工作台凭据、生成器的推理令牌和 MySQL 凭据均留在各自的服务内。可执行镜像和 Linux 客体的构建与烟测方法见[执行器说明](../services/app-runtime/README.md)。

正式环境的执行器目录是 `/srv/lengchuang-ai/app-runtime`，容器名为 `lc-app-runtime-live`。在私有站验证过镜像后，将相同的镜像用于正式站，用 `LC_RUNTIME_IMAGE`、`LC_RUNTIME_DIR` 和 `LC_RUNTIME_NAME` 指定这三项，执行候选发布目录中的 `deploy/app-runtime.sh start` 和 `smoke`。主站只读挂载 socket 目录。公开地址始终根据数据库的发布记录选择后端源码，运行服务不可用时，动态接口会返回错误。

MySQL 迁移 0004 和 0005 增加作品源码、业务数据、重复写入回执和项目写入锁。原有 HTML 继续单独保存在 `versions.html`。写入回执保留 24 小时，同一访客以相同请求标识重试时能取回原结果。默认每项目最多 2048 个数据空间及 16 MiB 状态，另有最多 4096 条、合计 16 MiB 的当天回执。前端只收到作品自己选择返回的 JSON。预览、版本历史和公开作品各自选取数据空间。

首次升级前可用原来的只读服务保持静态作品在线。全栈版启用后，运行 `deploy/app-standby.sh <已经验证的主站标签>` 准备 18757 上的备用服务，再建立 `config/web-apps-live` 标记。备用账号可以读取执行所需的源码，写入权限集中在成品自己的数据、回执和锁表。更新期间，`public-window.sh enter` 继续转发公开网页、网页运行脚本和已发布作品的后端接口。先确认到达平台的生成任务已经收尾，再切换生成器和主站。恢复服务时运行 `public-window.sh leave`。主站和生成器的兼容镜像都带有 `io.lengchuang.web-apps=v1` 标记。

## 云端浏览器验收

生成器通过本轮任务的专用网关提交当前源码、屏幕尺寸和操作步骤。主站用正式作品的渲染函数生成页面，通过 `LC_BROWSER_EXECUTOR_SOCKET` 交给私有服务。私有服务提前启动一台离线 Linux 虚拟机，等 Chromium 就绪后暂停待命。接管时才传入待测页面，并建立本次专属的临时业务数据。后端请求只携带本轮源码，经过作品执行器运行 Node.js 或 Python。每次验收结束都销毁整台虚拟机，然后异步补充一台空白实例。连续到达的请求可能需要等待下一台完成启动。取消任务、超时或失去连接时，网关丢弃迟到的回执并中止对应执行。

服务器需要 Linux KVM 和 Docker。先用 `deploy/app-runtime.sh` 启动一个专供验收的后端执行器，再执行下列命令。两项服务各自绑定私有 Unix socket。示例使用私有站目录，应用执行器的目录应与实际启动配置相符。

```sh
export LC_BROWSER_DIR=/srv/lengchuang-ai/staging/browser-runtime
export LC_BROWSER_APP_SOCKET_DIR=/srv/lengchuang-ai/staging/browser-runtime/app/socket
export LC_BROWSER_IMAGE=lengchuang-browser:staging-v1
export LC_BROWSER_NAME=lc-browser-staging
bash deploy/browser-runtime.sh build
bash deploy/browser-runtime.sh start
bash deploy/browser-runtime.sh smoke
```

主站只读挂载 `$LC_BROWSER_DIR/socket` 并设置 `LC_BROWSER_EXECUTOR_SOCKET=/run/lc-browser/browser.sock`。单个检查服务同时执行一项，独立虚拟机超时后回收，名额已占用时返回忙碌。主站对并行与每分钟请求数另设全局和账号限额。默认回执和工作台公开的检查记录保留尺寸、通过步数和固定失败原因。自研生成器开启诊断后，可私下收到最多 1600 个字符的失败详情，包括原生表单校验、页面提示、冲突控件和最近三次作品接口请求的摘要。工作台将检查记录绑定到受测源码，修改后的作品要重新检验。手机布局检查测量页面横向溢出，其他视觉要求仍由用户在预览中核对。

虚拟机或 Chromium 在页面执行开始前出现启动故障时，服务换用全新实例重试一次。宿主确认页面可以运行后，服务不会自动重放整套操作。浏览器服务为一次检查最多分配 123 秒，主站和生成器分别留出 130 秒、150 秒等待回执。

验收专用的后端执行器在冷启动时偶尔会返回暂不可用。云浏览器收到完整的执行器忙碌或不可用回执后，用同一份临时业务状态最多重试两次。作品自己返回的 HTTP 状态会直接交给页面，连接丢失或执行超时会结束本次检查。工作台显示中断前完成的步数，生成器可在原版本上重新检查。

正式配置使用 `/srv/lengchuang-ai/browser-runtime/socket`。升级时分别构建主站和生成器，使用通过私有验收的浏览器镜像，并为浏览器指定专用后端执行器。镜像和启动器可以从主站发布目录重新构建。工作台的目标、用量和执行记录使用 MySQL 迁移 0006 与 0007。
