# 棱创AI 项目生成服务

同一项目的每个对话使用独立的官方 DeepSeek Harness 会话和工作副本。用户在棱创 AI 工作台发送需求、选择模型、取消任务和预览生成的网页，也可以打开原生界面查看会话记录与文件。

运行时固定为 `@deepseek-ai/dsh@0.2.3-alpha.2`，对应提交 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`。项目配置通过官方 Web profile、Cordis 插件、`sessionController` 和 `remoteAccess` 接入。DeepSeek Harness 使用 MIT 许可证，npm 包内保留原始版权与许可文本。[固定版本源码](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96) · [MIT 许可证](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/LICENSE) · [品牌素材规范](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/BRAND_GUIDELINES.zh.md)

## 服务器上的运行方式

主站通过回环地址调用生成服务。Linux 宿主按对话的 runtime UUID 启动无网络的工作容器，每个容器只能挂载自己的持久目录并通过专属 Unix socket 请求推理。对话空闲时释放容器，后续访问恢复同一工作副本和历史。旧项目的默认对话沿用原项目 UUID 和原有绝对路径。[服务器部署说明](../../deploy/README.md)

主站与生成服务分别设置同一份 `DSH_PROJECT_SECRET`。主站通过 `DSH_LOCAL_BROKER` 连接生成服务，生成服务通过 `LC_PLATFORM_ORIGIN` 访问主站的推理网关。服务替每个项目派生独立凭据。用户或运营方提供的模型密钥由主站管理，模型调用与用量在主站记录。

每次收到新消息，服务在投递前选择该轮指定的供应商和模型。DeepSeek 使用官方 Messages 接口，OpenAI、Kimi、智谱使用官方 Harness 的 pi-ai 适配器和 Chat Completions 接口。模型 ID 和显示名称见[模型清单](models.json)。主站优先使用项目所属账号在该供应商保存的个人密钥，再查该供应商的平台配置。缺少可用密钥的任务会显示配置提示。

Nginx 将 `/runtime/<runtime UUID>/` 转发给生成服务。每次 HTTP 请求和 WebSocket 握手都用当前主站会话检查对话归属，长连接定期复核。用户可在原生界面查看会话和文件。生成、模型切换和取消通过主站任务队列执行，模型工具仅能读写本对话的普通文件。[上游 Web 部署文档](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/docs/user/guide/public-deployments.md)

## 服务端接口

所有控制接口均发送 JSON，并携带 `Authorization: Bearer <LC_PROJECT_TOKEN>`。协议中的 `projectId` 和签名均使用对话的 runtime UUID。默认对话使用旧项目 UUID。主站负责项目归属、发送顺序和模型费用归因。

| 路径 | 请求字段 | 成功响应 |
| --- | --- | --- |
| `POST /__lingchuang/handoff` | `projectId, messageId, prompt, provider, model`，消息 ID 为稳定的 UUID | `{status:"accepted",sessionId}`。表示官方会话已持久接收；模型执行的结果在工作台内可见 |
| `POST /__lingchuang/managed-handoff` | 同 handoff。支持 `wantProgress: true` 和可选的 `base: {id,html}` | 要求实例已设置主站模型网关。工作台可将导入、编辑或恢复的源码交给本轮生成 |
| `POST /__lingchuang/progress` | `projectId, messageId` | 返回 pending、running、ready 或 failed。完成后返回助手文本和可用的 HTML 快照。只发送 projectId 时返回实例是否繁忙 |
| `POST /__lingchuang/receipt` | `projectId, messageId` | `{accepted,state,text?,html?}`。状态为 missing、pending、running、ready、failed 或 cancelled。可重复查询持久回执，查询不会重发模型请求 |
| `POST /__lingchuang/cancel` | `projectId, messageId` | 记录该消息的取消，处理仍在队列或执行中的这一轮。早于投递的取消同样持久化。已完成的回执保留原结果 |
| `POST /__lingchuang/managed-launch` | `projectId` | 生成经过主站模型网关的原生工作台入口 |
| `POST /__lingchuang/preview` | `projectId` | `{html}`，读取根目录 `index.html` 的 UTF-8 内容，最多 512 KiB。尚未生成、链接或超限文件返回 `{html:null}` |
| `POST /__lingchuang/launch` | `projectId` | `{url,expiresAt}`。一次性入口 60 秒内可用，浏览器打开后兑换为 30 分钟的项目编辑凭据 |

容量已满且尚未转交时返回 HTTP 429 和 `{"error":"capacity"}`。投递响应丢失时，先查同 ID 的回执。确认 missing 后可用原 ID 和相同正文重交。若本轮生成的 index.html 超过 512 KiB，持久回执返回 failed、中文限制说明和 html:null。工作副本保留原文件。服务利用 Harness 的 `requestId` 去重，并在返回回执前等待会话日志落盘。重复 ID 携带不同正文或模型时返回 409。主站项目页可以显示独立 HTML 形成的预览；多文件项目可在原版工作台的文件树中查看。助手回复和完整工具记录保存在官方会话。

## 本地验收

需要 Node.js 24.9 或更高版本。以下命令在本目录运行。集成测试创建临时目录，启动真实发布版 Harness 和回环地址上的测试模型，使用固定模型响应测试接线，全程无需个人账号或付费密钥。

```sh
npm ci
npm test
npm run test:upstream
```

本机测试使用开发用子进程，覆盖四家供应商的工具读写和流式响应、消息去重、进程意外退出后的恢复，以及实例回收。Linux 容器、磁盘配额与系统权限在服务器的独立验收中检查。指定 `LC_SMOKE_BROWSER` 为 Playwright 模块绝对路径、`LC_SMOKE_CHROME` 为 Chrome 可执行文件路径，可一并检查原生编辑器的历史、WebSocket 和消息发送。
