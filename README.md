<p align="center">
  <img src="public/lingchuang-logo.png" alt="棱创AI" height="56" />
</p>

<h1 align="center">棱创AI · LengChuang AI</h1>

<p align="center">
  <strong>对话驱动的一站式 AI 全栈 Web 应用创作、多轮自由对话与 AI 生图商业化平台</strong><br />
  用自然语言描述想法，在云端沙箱实时预览、持续迭代，满意后一键发布至永久在线网址或导出完整源码。
</p>

<p align="center">
  <a href="https://lengchuang.papaclaoud.top"><img src="https://img.shields.io/badge/在线官网-lengchuang.papaclaoud.top-6366f1?style=flat-square&logo=googlechrome&logoColor=white" alt="在线官网" /></a>
  <a href="https://lengchuang.papaclaoud.top/workspace"><img src="https://img.shields.io/badge/创作工作台-Workspace-4f46e5?style=flat-square&logo=vercel&logoColor=white" alt="创作工作台" /></a>
  <a href="https://lengchuang.papaclaoud.top/cases"><img src="https://img.shields.io/badge/精选案例-Live_Demos-10b981?style=flat-square&logo=sparkles&logoColor=white" alt="精选案例" /></a>
  <a href="https://lengchuang.papaclaoud.top/pricing"><img src="https://img.shields.io/badge/商业化-会员_%2B_积分_%2B_微信支付-07c160?style=flat-square&logo=wechat&logoColor=white" alt="商业化" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16.3-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16.3" />
  <img src="https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react&logoColor=111827" alt="React 19.2" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A524.9-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 24.9" />
  <img src="https://img.shields.io/badge/MySQL-8.4-4479A1?style=flat-square&logo=mysql&logoColor=white" alt="MySQL 8.4" />
  <img src="https://img.shields.io/badge/Docker-沙箱隔离-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/Admin-Cool_Admin_8_%2B_Vue_3_%2B_Midway-42b883?style=flat-square&logo=vuedotjs&logoColor=white" alt="Cool Admin 8" />
  <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-f59e0b?style=flat-square&logo=letsencrypt&logoColor=white" alt="AES-256-GCM" />
  <img src="https://img.shields.io/badge/License-Proprietary-64748b?style=flat-square" alt="License" />
</p>

---

## 目录

