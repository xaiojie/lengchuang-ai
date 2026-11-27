# 棱创AI

用中文描述想做的网页，在工作台里和 AI 边看边改，满意后发布或下载源码。官网、账号和云端可运行的生成服务都以 Web 为入口。

## 在 Mac 上运行

完整体验需要 Node.js 24.9 或更高版本。主站使用 React、Vinext 和 Cloudflare D1 的本机数据库。每个活跃项目使用自己的官方 DeepSeek Harness Web 实例和持久化工作目录。

```sh
npm ci
npm --prefix services/harness ci
npm run setup:local
npm run db:local
npm run dev -- --hostname 127.0.0.1
```

打开 [本机官网](http://127.0.0.1:5173/) 或 [Web 工作台](http://127.0.0.1:5173/workspace)。首页可直接提交第一条需求，工作台可补充需求、查看实际网页、编辑源码和恢复历史版本。以访客身份开始后，注册或登录可以把项目保存到账号。

## 模型与账号

- **使用自己的 DeepSeek 密钥**。登录后打开「个人中心 → 模型密钥」。验证通过后，服务端加密保存，每次模型请求读取当前选择。移除后下一次请求使用平台配置。
- **设置本机平台测试密钥**。在 zsh 中执行以下命令，按提示输入密钥。已运行的开发服务需要重启以载入新的平台密钥。

```zsh
read -rs 'DEEPSEEK_API_KEY?DeepSeek API Key > '
export DEEPSEEK_API_KEY
npm run setup:local
unset DEEPSEEK_API_KEY
```

本机服务配置保存在当前用户的 `~/Library/Application Support/棱创AI/test-model.env`，文件权限为 `0600`。仓库内的 `.dev.vars` 链接到它，Git 会忽略该链接。生成实例只得到本项目的内部调用凭据，平台主密钥和模型密钥由主站持有。使用 `LC_LOCAL_DATA` 可以指定其他本机数据目录。账号、项目和版本在仓库的 `.wrangler/state`，各项目的 Harness 历史和工作文件在本机数据目录的 `projects/`。

当前模型为 DeepSeek。正式版的 GPT、Kimi、GLM 和平台余额充值仍在规划中。

## 预览、发布和源码

- 预览会运行实际的 HTML、CSS 和 JavaScript。「试跑并发布」在浏览器中检查页面内容和启动时的脚本错误，再把选定快照发布到固定地址 `/p/<项目ID>`。继续编辑会产生草稿，已发布的页面在下一次发布时更新。
- 这一版支持自包含的静态单页，合并后的 HTML 上限为 512 KiB。可导入单个 HTML、静态 ZIP、tar.gz 或公开的 GitHub 仓库。导入器可内联本地脚本、样式和图片，压缩文件和解压内容各限 20 MiB。需要编译的项目请先导出为可独立运行的网页。
- 「下载源码」会导出含 `index.html` 的 ZIP，可在本机解压并打开。预览、已发布作品和下载副本各自使用所在浏览器的存储。发布链接按项目保存浏览器数据，再次发布后，沿用相同存储键的网页能读取先前的数据。这里的便签、登记等内容按浏览器保存；跨设备共享业务数据需要后端。
- 主站绑定回环地址时，作品链接在本机使用。云端运行需要主站、D1 数据库，以及能经 HTTPS 互相访问的独立项目实例。云端模型网关的设置见 [项目服务说明](services/harness/README.md)。

## 验证

```sh
npm run check
npm run lint
npm test
npm --prefix services/harness test
npm --prefix services/harness run test:upstream
npm run build
```

生产构建输出在 `dist`。运行 `npm start`，另开终端执行 `PLAYWRIGHT_CHANNEL=chrome npm run test:browser`，可验证访客项目、登录注册和无 JavaScript 的表单提交。自定义测试地址使用 `APP_BASE_URL`。数据库结构改变后，以 `npm run db:generate` 生成新迁移。
