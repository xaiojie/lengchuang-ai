# 棱创AI

用中文描述一个想法，在工作台里预览生成的网页、继续修改、发布到固定网址，或下载源码。[官网](https://lengchuang.papaclaoud.top) · [工作台](https://lengchuang.papaclaoud.top/workspace)

## 运行架构

- 主站使用 Next.js、React 和 TypeScript。MySQL 8.4 保存账号、消息、模型用量、不可变源码版本、发布记录和成品的业务数据。
- 每个项目可从指定版本开多条对话。服务器为活跃对话启动隔离的官方 DeepSeek Harness 容器，各自保存文件、会话历史和本轮结果。运行名额由 MySQL 协调，同一条对话的消息按顺序执行，其他项目和对话可并行。
- Nginx 提供 HTTPS。主站、生成服务和 MySQL 监听内部地址。工作台可以打开当前对话的原生会话，查看记录与文件。主站在每次访问时核对归属，并定期复查已连接的会话。
- 官网沿用居中创作框、轨道背景、十二个案例和咖啡菜单演示。案例可带入首屏继续创作。工作台保留原侧栏与左右分栏，左边补充需求，右边试用或发布网页。

## 开发

需要 Node.js 24.9 或以上。在这台 Mac 上，开发目录是 `/Volumes/OS/Work/个人开发/棱创AI`。业务数据库与生成文件都在远程服务器，开发机只需要源码、连接设置和可用的 SSH 转发。新环境的服务器安装与反向代理见[部署说明](deploy/README.md)。

```sh
npm ci
npm --prefix services/harness ci
npm run dev -- --hostname 127.0.0.1
```

开发站默认监听 5173。`DATABASE_URL` 指向 MySQL 应用库，`TEST_DATABASE_URL` 指向独立测试库。部署环境从服务端注入配置。本机可以在忽略的 `.env.local` 中设置这些变量。此 Mac 也可读取原有 `.dev.vars` 配置链接及用户应用支持目录里的 `mysql-dev.env`。生成服务连到平台的模式与凭据见[生成服务说明](services/harness/README.md)。

新建 MySQL 库后运行 `npm run db:migrate`。如果从旧版迁移，可运行 `npm run db:import-d1 -- "/path/to/legacy.sqlite"`。导入器只读旧文件，在同一事务里核对已有记录、主键、关联、排序和密文，冲突时回滚。新安装直接使用 MySQL。保存在服务器迁移归档里的旧 D1 仅供恢复。

## 模型、密钥与用量

首页和工作台共用[模型清单](services/harness/models.json)。新项目默认使用 DeepSeek Flash。每条消息保存自己的供应商和模型，切换只影响之后发出的消息。旧 DeepSeek 项目和已加密的个人密钥能继续使用。

| 供应商 | 当前选项 | 可选的平台环境变量 |
| --- | --- | --- |
| DeepSeek | DeepSeek V4.1 Flash、V4 Pro | `DEEPSEEK_API_KEY` |
| OpenAI | GPT-4.1 mini | `OPENAI_API_KEY` |
| Kimi | Kimi K2.5，中国区开放平台 | `MOONSHOT_API_KEY` |
| 智谱 | GLM-4.7，国内开放平台 | `ZHIPU_API_KEY` |

用户可以在个人中心分别验证、保存或移除各供应商的密钥。服务端优先使用项目所属账号的个人密钥，缺少时使用同一家供应商已配置的平台密钥。生成实例接收本对话的专属凭据，每次推理由主站核验对应任务。每轮保留发送时选择的模型。用量记录关联项目、对话和任务，显示密钥来源、结果以及输入和输出 token。一次对话可能产生多次工具和模型往返。供应商未报告的数字显示为“未知”。支付和充值暂缓。

## 成品的保存方式

静态网页继续使用自包含的 HTML。需要多人数据或服务端逻辑时，生成器可交付带 Node.js 或 Python 后端的多文件项目。工作台可选择文件编辑、在右侧操作草稿、发布到固定网址、从指定版本开新对话或恢复旧版，并将完整源码和独立启动程序一起下载。

全栈项目在 `lengchuang.json` 中指定运行语言及数据可见范围。默认每名访客有自己的数据。留言板、共享清单等作品可显式选择 `shared`，让不同浏览器和设备通过同一网址读写。开发预览按对话使用草稿数据，公开作品用独立的数据空间。改版和恢复旧版沿用公开空间，应用作者需要保持数据格式向后兼容。清除浏览器身份会更换匿名访客，跨设备的私人账号同步需要作品另外实现。

前端从自包含的 `index.html` 请求 `/api/...`。后端入口为 `server.mjs` 默认导出或 `server.py` 的 `handle(request,state)`。初始状态是空对象，写请求返回 `{status,body,state}` 来保存新状态。支持标准库和项目内模块，每版最多 64 个文本文件、总计 512 KiB。云端执行器逐请求使用清洁的离线 Linux 虚拟机，通过平台保存每个数据空间最多 256 KiB 的 JSON。任意 npm/pip 依赖、外部联网服务、常驻进程和后台定时任务尚待实现。下载包附有单独的本地运行说明。

主站保存已发送的需求、任务、文件和版本。输入框里尚未发送的文字由浏览器暂存。已有 HTML 作品仍可通过其原网址访问，使用 localStorage 的旧数据继续保存在原浏览器。

## 验证

```sh
npm run check
npm run lint
npm test
npm --prefix services/harness test
npm --prefix services/harness run test:upstream
npm run build
```

平台测试使用名字以 `_test` 结尾的独立 MySQL 库并清理其中的测试记录。浏览器账号流程也会创建测试数据，请在连接测试库的主站上运行 `APP_BASE_URL=http://127.0.0.1:5173 PLAYWRIGHT_CHANNEL=chrome npm run test:browser`。Harness 的协议测试使用模拟上游，无需付费密钥。
