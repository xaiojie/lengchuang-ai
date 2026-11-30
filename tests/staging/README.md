# 私有服务器验收

`multiuser.mjs` 使用浏览器、真实的主站和官方 Harness 容器验证完整流程。`provider.mjs` 仅装入测试主站进程，代替供应商返回工具调用流。每项任务会实际写出自己的便签网页。测试需要服务器上的独立 MySQL 测试库、两个运行名额和每账号一个名额。

当前测试栈位于 `sub2api-US:/srv/lengchuang-ai/staging/multiuser`。18754 是仅绑定回环的测试站入口。它将网页请求转发到 18755 的测试主站，将原生会话转发到 18665 的测试生成器。三者共用测试站 origin。模型调用使用测试账号临时生成的模拟凭据。平台接口单元测试会清理自己的测试记录，使用与这套整机环境不同的 MySQL 测试库。

1. 让测试主站加载候选构建，使用独立的测试数据库和测试签名，并以 `NODE_OPTIONS=--import=/fixture/provider.mjs` 加载模拟供应商。将本目录的 `provider.mjs` 挂在该路径，同时挂载测试栈的 `fixture/signals` 目录。确认测试主站容器名为 `lc-multiuser-stage-web`、镜像名以 `lengchuang-stage-web:` 开头。
2. 启动测试管理服务和测试生成器。此次部署中两者分别为 `lengchuang-units-staging.service` 和 `lc-broker-stagemulti`。使用 SSH 将本机的 127.0.0.1:18754 转发到服务器相同端口。
   先运行 `APP_BASE_URL=http://127.0.0.1:18754 PLAYWRIGHT_CHANNEL=chrome node --test --test-concurrency=1 tests/browser/*.mjs`。这样各测试文件依次使用转发连接，同一用例中的八个标签页仍并行打开。
3. 在仓库执行 `PLAYWRIGHT_CHANNEL=chrome node tests/staging/multiuser.mjs`。它创建两名测试用户和八项任务，在模型请求等待期间重启测试主站。随后检查账号权限、双方草稿、固定公开地址、数据保留和源码 ZIP，并离线打开导出的 HTML。最后它重启一个正在生成的测试工作容器，核对另一名用户的任务继续完成以及两边的实际用量。
   需要验收服务回滚时，先准备好名为 `lc-multiuser-stage-fallback`、可写入同一测试库的上一版容器，并在命令前设置 `LC_STAGE_ROLLBACK_PROBE=1`。脚本会切换到上一版，读取原对话，保存两份有冲突的修改，再返回候选版验证草稿、公开页和便签。整机测试会重启服务，应在普通浏览器回归结束后单独执行。
4. 完成后运行测试栈目录里的 `stop-broker.sh` 释放测试运行名额和挂载，再关闭测试主站及其转发。服务端保留测试数据与镜像以便复验。

## 全栈作品

把 `provider.mjs` 和 `fullstack-fixture.mjs` 放在同一个测试挂载目录，设置 `NODE_OPTIONS=--import=/fixture/provider.mjs`。测试主站使用独立的 MySQL 库，启用完整的迁移，并通过只读挂载访问私有执行器的 socket。模拟供应商在工作对话中分别下发网页、清单、后端入口和本地模块，第二轮只改一个后端模块。正式主站不加载这里的供应商。

`PLAYWRIGHT_CHANNEL=chrome node tests/staging/fullstack.mjs` 只接受私有的 18754 入口。从两个测试账号生成 Node.js 与 Python 留言簿，检查对方项目不可读，在真实预览写入并点击发布，从两个新的浏览器上下文写入和读取共享数据，再改后端、同址重发、回滚并核对源码 ZIP。独立运行下载包的测试是 `node --test tests/browser/full-stack-download.mjs`，平台事务、越权、默认访客数据范围和重复提交在独立 MySQL 测试库通过 `npm test` 验证。

## CRM 云浏览器整机验收

私有测试主站使用独立的 `*_test` 库、`LC_SITE_ORIGIN=http://127.0.0.1:18754`、`NODE_OPTIONS=--import=/fixture/provider.mjs` 和 `LC_STAGE_BROWSER_CRM=1`。将本目录的 `provider.mjs`、`fullstack-fixture.mjs`、`crm-browser/` 一起挂载到 `/fixture`。主站通过 `LC_BROWSER_EXECUTOR_SOCKET` 连接已启动的云浏览器执行器，通过 `LC_APP_EXECUTOR_SOCKET` 连接作品后端执行器。要核对具体金额，可在这套测试主站配置测试费率，例如 `LC_MODEL_PRICING_CNY='{"deepseek/deepseek-flash":{"input":"1","output":"2","cacheRead":"0","cacheWrite":"0"}}'`。

