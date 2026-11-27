# 成品应用的私有运行服务

每个后端请求独占一台 Linux 虚拟机。服务提前引导一台空白虚拟机，收到请求后才传入选中版本的源码、请求和该作用域的数据。处理结束、超时或调用方中断连接时，服务终止并回收整台虚拟机，然后从只读映像引导下一台。空闲时保留一台尚未处理过请求的虚拟机。

## 作品接口

成品项目的根目录包含 `lengchuang.json`、`index.html` 和后端入口。Node.js 入口为 `server.mjs`，默认导出 `handle(request, state)`，可以返回 Promise。Python 入口为 `server.py`，提供同步函数 `handle(request, state)`。支持项目中的本地模块，以及运行时自带的标准库。作品的读写数据由主站按作用域传递。

```js
export default function handle(request, state) {
  if (request.path === "/api/notes" && request.method === "POST") {
    const notes = [...(state.notes ?? []), request.body.title]
    return { status: 201, body: notes.at(-1), state: { notes } }
  }
  return { status: 200, body: state.notes ?? [] }
}
```

Web 服务通过 Unix socket 发送 `POST /execute`，显式提供 `Content-Length` 和 `Content-Type: application/json`。外层对象包含 `bundle`、`request` 和 `state`。请求对象只有 `method`、`path`、`body` 和 `viewer`。路径以 `/api` 开始，包含查询字符串，最长 2048 个字符。访客标识由平台生成。成功执行的私有 HTTP 响应为 200，正文包含作品自己的 `status`、`body` 和可选的对象 `state`。作品 HTTP 状态范围为 200 到 599。

| 项目 | 服务端限额 |
| --- | --- |
| 作品源码 | 最多 64 个文本文件，UTF-8 内容合计 512 KiB，源码路径最多八层 |
| 请求和结果 | 整个传输帧最多 4 MiB，请求正文 64 KiB，响应正文与状态分别最多 256 KiB |
| 并发 | 全局一个执行名额，另有两个等待名额，排队最长 6 秒，超限返回 429 |
| 时限 | KVM 执行阶段最多 8 秒，TCG 最多 22 秒，客体内业务进程最长 3.5 秒，每进程最多 3 CPU 秒 |
| 客体 | 1 个固定型号虚拟 CPU、320 MiB 内存、应用 UID 10000、最多 24 个进程或线程、8 MiB 临时目录 |
| 外层 | 1 CPU、640 MiB 内存及交换总额、40 个进程或线程、8 MiB 临时目录、1 MiB × 2 个日志文件 |

队列等待和执行计时分别计算。KVM 部署的主站请求超时可设为 15 秒。使用 TCG 时调用端应覆盖其执行与排队时间。应用的标准输出与标准错误直接交给客体里的空设备，错误响应仅含固定错误码。宿主侧按长度读取二进制传输帧，关闭了终端复用、QEMU 监视器、图形界面和网络。应用无法通过普通输出切换控制通道。

## 部署和核对

在 Linux x86_64 上使用 Docker。构建时下载并核验 Alpine 3.22.8 发布归档的 SHA-256，APK 校验仓库签名。Dockerfile 固定了 Linux、QEMU、Node.js 和 Python 包版本。部分传递依赖跟随该发行版的安全更新，跨环境推广时使用验收过的同一镜像 ID。每次执行器启动时都核验两份引导文件的摘要，分别用 Node.js 和 Python 执行短程序，随后完成空白虚拟机的预热才开放 socket。

```sh
bash deploy/app-runtime.sh build
bash deploy/app-runtime.sh start
bash deploy/app-runtime.sh smoke --extended
```

默认把所有运行文件放在 `/srv/lengchuang-ai/staging/fullstack-runtime`。从项目根目录上传 `deploy/app-runtime.sh` 和 `services/app-runtime/` 即可在服务器执行上面的命令。私有目录仅 root 可遍历。执行器容器以 UID 65532 和 Web 的组号运行，默认组号 1000。KVM 使用专属目录内的设备节点，系统原有 `/dev/kvm` 的属主与权限保留。每个部署都需要独立的目录和容器名。

Web 只读挂载该部署的 `socket` 目录，例如挂到 `/run/lc-app-runtime`，并把 `LC_APP_EXECUTOR_SOCKET` 设为 `/run/lc-app-runtime/executor.sock`。目录权限 0750，socket 权限 0660。Web 进程必须具有对应的组号。服务只监听 Unix socket。执行器的文件系统只读，容器内只有专用 socket 目录可持久写入，QEMU 进程只继承数据管道。客体从内存文件系统运行，虚拟硬件仅提供启动所需设备和传输通道，业务进程看不到宿主磁盘、网卡、socket 和平台凭据。

| 配置变量 | 作用 |
| --- | --- |
| `LC_RUNTIME_DIR` | 专属宿主目录，生产部署可使用 `/srv/lengchuang-ai/app-runtime` |
| `LC_RUNTIME_IMAGE` | 构建标签，启动时可直接指定经过验收的完整镜像 ID |
| `LC_RUNTIME_NAME` | 当前部署的专属容器名称，默认 `lc-app-runtime-staging` |
| `LC_RUNTIME_WEB_GID` | 获准调用 socket 的组，默认 1000 |
| `LC_APP_ACCEL` | 默认 `kvm`，也可显式选 `tcg` 保留同一虚拟机边界 |

正式切换前先用独立目录和容器名执行 `start` 与 `smoke`。检查机器上各工作容器与空白虚拟机的实际余量。切换 Web 时挂载验收通过的 socket 目录。执行器失联时，全栈请求返回服务不可用，Web 与生成器都没有本地执行作品代码的备用路径。

扩展验收使用合成便签和联系人验证两种语言的本地模块、创建和读取、空白状态、超大输入拒绝、临近传输上限的读写、超时、断开连接后的下一次请求及并发限额，并从客体内核读取 UID、网络设备、块设备、有效权限和进程限额。结果中的秒数包含私有 HTTP 往返与必要的引导等待。
