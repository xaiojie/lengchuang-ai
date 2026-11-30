# 棱创AI 项目生成服务

同一项目的每个对话使用独立的官方 DeepSeek Harness 会话和工作副本。用户在棱创 AI 工作台发送需求、选择模型、取消任务和预览生成的网页，也可以打开原生界面查看会话记录与文件。

运行时固定为 `@deepseek-ai/dsh@0.2.3-alpha.2`，对应提交 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`。项目配置通过官方 Web profile、Cordis 插件、`sessionController` 和 `remoteAccess` 接入。DeepSeek Harness 使用 MIT 许可证，npm 包内保留原始版权与许可文本。[固定版本源码](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96) · [MIT 许可证](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/LICENSE) · [品牌素材规范](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/BRAND_GUIDELINES.zh.md)

## 服务器上的运行方式

主站通过回环地址调用生成服务。Linux 宿主按对话的 runtime UUID 启动无网络的工作容器，每个容器只能挂载自己的持久目录并通过专属 Unix socket 请求推理。对话空闲时释放容器，后续访问恢复同一工作副本和历史。旧项目的默认对话沿用原项目 UUID 和原有绝对路径。[服务器部署说明](../../deploy/README.md)

主站与生成服务分别设置同一份 `DSH_PROJECT_SECRET`。主站通过 `DSH_LOCAL_BROKER` 连接生成服务，生成服务通过 `LC_PLATFORM_ORIGIN` 访问主站的推理网关。服务替每个项目派生独立凭据。用户或运营方提供的模型密钥由主站管理，模型调用与用量在主站记录。

每次收到新消息，服务在投递前选择该轮指定的供应商和模型。DeepSeek 使用 Anthropic Messages 接口。GPT-6.1 和 GPT-6.2 使用 OpenAI Responses 接口执行工具调用，每一轮通过主站网关使用发送时保存的推理强度。Kimi 和智谱沿用 Chat Completions 接口。模型 ID 和显示名称见[模型清单](models.json)。主站优先使用项目所属账号在该供应商保存的个人密钥，再查该供应商的平台配置。缺少可用密钥的任务会显示配置提示。

Nginx 将 `/runtime/<runtime UUID>/` 转发给生成服务。每次 HTTP 请求和 WebSocket 握手都用当前主站会话检查对话归属，长连接定期复核。用户可在原生界面查看会话和文件。生成、模型切换和取消通过主站任务队列执行，模型工具仅能读写本对话的普通文件。[上游 Web 部署文档](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/docs/user/guide/public-deployments.md)

## 服务端接口

所有控制接口均发送 JSON，并携带 `Authorization: Bearer <LC_PROJECT_TOKEN>`。协议中的 `projectId` 和签名均使用对话的 runtime UUID。默认对话使用旧项目 UUID。主站负责项目归属、发送顺序和模型费用归因。

| 路径 | 请求字段 | 成功响应 |
| --- | --- | --- |
| `POST /__lingchuang/handoff` | `projectId, messageId, prompt, provider, model`，消息 ID 为稳定的 UUID | `{status:"accepted",sessionId}`。表示官方会话已持久接收；模型执行的结果在工作台内可见 |
| `POST /__lingchuang/managed-handoff` | 同 handoff。支持 `wantProgress: true` 和可选的 `base: {id,html,bundle?}` | 从指定版本完整恢复工作副本。显式传入 `base: null` 表示从空项目开始，省略时沿用当前工作副本。实例需要配置主站模型网关 |
| `POST /__lingchuang/progress` | `projectId, messageId` | 返回该轮状态及可用的 `activity`。完成后附助手文本、HTML 和全栈项目的 `bundle`。只发送 projectId 时返回实例是否繁忙 |
| `POST /__lingchuang/receipt` | `projectId, messageId` | `{accepted,state,text?,html?,bundle?,activity?}`。状态为 missing、pending、running、ready、failed 或 cancelled。可以重复查询同一份完成快照 |
| `POST /__lingchuang/cancel` | `projectId, messageId` | 记录该消息的取消，处理仍在队列或执行中的这一轮。早于投递的取消同样持久化。已完成的回执保留原结果 |
| `POST /__lingchuang/managed-launch` | `projectId` | 生成经过主站模型网关的原生工作台入口 |
| `POST /__lingchuang/preview` | `projectId` | `{html}`，读取根目录 `index.html` 的 UTF-8 内容，最多 512 KiB。尚未生成、链接或超限文件返回 `{html:null}` |
| `POST /__lingchuang/launch` | `projectId` | `{url,expiresAt}`。一次性入口 60 秒内可用，浏览器打开后兑换为 30 分钟的项目编辑凭据 |

容量已满且尚未转交时返回 HTTP 429 和 `{"error":"capacity"}`。投递响应丢失时，先查同 ID 的回执。确认 missing 后可用原 ID、原始版本、正文和模型重交。服务利用 Harness 的 `requestId` 去重，并在返回回执前等待会话日志落盘。重复 ID 携带不同的源码、正文或模型时返回 409。助手回复和完整工具记录保存在官方会话。

每轮进度由官方 Harness 的会话事件生成。`todo_write` 在模型更新计划后提供最多 12 个短步骤。`read`、`write` 和 `edit` 的记录使用项目相对文件名，最多保留最近 32 次。文件调用开始和返回结果共享一个 ID，`revision` 随更新递增。每份快照独立保存在该对话的工作盘，取消、失败或完成后固定。旧回执和只有排队状态的需求可以省略 `activity`。

`check_app` 读取当前工作副本。源码模式在有时间和内存上限的解析线程中核对清单、入口、内嵌脚本和项目 JavaScript、Python 文件，定位可识别的语法错误。接口模式将当前源码和 1 至 4 个测试步骤送到该任务专用的 `/api/inference/<runtime UUID>/check`。平台在隔离执行器中使用临时状态，依次核对 HTTP 状态和指定 JSON 字段。

浏览器模式通过同一接口运行 `index.html` 或完整的 Node.js、Python 源码包。每次在 `desktop` 或 `mobile` 宽度下从空数据开始，连续执行 1 至 20 步，至少包含一项可见文本、输入值或横向溢出断言。根据本轮目标选择动作。下面的展览手册检查章节切换，测验可检查计分与重置，计算器可验证换算结果，保存记录的作品则可以刷新读回。两种宽度分别运行。

```json
{
  "mode": "browser",
  "viewport": "mobile",
  "steps": [
    {"action": "click", "target": "展厅导览"},
    {"action": "expectText", "target": "一层纸本，二层陶器"},
    {"action": "click", "target": "开放时间"},
    {"action": "expectText", "target": "最后入馆时间为 17:30。"},
    {"action": "layout"}
  ]
}
```

`click` 使用可见控件名，`fill`、`select` 和 `expectValue` 使用字段标签。`select.value` 对应用户看到的选项文字，`expectValue.value` 对应字段实际保存的值。`expectText.target` 对应完整的可见文本。`layout` 检查页面能否在当前窗口宽度内显示。[步骤与回执格式](../../shared/browser-check.mjs)

每轮保留最近 12 条检查结果。最终回执的 `checks[].current` 说明该次检查使用的源码是否与交付版本一致。无对应源码记录时省略此字段。源码检查可标出文件和行号。浏览器回执只公开设备类别、结果、已通过和总步数，以及固定的失败原因。工作台分别显示交付版本的桌面与手机结果，修改前的结果仍可在生成过程中查阅。

简单项目沿用单个 `index.html`。需要服务端计算或共享数据的项目使用 `lengchuang.web.v1` 源码包，包含 `files`、`format` 和 `runtime`。工作副本以 `lengchuang.json` 声明运行环境和可选的 `dataAccess`，并包含入口 `index.html` 和 `server.mjs` 或 `server.py`。应用通过相对地址 `/api/...` 访问后端。生成器保存可移植的 UTF-8 源码，最多 64 个文件，总计 512 KiB。源码验证失败时，回执返回 failed、中文原因和 `html: null`，工作副本保留供修改。源码校验规则见[版本格式](../../shared/web-bundle.mjs)。

## 本地验收

需要 Node.js 24.9 或更高版本。以下命令在本目录运行。集成测试创建临时目录，启动真实发布版 Harness 和回环地址上的测试模型，使用固定模型响应测试接线，全程无需个人账号或付费密钥。

```sh
npm ci
npm test
npm run test:upstream
```

本机测试使用开发用子进程，覆盖四家供应商的工具读写和流式响应、消息去重、进程意外退出后的恢复，以及实例回收。测试还通过真实 Harness 生成 Node 和 Python 项目、恢复指定分支、切回旧版 HTML，并通过临时文件核对模型工具的读取和写入范围。浏览器工具协议测试使用回环检查服务的固定响应，验证参数传递、修改后重查、桌面与手机回执及重启恢复。云端浏览器的实际执行由独立验收覆盖。Linux 容器、磁盘配额与系统权限在服务器的独立验收中检查。指定 `LC_SMOKE_BROWSER` 为 Playwright 模块绝对路径、`LC_SMOKE_CHROME` 为 Chrome 可执行文件路径，可一并检查原生编辑器的历史、WebSocket 和消息发送。