私有站的代理支持 4 MiB 正文和至少 150 秒的读取超时。建立开发机到 18754 的 SSH 转发后，从仓库根目录运行以下命令。

```sh
APP_BASE_URL=http://127.0.0.1:18754 PLAYWRIGHT_CHANNEL=chrome node tests/staging/crm-browser/verify.mjs
```

脚本创建独立测试账号，从首页发送录屏中的原始需求。模拟供应商根据官方 Harness 返回的实际手机回执修正固定宽度，再在最终源码上执行后端、手机和桌面检查。每个宽度下都会登记虚构客户、记录跟进与 1,200 元成交、刷新读回数据，再查看空月份。工作台须显示修改前的失败和最终两种宽度的通过结果，预览和本测试站的发布页从空数据开始。最后输出本次任务的用量和配置费率算出的参考成本。可选设定 `LC_STAGE_SCREENSHOT_DIR`，保存展开回执与用量后的 `crm-browser-workbench.png`，以及初次打开测试站作品时的 `crm-browser-published-empty.png`。

开发机可用 `PLAYWRIGHT_CHANNEL=chrome node --test tests/staging/crm-browser/local.test.mjs` 预演同一组模型响应。该测试使用真实官方 Harness 和 Chromium，从临时目录读取实际生成的源码。CRM 后端使用本机的临时内存状态，服务器的 MySQL、虚拟机、工作台验收与发布页由上面的私有站脚本核对。

针对静态 HTML、Node.js、Python 的独立验收可直接在服务器的测试容器内只读挂载浏览器 socket，也可使用 SSH 转发到本机私有目录的 socket。此脚本使用内存测试任务、主站的实际检查路由和云端虚拟机，验证六种运行环境与尺寸组合、错误金额和手机布局修复。

```sh
LC_STAGE_BROWSER_SOCKET=/tmp/lc-stage/browser.sock node tests/staging/browser-vm.mjs
```

## 内容导航、互动测验与后端计算

在同一个私有主站将本目录的 `web-examples/` 加入 `/fixture`，并开启 `LC_STAGE_WEB_EXAMPLES=1`。测试账号从首页分别发送展览手册、天文测验和 Python 烘焙配方换算的需求。三项通过同一生成器、浏览器工具和发布接口。脚本核对各自的目标、源码类型、两种宽度下的实际操作，再在发布页独立切换章节、选择不同答案、输入不同份量。展览手册还在工作台预览中核对原生页内链接。预设的模型响应和样例源码只在测试进程中加载。

```sh
APP_BASE_URL=http://127.0.0.1:18754 PLAYWRIGHT_CHANNEL=chrome LC_STAGE_SCREENSHOT_DIR=output/playwright node tests/staging/web-examples/verify.mjs
```

命令末尾可加 `guide`、`quiz` 或 `recipe` 单独复验一项。设置截图目录时同时保存工作台的本轮检查、用量和预览，以及发布页的独立试用结果。整机脚本在提交后关闭浏览器，用同一账号重新打开已完成的项目。可用 `PLAYWRIGHT_EXECUTABLE_PATH` 选择专用的 Chromium 可执行文件。

使用 Python 3.11 或更新版本运行 `python3 -B tests/staging/browser-backend-retry.py`，可用临时 socket 验证检查服务的冷启动重试。测试覆盖连续不可用、用同一份临时状态重试、作品自己的 HTTP 503、连接丢失与超时。

用同一版本的 Python 运行 `python3 -B tests/staging/browser-standby.py`，可通过受控子进程验证空白实例接管、销毁和补位、并发请求、首次导航前的换机重试以及服务退出。上面的 `browser-vm.mjs` 在真实 KVM 上检验业务交互，同时核对长页面底部的报错与原生表单校验是否到达生成器的私有回执。

## VM 隔离生成器

### 在 Linux 宿主检查启动、认证和回收

