# 棱创AI 项目生成服务

每个项目运行一个官方 DeepSeek Harness Web 实例。棱创AI把已保存的用户消息交给同一个 Harness 会话。用户可以从项目页打开原版工作台继续对话，也可以在项目页预览已写入的 `index.html`。

运行时固定为 `@deepseek-ai/dsh@0.2.3-alpha.2`，对应提交 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`。项目配置通过官方 Web profile、Cordis 插件、`sessionController` 和 `remoteAccess` 接入。DeepSeek Harness 使用 MIT 许可证，npm 包内保留原始版权与许可文本。[固定版本源码](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96) · [MIT 许可证](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/LICENSE) · [品牌素材规范](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/BRAND_GUIDELINES.zh.md)

## 配置一个项目

在棱创AI主站的服务端配置 `DSH_ORIGIN_TEMPLATE`，例如 `https://{projectId}.work.example.com`，并保存一个至少 32 字符的随机密钥 `DSH_PROJECT_SECRET`。运营方为每个项目准备单独的域名、实例、工作卷和状态卷。实例当前由运营方预配。主站只在登录或访客会话拥有该项目时签发编辑入口。

实例使用以下环境变量。

| 变量 | 用途 |
| --- | --- |
| `LC_PROJECT_ID` | 项目表中的 UUID |
| `LC_PROJECT_TOKEN` | 主站用 `DSH_PROJECT_SECRET` 作 UTF-8 密钥，对 UTF-8 字符串 `lingchuang-harness:<项目 UUID>` 计算 HMAC-SHA256 所得的 64 位小写十六进制值。每个实例只收到自己的派生值 |
| `LC_PUBLIC_ORIGIN` | 将模板中的占位符替换成该 UUID，得到此项目的 HTTPS 源地址。外部地址使用域名根路径 |
| `LC_PLATFORM_ORIGIN` | 棱创主站的 HTTPS 源地址，例如 `https://studio.example.com`。实例使用按项目派生的内部凭据向主站请求生成，正式的模型密钥保存在主站 |
| `DEEPSEEK_API_KEY` | 仅独立运行官方模型适配器时使用。启用主站模型网关后，实例自动改用项目凭据 |
| `DEEPSEEK_BASE_URL` | 可选。官方适配器兼容的 Messages API 地址。省略时使用 DeepSeek 官方服务 |

主站配置 `DSH_MODEL_GATEWAY=1`、`DSH_PROJECT_SECRET` 和平台密钥 `DEEPSEEK_API_KEY`。个人密钥由主站在每个模型请求上重新选择，账号未配置个人密钥时使用平台配置。网关或服务商返回错误时会结束本次请求。原生 Web 会话也经过同一条路径。

从本目录构建镜像。以下为单个实例的部署例子，部署时为每个项目替换卷名、容器名、入口端口和环境文件。环境文件仅交给运行方保管。镜像默认以普通用户运行，内部端口 3080，`/workspace` 保存生成的文件，`/state` 保存 Harness 历史和持久化交接记录。

```sh
docker build -t lingchuang-project-harness .
docker run -d --name lc-example \
  --env-file /private/config/lc-example.env \
  --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --pids-limit 192 \
  -v lc-example-work:/workspace -v lc-example-state:/state \
  -p 127.0.0.1:4310:3080 lingchuang-project-harness
```

将该项目的 HTTPS 反向代理指向 `127.0.0.1:4310`，保留浏览器的 `Host` 请求头，转发 `/api/remote.mux` 的 WebSocket 升级。把域名只路由到其对应实例。每个项目只启动一个副本，保留两个卷供重启恢复。工作卷起始为空，提供方配置和主站密钥不放入工作卷。项目模型只可调用当前目录内的读取、写入和编辑工具。浏览器会话有项目级权限，终端、其他项目和运行时管理接口不在授权内。[上游 Web 部署文档](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/docs/user/guide/public-deployments.md)

## 服务端接口

所有控制接口均发送 JSON，并携带 `Authorization: Bearer <LC_PROJECT_TOKEN>`。服务端按配置核对 `projectId`。主站负责项目归属和发送顺序。

| 路径 | 请求字段 | 成功响应 |
| --- | --- | --- |
| `POST /__lingchuang/handoff` | `projectId, messageId, prompt`，消息 ID 为稳定的 UUID | `{status:"accepted",sessionId}`。表示官方会话已持久接收；模型执行的结果在工作台内可见 |
| `POST /__lingchuang/managed-handoff` | 同 handoff。支持 `wantProgress: true` 和可选的 `base: {id,html}` | 要求实例已设置主站模型网关。工作台可将导入、编辑或恢复的源码交给本轮生成 |
| `POST /__lingchuang/progress` | `projectId, messageId` | 返回 pending、running、ready 或 failed。完成后返回助手文本和可用的 HTML 快照。只发送 projectId 时返回实例是否繁忙 |
| `POST /__lingchuang/managed-launch` | `projectId` | 生成经过主站模型网关的原生工作台入口 |
| `POST /__lingchuang/preview` | `projectId` | `{html}`，读取根目录 `index.html` 的 UTF-8 内容，最多 512 KiB。尚未生成、链接或超限文件返回 `{html:null}` |
| `POST /__lingchuang/launch` | `projectId` | `{url,expiresAt}`。一次性入口 60 秒内可用，浏览器打开后兑换为 30 分钟的项目编辑凭据 |

收到回执前可以重发原 ID 和相同正文。服务利用 Harness 的 `requestId` 去重，并在返回回执前等待会话日志落盘。重复 ID 携带不同正文返回 409。主站项目页可以显示独立 HTML 形成的预览；多文件项目可在原版工作台的文件树中查看。助手回复和完整工具记录保存在官方会话。

## 本地验收

需要 Node.js 24.9 或更高版本。以下命令在本目录运行。集成测试创建临时目录，启动真实发布版 Harness 和回环地址上的测试模型，使用固定模型响应测试接线，全程无需个人账号或付费密钥。

```sh
npm ci
npm test
npm run test:upstream
```

集成测试检查无密钥等待、消息去重、重启后的历史、实际文件写入、HTML 预览与编辑权限。若本机已安装 Playwright，可以把 `LC_SMOKE_BROWSER` 设为其模块绝对路径；需要指定浏览器时设置 `LC_SMOKE_CHROME`。测试会另外打开原版网页，检查两条已保存消息，再从网页输入框发送一条新消息。
