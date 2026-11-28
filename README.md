<p align="center">
  <img src="public/lingchuang-logo.png" alt="棱创AI" height="48" />
</p>

<h1 align="center">棱创AI</h1>

<p align="center">
  用自然语言描述需求，在工作台实时预览、持续迭代，满意后一键发布到固定网址或下载完整源码。
</p>

<p align="center">
  <a href="https://lengchuang.papaclaoud.top"><img src="https://img.shields.io/badge/官网-lengchuang.papaclaoud.top-6366f1?style=flat-square&logo=safari&logoColor=white" alt="官网" /></a>
  <img src="https://img.shields.io/badge/Node.js-≥24.9-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js" />
  <img src="https://img.shields.io/badge/MySQL-8.4-4479A1?style=flat-square&logo=mysql&logoColor=white" alt="MySQL" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Docker-隔离运行-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/license-proprietary-lightgrey?style=flat-square" alt="License" />
</p>

---

## 功能概览

| 能力 | 说明 |
|---|---|
| **全栈生成** | 生成带 Node.js 或 Python 后端的多文件应用，也支持纯静态 HTML |
| **工作台预览** | 实时预览草稿，左侧继续对话，右侧操作预览；支持手动编辑任意文件 |
| **目标与进度** | 每条对话保存目标，每轮显示计划、文件修改和实际检查结果 |
| **云端浏览器验收** | 生成器可以在一次性虚拟机里用桌面和手机尺寸试用本轮作品，检查动作由项目需求决定 |
| **模型用量** | 按轮查看输入、输出、缓存 token 和调用次数，配置费率后显示参考金额 |
| **版本管理** | 每次生成和手动保存都产生可恢复的版本，支持从历史版本开新对话 |
| **一键发布** | 发布到固定公开网址，改版后原网址自动切换；回滚即时生效 |
| **源码下载** | ZIP 内含完整源码和独立本地启动器，可离线运行 |
| **共享数据** | 全栈作品支持 `shared`/`visitor` 数据空间，多用户同一网址读写 |
| **多供应商** | 支持 DeepSeek、OpenAI、Kimi、智谱，用户可绑定自己的 API Key |

---

## 架构

```
浏览器
  └─ Nginx (HTTPS)
       ├─ Next.js 主站 :18753          # 路由、权限、任务队列、模型网关
       │    ├─ MySQL 8.4               # 账号、版本、发布记录、用量
       │    ├─ browser-runtime         # 当前源码的桌面和手机浏览器验收
       │    └─ app-runtime (Unix sock) # 成品后端执行器
       └─ DeepSeek Harness :18664      # 生成服务，每对话独立容器
            └─ unit-manager.py         # Docker / QEMU microVM 生命周期
```

- **生成隔离**  正式站为每条活跃对话启动独立容器（`unix-v1`），工作文件保存在独立 ext4 磁盘上，推理通过专属 Unix socket。主分支也包含可选的生成器 QEMU microVM（`vm-v1`），正式站的启用情况见 [开发交接](HANDOFF.md)。
- **后端执行**：成品的 Node.js / Python 后端每次请求使用一次性离线 Linux 虚拟机（KVM），执行完毕立即回收。
- **调度**：同一对话的消息顺序执行，不同对话可并行；按账号优先级分配名额，满载返回 429。

---

## 快速开始

**环境要求：** Node.js ≥ 24.9、可访问的 MySQL 8.4、SSH 通道至生产服务器（本地开发使用远端数据库）。

```sh
# 安装依赖
npm ci
npm --prefix services/harness ci

# 配置连接（复制后填入实际值）
cp .env.local.example .env.local   # 或直接编辑 .dev.vars

# 初始化数据库
npm run db:migrate

# 启动开发服务器（监听 127.0.0.1:5173）
npm run dev -- --hostname 127.0.0.1
```

从旧版 D1 迁移：

```sh
npm run db:import-d1 -- "/path/to/legacy.sqlite"
```

---

## 模型支持