在私有 KVM 测试机上为候选镜像选择一个新标签。使用本机已有的 `lengchuang-runner:<tag>` 作为 `LC_VM_HARNESS_BASE` 可以复用和当前 lockfile 一致的官方 Harness 安装。默认工作目录为 `/srv/lengchuang-ai/staging/runner-vm`。

```sh
export LC_RUNNER_VM_IMAGE="lengchuang-runner-vm:$(date -u +%Y%m%d-%H%M%S)"
bash deploy/runner-vm.sh build
bash deploy/runner-vm.sh smoke
bash deploy/runner-vm.sh smoke --extended
```

单台检查会启动真实管理器、broker 和 Harness，从已导入的页面读出预期内容，并核对 QEMU 打开的 KVM 设备、客体启动标识、UID、工作盘权限和资源计数。双台检查验证两组有效凭据各自能完成请求、无效凭据被拒绝、两份实际写入能分别读回。回收后用只读 `debugfs` 比对页面内容。每次运行使用单独的临时目录和服务标识，主机需提供 Docker、KVM、Python 2.7 或 3、e2fsprogs 和 rsync。

### 从工作台复验隔离与重启

11 月 28 日使用 `sub2api-US` 的私有站。独立主站 `lc-vm-proof-web` 对接 `lengchuang_multiuser_stage_test`，队列总名额 2、每账号 1。Nginx、主站、broker 分别监听回环端口 18754、18755、18665。独立管理器的 scope 为 `vmproof`，通道为 `/run/lc-vm-proof`，其 `units.json`、`store`、`unit-proof.py` 和证据都在服务器的 `/srv/lengchuang-ai/staging/vm-acceptance-1128`。可用 `LC_VM_PROOF_ROOT` 指定另一个私有验收目录。

在测试主站挂载本目录的 `provider.mjs`、`fullstack-fixture.mjs`、`vm-conversations/fixture.mjs` 和单独可写的 `/fixture/signals`。使用 `NODE_OPTIONS=--import=/fixture/provider.mjs`、`LC_STAGE_VM_CONVERSATIONS=1`。服务端 `unit-proof.py` 来自本目录的 `vm-conversations/`。将 18754 经 SSH 转发到开发机的同名端口后，依次运行以下两条命令。可选的 `LC_SSH_CONTROL_PATH` 指向本次 SSH 连接的复用 socket。

```sh
node tests/staging/vm-conversations/verify.mjs
node --import ./scripts/runtime-env.mjs tests/staging/vm-conversations/verify.mjs --real
```

第一条使用受控模型安排精确的重启时机。账号 A 和 B 各自读写专属文件与同名文件。在平台还保留上一版本时，两台 VM 都写入并读回新的草稿。只重启 A，核对其新内核标识、同一工作盘和重新打开的草稿摘要，再核对 B 的进程、内核标识、原任务以及两份最终源码。最后从卸载的磁盘核对内容与属主。

第二条需要在上述私有主站开启 `LC_STAGE_VM_REAL=1`，在开发机配置有调用授权的 `DEEPSEEK_API_KEY` 和 Chrome。两次请求分别制作温度换算和阅读计划网页。工作台记录各轮真实模型用量，浏览器在两个预览中各试两组输入。验收脚本为每次运行注册临时账号，结束时移除写入这些账号的密钥。成功报告输出至标准输出，过程信息写入标准错误。

### 已发布作品容量实测

在生成任务繁忙（两个名额均被占用）期间，用两个独立浏览器上下文访问已发布的 Node.js 和 Python 作品并读写数据，观察以下指标：

| 项目 | 记录方式 |
|---|---|
| 生成排队等待时间 | multiuser.mjs 的 `until("two occupied places")` 耗时 |
| 作品接口响应时间 | 浏览器 DevTools Network 面板 |
| 生成容器内存峰值 | `unit-store/usage.jsonl` 中的 `memory_peak_bytes` |
| 作品执行超时情况 | `app-runtime` 容器日志中的 `guest_reaped` 事件 |

当前配置：最多同时生成 2 项（`LC_MAX_INSTANCES=2`），作品后端每次独占 1 台 VM 请求名额（`app-runtime` 单槽）。如实测显示资源充足，可在 `runner.env` 调整 `LC_MAX_INSTANCES`，在 `config/units.json` 调整 `max_units`；作品后端名额调整见 `app-runtime/executor.py` 中的 `MAX_WAITING`。
