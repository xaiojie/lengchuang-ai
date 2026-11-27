# 棱创AI 开发交接

工作目录为 `/Volumes/OS/Work/个人开发/棱创AI`，分支为 `main`。官网、工作台、生成服务与项目数据运行在自有服务器。站点入口是 [lengchuang.papaclaoud.top](https://lengchuang.papaclaoud.top)。

## 已确定的产品方向

首版制作 Web 应用。用户在官网输入需求，进入工作台边看边改，满意后一键发布并可下载源码。官网和工作台以 `6727d3b` 为视觉基准。官网保留居中输入框、轨道、案例墙与各板块顺序，仅调整少量引导文案、案例描边和章节入场动画。工作台保留侧栏、左侧对话和右侧预览。模型选择、密钥和用量放在已有界面内。支付、充值和余额扣款暂缓。

## 数据与模型

- 主站使用 Next.js 和远程 MySQL 8.4，生成器使用官方 DeepSeek Harness。开发环境沿用远端持久化服务。首次从 D1 迁入时已核对 15 个历史账号、23 个项目、19 个版本和 4 个发布记录。
- 首句话在创建项目时保存模型，每次后续发送在同一写入事务里保存该轮的模型快照。账号可以为四家供应商分别管理加密密钥。真实用量根据网关收到的上游响应写入 MySQL。
- 当前公网环境没有给访客配置共享付费密钥。测试密钥仅在授权的测试账号使用。其他账号可在个人中心添加相应供应商的个人密钥。
- 2026 年 11 月 27 日，线上用个人密钥和 DeepSeek Flash 生成便签，再通过第二轮对话添加搜索。试跑、发布、写入便签、改版和再次发布均完成，原网址在同一浏览器读到了旧便签。两轮共记录 12 次成功调用，输入 4083 token、输出 3513 token。验收后已移除测试账号的临时密钥。
- DeepSeek V4 Pro、GPT-4.1 mini、Kimi K2.5 和 GLM-4.7 已在真实 Harness 上使用模拟供应商验证工具调用与生成文件。它们仍待真实凭据验收。

## 常用入口

| 环节 | 入口 |
| --- | --- |
| 官网与工作台 | `components/landing/`、`components/studio/` |
| 模型清单、个人密钥、用量查询 | `services/harness/models.json`、`lib/platform/model-key.ts`、`app/api/account/usage/` |
| 项目、排队与会话投递 | `lib/platform/projects.ts`、`lib/runner/gateway.ts`、`lib/runner/queue.ts` |
| 网关与流式计量 | `lib/platform/inference.ts`、`lib/platform/inference-meter.ts` |
| 生成器和浏览器编辑器路由 | `services/harness/profile.mjs`、`project.mjs`、`local-broker.mjs`、`editor-proxy.mjs`（均位于生成服务目录） |
| 数据库与迁移 | `db/mysql/`、`db/index.ts`、`scripts/migrate-mysql.mjs`、`scripts/import-d1.mjs` |
| 服务器部署、证书和更新 | [部署说明](deploy/README.md) |

在测试库运行自动化检查。回归时，实际创建便签、增加搜索、预览、发布、写入便签，改版后再打开同一个网址检查数据。发布平台升级时也应打开一个原有的作品链接。成品浏览器存储的边界及开发命令见 [README](README.md)。
