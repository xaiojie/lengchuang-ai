# 棱创AI

一个用中文对话制作 Web 应用的网站。首页可以直接写需求，也可以选一个示例改写。点击「开始创作」会创建一个私有项目，并把原文作为第一条消息保存到工作台。

## 这一版可以做什么

- 访客创建项目、继续补充需求、刷新后重新打开项目。
- 用邮箱和密码注册或登录，将当前访客的项目归入账号。在新浏览器登录同一账号可继续访问。
- 查看自己的项目列表。每次提交都有独立请求标识，网络重试会复用原项目或消息。
- 连接配置好的独立 DeepSeek Harness Web 服务时，平台会把已保存的需求发往该项目的会话。用户可打开原生会话查看回复。工作台读取实际生成的独立 HTML 以刷新右侧预览。尚未配置服务时，需求保存在队列中，页面会说明状态。

## 本地开发

主站使用 React、Vinext 和 Cloudflare D1。本地开发需要 Node.js 22.13 或更高版本。项目生成服务的 Node 版本见其独立说明。

```sh
npm ci
npm run db:local
npm run dev
```

打开开发服务器打印的网址，默认端口为 5173。本地开发数据保存在此仓库的 `.wrangler/state`。数据库迁移命令可重复执行。数据库结构变化后用 `npm run db:generate` 生成新的迁移。

```sh
npm run check
npm test
npm run build
```

浏览器回归检查使用生产构建。运行 `npm start` 后，在另一终端执行 `npx playwright-core install chromium` 和 `npm run test:browser`。已有 Chrome 时可用 `PLAYWRIGHT_CHANNEL=chrome npm run test:browser`。自定义服务地址通过 `APP_BASE_URL` 设置。

生产构建在 `dist`。托管主站需要 Cloudflare Workers 和绑定为 `DB` 的 D1 数据库。仓库的 `.openai/hosting.json` 和 `drizzle/` 用于部署此站点及应用迁移。

## 连接 DeepSeek Harness

每个项目需要独立的工作目录、Harness 状态目录和一个 HTTPS 服务地址。生成服务从官方 `dsh web` 加载 Web 工作台，采用项目专用授权。浏览器通过棱创AI验证项目归属后才能获得短时入口。

在主站服务端设置以下配置项。

| 配置 | 用途 |
| --- | --- |
| `DSH_ORIGIN_TEMPLATE` | 每个项目独立的 HTTPS 域名，例如 `https://{projectId}.builders.example.com`。 |
| `DSH_PROJECT_SECRET` | 至少 32 字符的服务端主密钥，用于为各个项目派生专属的交接凭据。 |

运行方需预先准备或按项目配置独立生成实例和模型访问权限。收到确认后，平台才显示「已连接」。首页、账号和项目保存均可独立运行。项目实例的依赖、配置和验证见 [Harness 服务说明](services/harness/README.md)。

右侧内嵌预览支持含内联样式和脚本的独立 `index.html`。预览中的脚本在独立浏览器环境运行，网页向外部发送请求和提交表单的能力受限。成品发布、版本化源码下载、多文件 Web 应用的正式托管属于下一阶段。
