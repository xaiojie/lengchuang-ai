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

## VM 隔离生成器（vm-v1）

vm-v1 运行单元把 DSH 跑在 QEMU microVM 独立内核里，不与宿主共享内核。以下步骤在上述整机验收**之前**单独执行，仅需服务器 root 权限和 KVM，不需要浏览器或测试 MySQL 库。

### 一、Host 侧结构与权限验收

```sh
# 在服务器上，使用已构建的 vm-v1 镜像
bash /srv/lengchuang-ai/releases/<tag>/deploy/verify-vm-isolation.sh \
     lengchuang-runner-vm:<tag>

bash /srv/lengchuang-ai/releases/<tag>/deploy/verify-vm-permissions.sh \
     lengchuang-runner-vm:<tag>
```

`verify-vm-isolation.sh` 核查：容器配置（network=none、只读根文件系统、cap-drop ALL）、KVM 设备传入、control.sock 在 VM 发 READY 后才出现、DSH 通过 serial mux 可应答、idle 超时后容器被回收、工作盘保留、usage.jsonl 记录 stop 事件。

`verify-vm-permissions.sh` 核查：推理网关用错误凭据返回 401、两个单元的 channel 目录完全独立、各单元磁盘挂载不互见、推理凭据由 token 派生互不相同。

两个脚本均无副作用，只使用临时目录和独立 scope，完成后自动清理。

### 二、切换测试站并跑现有多用户验收

```sh
# 激活测试站（已构建完的情况下）
bash /srv/lengchuang-ai/releases/<tag>/deploy/activate.sh runner-vm <tag>

# 然后在本机执行现有整机验收，步骤与上方相同
PLAYWRIGHT_CHANNEL=chrome node tests/staging/multiuser.mjs
PLAYWRIGHT_CHANNEL=chrome node tests/staging/fullstack.mjs
```

multiuser.mjs 的八任务并发、中断重启和账号权限检查在 vm-v1 下不需要改动，可直接复用。重启单元时用 `docker restart lc-unit-<scope>-<thread-id>`，单元名格式与 unix-v1 相同。

### 三、已发布作品容量实测

在生成任务繁忙（两个名额均被占用）期间，用两个独立浏览器上下文访问已发布的 Node.js 和 Python 作品并读写数据，观察以下指标：

| 项目 | 记录方式 |
|---|---|
| 生成排队等待时间 | multiuser.mjs 的 `until("two occupied places")` 耗时 |
| 作品接口响应时间 | 浏览器 DevTools Network 面板 |
| 生成容器内存峰值 | `unit-store/usage.jsonl` 中的 `memory_peak_bytes` |
| 作品执行超时情况 | `app-runtime` 容器日志中的 `guest_reaped` 事件 |

当前配置：最多同时生成 2 项（`LC_MAX_INSTANCES=2`），作品后端每次独占 1 台 VM 请求名额（`app-runtime` 单槽）。如实测显示资源充足，可在 `runner.env` 调整 `LC_MAX_INSTANCES`，在 `config/units.json` 调整 `max_units`；作品后端名额调整见 `app-runtime/executor.py` 中的 `MAX_WAITING`。