| 供应商 | 模型 | 平台环境变量 |
|---|---|---|
| DeepSeek | V4.1 Flash、V4 Pro | `DEEPSEEK_API_KEY` |
| OpenAI | GPT-4.1 mini | `OPENAI_API_KEY` |
| Kimi | K2.5 | `MOONSHOT_API_KEY` |
| 智谱 | GLM-4.7 | `ZHIPU_API_KEY` |

用户可在个人中心为每家供应商单独绑定密钥。平台密钥作为兜底，真实用量按任务归档到各账号。

---

## 全栈作品规范

```
project/
├─ lengchuang.json   # { "runtime": "node"|"python", "dataAccess": "private"|"shared" }
├─ index.html        # 前端入口，通过相对路径 /api/... 访问后端
├─ server.mjs        # Node.js：export default function handle(request, state) {}
└─ server.py         # Python：def handle(request, state): ...
```

| 限制 | 值 |
|---|---|
| 文件数 | ≤ 64 |
| 源码总量 | ≤ 512 KiB |
| 状态存储 | ≤ 256 KiB JSON / 数据空间 |
| 执行时限（KVM）| 8 秒 / 请求 |
| 客体内存 | 320 MiB |

---

## 验证与测试

```sh
npm run check          # TypeScript 类型检查
npm run lint           # ESLint
npm test               # 平台单元测试（独立 MySQL 测试库）
npm --prefix services/harness test              # Harness 协议测试
npm --prefix services/harness run test:upstream # 上游兼容性测试

# 浏览器端到端测试（需要测试站运行中）
APP_BASE_URL=http://127.0.0.1:5173 \
  PLAYWRIGHT_CHANNEL=chrome \
  npm run test:browser

npm run build          # 生产构建
```

上述自动化命令使用模拟供应商响应，无需付费 API Key。正式工作台通过个人 DeepSeek 密钥完成的双轮生成、费用与发布验收见 [开发交接](HANDOFF.md)。

---

## 部署

```sh
# 构建并发布主站
npm run build
deploy/release.sh web <tag>

# 发布生成服务（unix-v1 容器隔离）
deploy/release.sh runner <tag>

# 在已验收 VM 生成器的环境中发布可选镜像（vm-v1）
deploy/release.sh runner-vm <tag>

# 切换线上流量
bash /srv/lengchuang-ai/releases/<tag>/deploy/activate.sh web <tag>
```

首次部署、证书配置、数据库迁移流程、蓝绿切换和回滚步骤详见 [deploy/README.md](deploy/README.md)。

整机验收步骤（多用户并发、权限隔离、全栈作品）详见 [tests/staging/README.md](tests/staging/README.md)。

---

## 目录结构

```
├─ app/                  Next.js 路由（API + 页面）
├─ components/
│   ├─ landing/          官网组件
│   └─ studio/           工作台组件
├─ lib/                  平台核心逻辑（权限、队列、推理、计量）
├─ services/
│   ├─ harness/          生成服务（DeepSeek Harness 封装）
│   ├─ app-runtime/      成品后端执行器（QEMU microVM）
│   └─ runner-vm/        可选的独立 VM 生成器（vm-v1）
├─ deploy/               部署脚本、Nginx 配置、unit-manager
├─ db/                   Schema、迁移、MySQL 连接
└─ tests/                平台回归、浏览器测试、整机验收
```

---

## 开发交接

接手前请阅读：

- [HANDOFF.md](HANDOFF.md) — 当前线上版本、恢复方式、已验收功能
- [DEVELOPMENT_GOAL.md](DEVELOPMENT_GOAL.md) — 产品目标和本阶段验收场景
- [deploy/README.md](deploy/README.md) — 服务器部署与回滚操作

---

<p align="center">
  <a href="https://lengchuang.papaclaoud.top">官网</a> ·
  <a href="https://lengchuang.papaclaoud.top/workspace">工作台</a> ·
  <a href="HANDOFF.md">开发交接</a>
</p>
