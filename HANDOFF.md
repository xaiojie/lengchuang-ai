# 棱创AI 开发交接

工作目录为 `/Volumes/OS/Work/个人开发/棱创AI`，分支为 `main`。官网、工作台、生成服务与项目数据运行在自有服务器。站点入口是 [lengchuang.papaclaoud.top](https://lengchuang.papaclaoud.top)。

## 生成 Agent VM 隔离（分支 feat/vm-isolated-generation）

本轮在 `feat/vm-isolated-generation` 分支上新增了对话级 VM 隔离框架，当前**仅在分支上，尚未在正式站验收**。

**已实现的内容：**
- `services/runner-vm/`：新镜像 `lengchuang-runner-vm`，标注 `io.lengchuang.isolation=vm-v1`。每条对话的 Docker 容器内启动一台 QEMU microVM（linux-virt 内核），DSH 生成服务在 VM 独立内核里运行，不再与 CentOS 7 宿主共享内核。工作盘从 loop-mount bind 改为 virtio-blk 直传，控制和推理流量通过 virtio-serial 单端口帧复用。
- `deploy/unit-manager.py`：`reconcile` 和 `start` 均支持 vm-v1，unix-v1 路径保持不变向后兼容。
- `deploy/release.sh`、`activate.sh`、`configure-units.sh`、`compose.yaml`：均扩展支持 `runner-vm` 服务类型和 `lengchuang-runner-vm` 镜像名。
- `deploy/verify-vm-isolation.sh`：host 侧结构验收（容器配置、KVM、control.sock 信号、mux 探针、idle 回收、usage 日志）。
- `deploy/verify-vm-permissions.sh`：权限边界验收（跨单元推理凭据拒绝、channel 目录独立、磁盘挂载隔离）。

**如何在私有测试站验收：**

```sh
# 1. 构建（服务器上执行，需要 KVM 可用）
LC_BUILD_ONLY=1 deploy/release.sh runner-vm <新tag>

# 2. Host 侧结构检查
bash deploy/verify-vm-isolation.sh lengchuang-runner-vm:<新tag>

# 3. 权限边界检查
bash deploy/verify-vm-permissions.sh lengchuang-runner-vm:<新tag>

# 4. 切换到私有测试站
bash /srv/lengchuang-ai/releases/<新tag>/deploy/activate.sh runner-vm <新tag>

# 5. 跑现有多用户整机验收（验证 vm-v1 下的八任务并发和中断恢复）
PLAYWRIGHT_CHANNEL=chrome node tests/staging/multiuser.mjs
```

验收3、4（八任务并发、已发布作品容量）直接复用 `multiuser.mjs` 和 `fullstack.mjs`，不需要另写脚本。测试时把测试站的 `max_units` 设为 2，`LC_QUEUE_USER_SLOTS=1`，观察两个账号各得一个名额、六项排队的输出。

**仍待解决的安全边界：**
- CentOS 7 宿主内核（3.10）不支持 vhost-vsock，virtio-serial 通信方案已绕过此限制。迁移到获得安全更新的 Linux 主机后，可切换 vsock 以减少 host 侧 socket 转发代码。
- 生成 Agent VM 目前不支持第三方 npm/pip 包（待锁定依赖镜像）。
- 作品后端（已用 microVM）不受本轮影响。

**合并方式：** 私有站验收通过后按正常发布流程激活。

## 2026 年 11 月 28 日工作台界面更新

本次主站镜像为 `20261128-studio-ui-01`。进入项目时右侧只显示工具图标，点图标展开，再点收起。桌面项目导航和工具面板之间的两条分隔线可以鼠标拖动，也支持方向键。浏览器记住各自的宽度。手机用“预览与工具”和“返回项目对话”切换。首页和工作台共用模型选择器，首页在脚本载入前仍可选择模型并提交需求。

工作台的“价格方案”和个人中心的“查看方案”打开同一购买弹窗，方案和价格待公布。个人中心可修改昵称、查看项目与存储统计、配置四家供应商的密钥，并按项目查看调用记录。这次更新只需发布 Web 主站。

正式构建的 25 项回归全部通过，包含独立 MySQL 测试库上的注册、昵称持久化、桌面与手机交互、多对话预览、发布和源码下载。密钥与模型生成回归使用模拟响应。

## 2026 年 11 月 27 日全栈 Web 正式版

正式站主站为 `20261127-webapps-03`，生成器为 `20261127-webapps-01`，作品执行器为 `fullstack-20261127-1`。工作台可创建、修改、试跑、发布和恢复带 Node.js 或 Python 后端的应用。版本保留全部源码，公开页只读取前端，ZIP 附有独立的本机启动器。原有单文件 HTML 仍受支持。

- **已验收的业务流程。** 在私有站用两名测试用户，分别通过官方 Harness 生成 Node.js 和 Python 留言簿。供应商响应使用模拟工具调用，真实执行了文件写入、打包和后端业务代码。两个项目都经过工作台预览写入、一键发布、两个独立浏览器上下文的共享读写、仅修改后端模块、原网址重发、恢复旧版和源码 ZIP 逐文件核对。下载包中的两种启动器也分别实际运行过。此次没有使用付费模型密钥。
- **数据和权限。** 独立 MySQL 上的 18 项平台测试通过，覆盖私有项目权限、分支间草稿数据隔离、访客默认私有、重复提交、并发写入及发布切换期间的迟到请求。生成器的 13 项单元检查及官方 Harness 的模拟供应商测试通过。受管模型工具在测试中可以修改本项目，无法读取工作区以外的测试文件。浏览器回归包含原有静态作品和新的全栈流程。
- **部署和恢复。** 在确认没有在途任务后，备份并实际恢复了数据库和工作盘。迁移 0004、0005 重复执行成功，14 张原业务表的原字段和记录摘要一致。正式切换期间对 5 个旧公开页面进行了 13 轮逐页校验，从外部 HTTPS 再次比对也一致。备份在服务器 `migration-backups/multiuser-MndHWNVX`，校验记录在 `migration-backups/webapps-proof-lZccOMt8`。已启用 `config/web-apps-live` 兼容标记。备用公开服务运行在回环 18757，只向公网转发已发布作品及其接口。私有测试站和工作容器均已停止。
- **当前容量。** 每条活跃生成对话有自己的工作容器，主站最多同时生成两项。作品后端每次调用使用一台清洁、无外网的 Linux 虚拟机，单机一次执行一个请求。私有站热启动实测约 0.31 秒，连续请求要等待新虚拟机，实测约 3.65–6.17 秒。满载可能返回 429。生成器容器与主机共享内核，当前 CentOS 7 宿主仍是扩大开放范围前需要处理的安全边界。执行器硬上限、临时文件隔离、超时及中断回收见[执行器说明](services/app-runtime/README.md)。
- **后续范围。** 首版支持标准库、本地模块、JSON 接口和平台托管状态。支持第三方包的可信构建流程、Express/Django 等框架模式、联网权限、应用级关系数据库和长期后台任务仍待开发。默认匿名访客独立，跨设备共享由作品清单显式选择。多租户账号系统还需在作品中实现用户认证和逐条业务权限。模型生成质量继续由负责人用自己的模型账号体验。

## 之前的多用户版本

- 当时的主站为 `20261127-isolated-05`，生成器为 `20261127-isolated-01`。正式站运行的两个镜像与私有站整机验收使用的镜像内容一致。当前全站最多同时生成两项，一个账号在名额空闲时可以占用两项。调度器优先考虑占用较少且等待较久的账号，每个生成容器的内存上限为 512 MiB。
- 升级前等待在途任务收尾，在服务器重新备份并实际恢复了数据库和工作文件。迁移重复执行后，逐表校验了原有 11 张表的全部原字段与记录。26 个旧项目各自拥有一条默认对话，5 个已有公开作品保留原网址。切换期间从 HTTPS 入口进行了 40 次公开页内容比对，全部一致。
- 迁移前的私有备份位于服务器 `/srv/lengchuang-ai/migration-backups/multiuser-RjsQ2Mz4`，逐表摘要和公开页监测记录在 `/srv/lengchuang-ai/migration-backups/release-proof-3XQcKbVP`。服务器的 `config/threads-live` 已启用多对话写入保护。
- 在全栈版上线前，曾按部署说明验证回滚到 `20261127-isolated-02`，生成器继续使用 `20261127-isolated-01`。私有站已实测切回旧主站保存草稿，再升级后仍能取回两份冲突内容。如果需要暂停编辑，`public-window.sh enter` 会把公开作品交给原只读服务，恢复时使用 `public-window.sh leave`。[部署与回滚说明](deploy/README.md)

## 已确定的产品方向

首版制作 Web 应用。用户在官网输入需求，进入工作台边看边改，满意后一键发布并可下载源码。官网沿用 `6727d3b` 的视觉基准，保留居中输入框、轨道、案例墙与各板块顺序。工作台以对话为主，可按需展开右侧预览。模型选择、密钥和用量放在已有界面内。支付、充值和余额扣款暂缓。

## 数据与模型

- 主站使用 Next.js 和远程 MySQL 8.4，生成器使用官方 DeepSeek Harness。开发环境沿用远端持久化服务。首次从 D1 迁入时已核对 15 个历史账号、23 个项目、19 个版本和 4 个发布记录。
- 首句话在创建项目时保存模型，每次后续发送在同一写入事务里保存该轮的模型快照。账号可以为四家供应商分别管理加密密钥。真实用量根据网关收到的上游响应写入 MySQL。
- 当前公网环境没有给访客配置共享付费密钥。测试密钥仅在授权的测试账号使用。其他账号可在个人中心添加相应供应商的个人密钥。
- 2026 年 11 月 27 日，线上用个人密钥和 DeepSeek Flash 生成便签，再通过第二轮对话添加搜索。试跑、发布、写入便签、改版和再次发布均完成，原网址在同一浏览器读到了旧便签。两轮共记录 12 次成功调用，输入 4083 token、输出 3513 token。验收后已移除测试账号的临时密钥。
- DeepSeek V4 Pro、GPT-4.1 mini、Kimi K2.5 和 GLM-4.7 已在真实 Harness 上使用模拟供应商验证工具调用与生成文件。它们仍待真实凭据验收。

## 多用户与多对话验收

- 在独立 MySQL 8.4 测试库中，17 项平台回归通过。Chrome 的 16 项浏览器回归和 9 项生成器单元测试通过。四家供应商的协议均用真实 Harness、本地模拟响应及测试凭据验证。此次开发回归的付费调用数为零。
- 私有测试站用两个账号、每账号两个项目、每项目两条对话，同时提交八个任务。两个运行名额分别由一个账号取得，其他六项显示排队。测试同时重复发送每份需求，确认只创建八个任务。重启测试主站后，八份文件和十六条模拟用量都回到了正确的账号、项目和对话。
- 另一次测试在两个账号的任务都已发出模型请求时，重启了其中一个工作容器。该对话保留了原草稿，记录一次中断用量，另一账号按原计划完成任务。测试站设置每账号一个名额以验证资源分配。
- 浏览器逐项操作了草稿预览、发布冲突比较、同址改版与回滚。公开页在同一浏览器读到了之前的便签。解压的指定版本源码可离线打开、写入和重新读取。这一历史记录验证的是原有单文件作品的浏览器数据。
- 本次验收结束后，私有测试站、测试生成器、测试容器与 SSH 转发均已停止。测试库、工作盘和镜像保留在服务器，正式站的生成服务和公开页备用服务继续运行。

## 常用入口

| 环节 | 入口 |
| --- | --- |
| 官网与工作台 | `components/landing/`、`components/studio/` |
| 模型清单、个人密钥、用量查询 | `services/harness/models.json`、`lib/platform/model-key.ts`、`app/api/account/usage/` |
| 项目、对话和版本归属 | `lib/platform/access.ts`、`lib/platform/threads.ts`、`app/api/projects/[id]/versions/` |
| 排队、取消、超时与投递回执 | `lib/runner/scheduler.ts`、`gateway.ts`、`queue.ts`（均在 `lib/runner/`） |
| 网关与流式计量 | `lib/platform/inference.ts`、`lib/platform/inference-meter.ts` |
| 容器与原生会话 | `deploy/unit-manager.py`、`services/harness/isolated-units.mjs`、`services/harness/editor-proxy.mjs` |
| 数据库与迁移 | `db/mysql/`、`db/index.ts`、`scripts/migrate-mysql.mjs`、`scripts/import-d1.mjs` |
| 服务器部署、证书和更新 | [部署说明](deploy/README.md) |
| 继续开发与整机复验 | [持续开发提示词](DEVELOPMENT_GOAL.md)、[私有测试站说明](tests/staging/README.md) |

在测试库运行自动化检查。回归时，实际创建便签、增加搜索、预览、发布、写入便签，改版后再打开同一个网址检查数据。发布平台升级时也应打开一个原有的作品链接。成品浏览器存储的边界及开发命令见 [README](README.md)。
