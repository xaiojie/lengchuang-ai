# 棱创AI

用中文描述一个想法，在工作台里预览生成的网页、继续修改、发布到固定网址，或下载源码。[官网](https://lengchuang.papaclaoud.top) · [工作台](https://lengchuang.papaclaoud.top/workspace)

## 运行架构

- 主站使用 Next.js、React 和 TypeScript。MySQL 8.4 保存账号、消息、模型选择、调用用量、版本和发布记录。
- 服务器上的生成服务为项目启动独立的官方 DeepSeek Harness 会话，持久化工作文件和完整会话历史。主站把每条消息发送时的模型选择交给对应会话。
- Nginx 提供 HTTPS。主站、生成服务和 MySQL 监听内部地址。打开原生项目编辑器时，浏览器使用同一个站点下的项目专属路径。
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

用户可以在个人中心分别验证、保存或移除各供应商的密钥。服务端会使用项目所属账号的个人密钥，缺少时才使用同一家供应商已配置的平台密钥。生成实例只接收项目级凭据。个人中心按项目展示实际调用、密钥来源、成功或失败以及输入和输出 token。一次对话可能产生多次工具和模型往返。供应商未报告的数字显示为“未知”。支付和充值暂缓。

## 成品的保存方式

当前成品为最多 512 KiB 的自包含 HTML，支持实际预览、源码编辑、历史恢复、ZIP 下载和静态项目导入。发布选定版本后，后续编辑先保留为草稿。再次发布会更新同一个 `/p/<项目ID>` 网址。

平台项目保存在服务器。生成的便签等小应用如果使用浏览器存储，内容则保存在使用者自己的浏览器中。相同网址与相同存储键可以在改版后继续读到旧数据。账号间或跨设备共享成品中的业务数据还需要专门的业务后端。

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