- [核心亮点](#核心亮点)
- [线上精选实测案例](#线上精选实测案例)
- [功能全景矩阵](#功能全景矩阵)
- [多模型与多模态能力](#多模型与多模态能力)
- [后台运营与商业化系统（Cool Admin 8）](#后台运营与商业化系统cool-admin-8)
- [系统架构与安全隔离](#系统架构与安全隔离)
- [目录结构](#目录结构)
- [快速开始](#快速开始)
- [验证、测试与生产部署](#验证测试与生产部署)
- [文档索引](#文档索引)

---

## 核心亮点

- **全栈 Web 应用 Agent 创作**：不仅生成前端页面，还可在隔离的云端 Docker 沙箱中直接构建 **React + Tailwind + Express + SQLite / Node.js / Python** 完整前后端项目，实时运行、实时预览、自动自检与一键永久发布（`/p/<id>`）。
- **多模态参考图与文件上传**：支持拖拽、粘贴截图或本地选择参考图、Markdown、JSON、代码、CSV、SVG 等文件；对具备原生视觉能力的模型直通多模态内容块，对纯文本模型自动触发**视觉桥接解析**，并将附件二进制安全同步到沙箱快照。
- **工作台三模合一**：
  1. **应用创作模式**（`/workspace`）：Agent 驱动的云端沙箱全栈编码、源码在线编辑、版本回滚、GitHub 导入与一键发布。
  2. **自由对话模式**（`/workspace?view=chat`）：无沙箱极速流式多轮连续对话，支持 24 轮上下文记忆、深度思考过程折叠、图片/文件理解与 **AI 自动生成会话名称**；侧边栏「最近对话」与「最近项目」均支持独立折叠与状态记忆。
  3. **AI 生图工作台**（`/workspace?view=images`）：接入 GPT Image 2.6（`Flare` / `Sunburst`）、`GPT Image 1` / `1.5`、`DALL·E 3` 等 OpenAI 兼容生图模型，与文本模型彻底解耦；支持后台一键开关显示/隐藏。
- **完整商业化闭环**：内置 **免费版 / 个人版（VIP）/ 专业版（PRO）** 三级会员体系、积分钱包与不可变流水账本、模型动态扣费倍率、试运营免扣费总开关、兑换码核销以及 **Z-Pay 微信支付** 扫码/跳转支付与自动异步回调发货。
- **企业级独立运营后台（Cool Admin 8）**：前后端分离（Midway.js + Vue 3 + Element Plus + ECharts），支持 **模型供应商与 AES-256-GCM 加密密钥托管**、上游模型一键拉取、对话模型与生图模型分治、案例库多端展示控制、会员套餐/订单/积分/兑换码全链路管理、只读 Docker 沙箱监控与秒级热刷新主站缓存。

---

## 线上精选实测案例

以下作品均由 **棱创AI 创作工作台** 直接通过中文自然语言对话生成、自检并一键发布上线，点击体验链接即可在浏览器中直接交互（含真实后端与 SQLite 持久化数据）：

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/45018fa3-6a09-4c56-befe-1f7cc8949c79">
        <img src="public/cases/jianxu-atelier.jpg" alt="间序 JIANXU 室内与品牌设计工作室官网" />
      </a>
      <p>
        <strong>间序 JIANXU · 室内与品牌设计工作室官网</strong> <code>品牌官网</code><br />
        极简建筑美学官网，涵盖精选作品集筛选、项目详情弹窗、设计服务流程展示与在线预约咨询表单。<br />
        <sub>技术栈：React + Tailwind v4 + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/45018fa3-6a09-4c56-befe-1f7cc8949c79">在线体验 →</a></sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/4004f201-3f41-4bce-a1ef-d6bb72fbb84f">
        <img src="public/cases/qingzhou-studio.jpg" alt="轻舟 QINGZHOU 项目报价与收款管理工作台" />
      </a>
      <p>
        <strong>轻舟 QINGZHOU · 项目报价与收款管理工作台</strong> <code>效率工作台</code><br />
        面向独立开发者与设计工作室的全栈经营台，内置回款潮汐趋势图、分期里程碑收款跟踪与可打印报价单生成器。<br />
        <sub>技术栈：React + Recharts + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/4004f201-3f41-4bce-a1ef-d6bb72fbb84f">在线体验 →</a></sub>
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/52054512-07d1-46c8-95dc-1be67ea47942">
        <img src="public/cases/soundfield-mixer.jpg" alt="声境 SOUNDFIELD 拟物氛围音景与专注混音台" />
      </a>
      <p>
        <strong>声境 SOUNDFIELD · 拟物氛围音景与专注混音台</strong> <code>交互创意</code><br />
        硬件美学风格交互混音台，内置 Canvas 实时声学画布、6 轨纯 Web Audio 白噪音合成、专注番茄钟与持久化配方库。<br />
        <sub>技术栈：React + Web Audio API + Canvas + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/52054512-07d1-46c8-95dc-1be67ea47942">在线体验 →</a></sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/3ede2ec9-ae9d-4cc3-8348-5a423060ea57">
        <img src="public/cases/maixu-bakery.jpg" alt="麦序 MAIXU 社区烘焙店收银台" />
      </a>
      <p>
        <strong>麦序 MAIXU · 社区烘焙店收银台</strong> <code>商业系统</code><br />
        全栈门店 POS 收银台，支持面包/甜点/饮品分类点单、实时锯齿收银小票、数据库事务并发扣减库存与今日流水撤单对账。<br />
        <sub>技术栈：React + TypeScript + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/3ede2ec9-ae9d-4cc3-8348-5a423060ea57">在线体验 →</a></sub>
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/744ae729-f7ac-425f-a011-7901eb5402c7">
        <img src="public/cases/supply-chain-erp.jpg" alt="棱创供应链云 进销存与多仓订单管理平台" />
      </a>
      <p>
        <strong>棱创供应链云 · 进销存与多仓订单管理平台</strong> <code>商业系统</code><br />
        B2B 商业级进销存与 ERP 平台，涵盖总库存货值与采购销售趋势看板、低库存预警、多仓 SKU 库存调拨及采购/销售单原子审核出入库。<br />
        <sub>技术栈：React + Recharts + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/744ae729-f7ac-425f-a011-7901eb5402c7">在线体验 →</a></sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <a href="https://lengchuang.papaclaoud.top/p/b68ecde4-f41e-4d78-beda-995af13c9874">
        <img src="public/cases/zhuazhua-pet.jpg" alt="爪爪账本 宠物美容门店管家" />
      </a>
      <p>
        <strong>爪爪账本 · 宠物美容门店管家</strong> <code>商业系统</code><br />
        面向社区宠物洗护门店的全栈经营管家，支持客户与多宠档案、到店洗护登记、会员储值扣款、近 7 日营收趋势看板与收支报表统计。<br />
        <sub>技术栈：React + Recharts + Express + SQLite · <a href="https://lengchuang.papaclaoud.top/p/b68ecde4-f41e-4d78-beda-995af13c9874">在线体验 →</a></sub>
      </p>
    </td>
  </tr>
</table>

> 更多案例与一键同款提示词可在官网 [案例库](https://lengchuang.papaclaoud.top/cases) 或工作台左侧「案例库」直接体验，且全部案例支持在管理后台实时增删改及独立控制官网/工作台展示位置。

---

## 功能全景矩阵

| 模块 | 核心能力 |
|---|---|
| **官网与多页 SEO** | 独立落地页体系（`/`、`/cases`、`/workbench`、`/services`、`/tutorials`、`/pricing`、`/about`），内置动态 `sitemap.xml`、`robots.txt`、Canonical 元信息与浅色/深色/多品牌主题配色 |
| **全栈应用 Agent 工作台** | 自然语言创建项目、AI 自动项目命名、多对话分支（Threads）、顺序任务队列、实时流式工具调用进度、右侧桌面/手机实时预览、在线文件树与源码编辑器、GitHub 源码导入 |
| **多模态附件理解** | 支持拖拽、剪贴板粘贴截图与文件选择器上传图片/文本文件，原生视觉直传 + 非视觉模型自动视觉桥接解析 + 二进制安全沙箱持久化 |
| **自由对话模式** | `/workspace?view=chat` 纯多轮上下文记忆对话，不拉起沙箱极速 SSE 流式输出，支持深度思考折叠、消息一键复制、附件看图读档、首轮 AI 自动总结会话标题、行内重命名与删除 |
| **AI 生图工作台** | `/workspace?view=images` 独立生图创作台，支持模型切换、尺寸/画质参数选择、提示词预设、历史画廊持久化与大图预览下载，并由管理后台总开关实时控制展示与访问权限 |
| **版本、发布与导出** | 每轮生成与手动保存自动沉淀可回溯快照，支持历史版本恢复、一键发布至永久公开 URL（`/p/<id>`，改版原链接自动更新）、一键下线及完整项目 ZIP 源码导出 |
| **全栈自检与实时预览** | Docker 沙箱内置 Vite + Express + SQLite 运行时，实时校验构建与服务状态并同步右侧桌面/移动端预览 |
| **商业化与支付** | 三级会员套餐（Free / VIP / Pro）、按量积分钱包与不可变账本流水、模型独立倍率与会员折扣、兑换码充值、**Z-Pay 微信支付**下单/轮询/回调核销 |
| **后台管理系统** | 独立 `/ops/` Cool Admin 8 管理后台，涵盖供应商密钥托管、对话/生图模型管理、案例库展示管理、套餐/订单/积分/兑换码运营、账号管理、用量成本核算与容器监控 |

---

## 多模型与多模态能力

平台采用 **统一供应商网关 + 对话模型 / 生图模型能力分离** 的设计：所有 API 地址与密钥均在「模型供应商与加密密钥管理」中以 `AES-256-GCM` 统一加密托管，对话模型与生图模型各自独立编目，互不混淆。

### 1. 对话 / 编程 / 视觉模型（`ai_models`）
- 支持动态接入任意 **OpenAI Chat Completions** 与 **Anthropic Messages** 兼容供应商（DeepSeek、Kimi / Moonshot、智谱 GLM、OpenAI、Anthropic Claude、Google Gemini、通义千问、火山方舟、硅基流动、OpenRouter、OneAPI 中转等）。
- 内置思考强度（Reasoning Effort：`none` / `low` / `medium` / `high` / `xhigh` / `max`）分级控制与原生视觉自动识别/桥接。
- 支持平台托管密钥与用户个人中心 BYOK（自带 API Key）双模式，所有调用均记录输入/输出/缓存 Token 与成本明细。

### 2. AI 生图模型（`ai_image_models`）
- 直接关联已有供应商，一键拉取上游模型列表并智能筛选生图模型（如 `gpt-image-2.6-flare`、`gpt-image-2.6-sunburst`、`gpt-image-1`、`gpt-image-1.5`、`dall-e-3`、`flux`、`imagen`、`cogview`、`seedream` 等），自动从供应商地址推导 `/images/generations` 端点并复用其加密密钥。
- 支持按模型配置支持尺寸、画质挡位、单张积分价格与最低会员等级；工作台「AI 生图」入口可在后台一键开启或隐藏。

---

## 后台运营与商业化系统（Cool Admin 8）

管理后台部署于 `/ops/`，后端基于 **Midway.js + Cool Admin 8**，前端基于 **Vue 3 + TypeScript + Element Plus + ECharts**，采用三库分离最小权限连接（`lengchuang_cool_admin` 管理库 + `lengchuang_ai` 业务库只按表授权）：

| 后台分组 | 页面路由 | 核心功能 |
|---|---|---|
| **模型与计费中心** | `供应商与密钥` (`/lengchuang/providers`) | 统一管理模型供应商、AES-256-GCM 密钥加密入库、连通性探测、上游余额刷新、批量启停 |
| **模型与计费中心** | `模型与收费配置` (`/lengchuang/models`) | 从供应商一键拉取对话模型、配置官方基准价/扣费倍率/会员门槛、ECharts 售价与毛利率可视化 |
| **模型与计费中心** | `生图模型管理` (`/lengchuang/image-models`) | 工作台「AI 生图」栏目全局开关、从已有供应商拉取并筛选生图模型、单张积分与尺寸画质配置 |
| **模型与计费中心** | `全局计费参数` (`/lengchuang/settings`) | 积分汇率、全局默认倍率、新用户赠分、**试运营免扣费总开关**、生图总开关、支付渠道配置与缓存秒级热刷新 |
| **商品与财务中心** | `定价方案与套餐` (`/lengchuang/plans`) | 订阅套餐与积分加量包价格、权益文案、会员折扣、项目/沙箱额度配置 |
| **商品与财务中心** | `支付订单管理` (`/lengchuang/orders`) | 订单检索、支付渠道与状态监控、人工补单核销与订单财务汇总 |
| **商品与财务中心** | `兑换码管理` (`/lengchuang/redemption`) | 批量生成积分卡/会员兑换码、批次导出、核销状态追踪与作废 |
| **商品与财务中心** | `积分账本与调账` (`/lengchuang/credits`) | 全站积分流水审计、用户钱包余额查询与管理员人工增减分调账 |
| **用户与平台运维** | `案例库管理` (`/lengchuang/cases`) | 增删改线上公开案例、独立开关控制「官网首页展示」与「工作台展示」、保存后秒级热刷新 |
| **用户与平台运维** | `沙箱容器运维` (`/lengchuang/sandboxes`) | 通过独立只读监控 Socket 实时查看运行中的沙箱容器状态与资源占用 |

---

## 系统架构与安全隔离

```text
用户浏览器
  └─ Nginx (HTTPS / 反向代理 / CSP & 限流 / 16MB 上传支持)
       ├─ Next.js 16 主站 (:18753)
       │    ├─ 官网多页路由 & SEO (/、/cases、/workbench、/pricing ...)
       │    ├─ 创作工作台 (/workspace)、自由对话 (/api/chat/*)、AI 生图 (/api/image-studio/*)
       │    ├─ 内置全栈 Agent 引擎 (lib/agent) & Docker 全栈沙箱 (每项目独立容器与数据卷)
       │    ├─ 商业化计费引擎、积分钱包、Z-Pay 微信支付回调与热配置缓存
       │    ├─ MySQL 8.4 (lengchuang_ai 业务库)
       │    └─ app-runtime (兼容历史轻量成品后端只读执行器)
       └─ Cool Admin 8 管理后台 (/ops/ & /ops/api/)
            ├─ Vue 3 静态前端 (/srv/lengchuang-ops/releases/<tag>/web/ops)
            ├─ Midway.js 后端容器 (蓝绿端口切换 + 只读文件系统 + 非特权运行)
            ├─ MySQL 8.4 (lengchuang_cool_admin + 最小权限只读/授权业务库账号)
            └─ 只读 Docker Observer Socket (监控沙箱状态，与主站执行面隔离)
```

### 安全与稳定性设计
- **密钥加密隔离**：所有供应商与生图模型 API Key 均采用 `AES-256-GCM` 加密落库（带供应商命名空间 AAD 校验），前端与日志永不回传明文。
- **沙箱与执行面隔离**：用户生成的全栈项目运行于独立 Docker 沙箱或一次性离线 microVM 中，具备冷启动保护、文件边界校验与只读监控面分离。
- **配置秒级热刷新**：管理后台保存供应商、模型、案例库或全局开关后，通过带共享密钥校验的内部端点 `/api/internal/config-refresh` 实时失效主站缓存（30 秒 TTL 兜底）。

---

## 目录结构

```text
├─ app/                           Next.js App Router（官网多页、工作台、公开作品 /p/[id]、全部 API）
│   └─ api/
│       ├─ auth/                  登录、注册、退出、会话
│       ├─ billing/               支付渠道、订单下单/查单、Z-Pay 异步通知、兑换码核销
│       ├─ cases/                 动态案例库接口（区分 home / workspace）
│       ├─ chat/                  自由对话会话 CRUD 与 SSE 流式多轮对话
│       ├─ image-studio/          生图模型目录、生图执行、历史记录与静态文件分发
│       ├─ internal/              主站热配置缓存刷新接口
│       ├─ projects/              项目、对话分支、消息、任务与版本管理
│       └─ sandbox/               云端沙箱代理、文件管理、命令执行、发布与 ZIP 导出
├─ components/
│   ├─ landing/                   官网导航、棱镜视觉 Hero、动态案例画廊、定价与子页面组件
│   └─ studio/                    工作台壳层、可折叠侧边栏、全栈对话、自由对话、AI 生图、定价弹窗
├─ lib/
│   ├─ agent/                     多模型流式客户端、视觉附件与自动桥接、工具调度
│   ├─ payment/                   支付网关抽象与 Z-Pay 微信支付适配器
│   ├─ platform/                  商业化配置、钱包与积分账本、案例库、自由对话、生图引擎、会话鉴权
│   └─ sandbox/                   Docker 全栈沙箱管理器与持久化快照
├─ admin/
│   ├─ api/                       Cool Admin 8 Midway.js 后端（含 lengchuang 商业化与运维模块）
│   ├─ web/                       Cool Admin 8 Vue 3 + Element Plus 前端
│   └─ deploy/                    数据库最小权限授权 SQL、后台菜单升级 SQL、只读观察器与 Nginx 配置
├─ services/
│   └─ app-runtime/               历史轻量成品后端执行器（兼容层）
├─ db/
│   └─ mysql/                     MySQL 8.4 增量迁移脚本（0001 ~ 0012）
├─ deploy/                        主站 release/activate 发布脚本、Dockerfile、compose 与 Nginx 路由
└─ tests/                         平台单元测试、浏览器 E2E 测试与整机验收脚本
```

---

## 快速开始

### 环境要求
- **Node.js** `>= 24.9.0`
- **MySQL** `8.4`（业务库 `lengchuang_ai`，如需联调后台另需 `lengchuang_cool_admin`）
- **Docker**（用于本地全栈应用沙箱预览）

### 1. 启动主站（Next.js）

```bash
# 安装主站依赖
npm ci

# 配置环境变量（数据库连接、DSH_PROJECT_SECRET、模型/支付配置等）
cp .env.local.example .env.local

# 执行 MySQL 数据库迁移
npm run db:migrate

# 启动主站开发服务器
npm run dev -- --hostname 127.0.0.1
```

### 2. 启动管理后台（Cool Admin 8，可选）

```bash
# 1. 启动后台 Midway API（默认 8001，可通过 PORT 指定）
cd admin/api && npm install && npm run dev

# 2. 启动后台 Vue 3 前端（默认 9000）
cd admin/web && pnpm install && pnpm dev
```

后台数据库权限授权与菜单初始化脚本位于 `admin/deploy/`，详细说明参见 [admin/deploy/README.md](admin/deploy/README.md)。

---

## 验证、测试与生产部署

### 本地校验与构建

```bash
# 主站 TypeScript 类型检查与 ESLint
npm run check
npm run lint

# 单元测试
npm test

# 主站生产构建（指定正式站 Origin 以生成准确 Sitemap 与 Canonical）
LC_SITE_ORIGIN=https://lengchuang.papaclaoud.top npm run build

# Cool Admin 前后端生产构建
cd admin/api && npm run build
cd admin/web && npm run build
```

### 生产发布（蓝绿切换）

```bash
# 发布并激活主站容器
bash deploy/release.sh web <release-tag>
```

> 生产 MySQL 导入含中文内容的迁移或菜单 SQL 时，请务必显式附带 `--default-character-set=utf8mb4` 以确保字符集一致。完整运维、回滚与证书流程详见 [deploy/README.md](deploy/README.md)。

---

## 文档索引

- [HANDOFF.md](HANDOFF.md) — 线上版本状态、架构与运维交接说明
- [DEVELOPMENT_GOAL.md](DEVELOPMENT_GOAL.md) — 产品目标与阶段验收规范
- [deploy/README.md](deploy/README.md) — 主站部署、数据库迁移与回滚手册
- [admin/deploy/README.md](admin/deploy/README.md) — Cool Admin 8 管理后台部署与授权说明
- [tests/staging/README.md](tests/staging/README.md) — 多用户并发、权限隔离与整机验收指南

---

<p align="center">
  <a href="https://lengchuang.papaclaoud.top">官网首页</a> ·
  <a href="https://lengchuang.papaclaoud.top/workspace">创作工作台</a> ·
  <a href="https://lengchuang.papaclaoud.top/cases">精选案例</a> ·
  <a href="https://lengchuang.papaclaoud.top/pricing">价格方案</a> ·
  <a href="HANDOFF.md">开发交接</a>
</p>
