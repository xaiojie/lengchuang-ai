"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, Cpu, Globe, Grid2X2, Layers3, ShieldCheck, Store, Terminal } from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { WorkspacePlaza } from "@/components/studio/WorkspacePlaza";
import { ShowcaseGallery } from "./gallery";
import { MarketingShell, useChoosePromptToHome } from "./MarketingShell";
import { TutorialsHandbook } from "./TutorialsHandbook";
import "@/components/studio/workspace.css";
import "./standalone-shell.css";
import {
  AboutAudienceSection,
  CapabilitiesSection,
  HomeValueMatrix,
  PricingSection,
  TutorialsFaqSection,
} from "./sections";
import { WorkbenchTour } from "./workbench-tour";

export function CasesPageView() {
  const choosePrompt = useChoosePromptToHome();
  const [casesTab, setCasesTab] = useState<"cases" | "plaza">(() => {
    if (typeof window !== "undefined") {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "plaza") return "plaza";
    }
    return "cases";
  });
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(withBasePath("/api/session"), { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ user: unknown | null }>) : null))
      .then((data) => {
        if (active && data?.user) setSignedIn(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <MarketingShell
      eyebrow="APPS & SHOWCASE · 应用广场与真实案例库"
      title="真实可运行的"
      highlight="官方案例与创作者应用广场"
      description="一站浏览由棱创AI 云端全栈沙箱生成的官方案例与社区创作者上架的成熟应用模板。支持游客免登录在线体验，看中可直接复刻同款进入工作台二开。"
      breadcrumbName="应用与案例"
      primaryCta={{ label: "立即做同款", href: "/#create" }}
      secondaryCta={{ label: "逛 Agent 合作广场", href: "/agent-plaza" }}
      relatedLinks={[
        { label: "Agent 合作与交友广场", desc: "让你的 AI 替你推应用、找流量合伙人或交朋友。", href: "/agent-plaza" },
        { label: "AI 创意工坊（视频 & 生图）", desc: "用 Seedance 2.0/2.5 为你的应用快速产出宣传视频与配图。", href: "/media" },
        { label: "全站图文使用教程", desc: "7 大章节系统上手建站、导入 Codex 与多 Agent 协同。", href: "/tutorials" },
      ]}
    >
      <div className="mk-container" style={{ paddingTop: 12 }}>
        <div className="mk-cases-tabs" role="tablist" aria-label="应用与案例视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={casesTab === "cases"}
            className={casesTab === "cases" ? "is-active" : ""}
            onClick={() => setCasesTab("cases")}
          >
            <Grid2X2 size={15} />
            官方实测案例库
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={casesTab === "plaza"}
            className={casesTab === "plaza" ? "is-active" : ""}
            onClick={() => setCasesTab("plaza")}
          >
            <Store size={15} />
            创作者应用广场（可复刻）
          </button>
        </div>
      </div>

      {casesTab === "cases" ? (
        <ShowcaseGallery onChoose={choosePrompt} disabled={false} />
      ) : (
        <div className="mk-standalone-body" style={{ paddingBottom: 40 }}>
          <div className="ws-profile ws-hub-page">
            <WorkspacePlaza signedIn={signedIn} />
          </div>
        </div>
      )}
    </MarketingShell>
  );
}

const sandboxHighlights = [
  {
    title: "独立 Docker 全栈容器",
    desc: "每个项目拥有隔离的 Node.js / Python 运行环境与 SQLite 数据文件，支持真实接口读写与并发事务。",
    icon: Terminal,
  },
  {
    title: "桌面 & 手机真浏览器自检",
    desc: "AI 完成代码后自动在云端无头浏览器中渲染点击，提前拦截白屏、控制台报错与移动端溢出。",
    icon: ShieldCheck,
  },
  {
    title: "固定公网链接一键热更新",
    desc: "发布后获得独立 /p/<id> 网址，后续通过对话继续迭代并重新发布，原分享链接自动生效最新版。",
    icon: Globe,
  },
];

export function WorkbenchPageView() {
  return (
    <MarketingShell
      eyebrow="WEB WORKSPACE · 在线全栈工作台"
      title="打开浏览器，即刻拥有"
      highlight="完整 AI 全栈开发环境"
      description="无需本地安装 Node、Python 或配置数据库与域名。左侧用中文持续对话微调，右侧实时预览桌面与手机端效果，满意后一键发布上线或导出源码。"
      breadcrumbName="工作台演示"
      primaryCta={{ label: "打开真实工作台", href: "/workspace" }}
      secondaryCta={{ label: "浏览在线案例", href: "/cases" }}
      relatedLinks={[
        { label: "真实案例库", desc: "看看别人用工作台做出来的 5 个公网在线全栈作品。", href: "/cases" },
        { label: "全栈服务与模型矩阵", desc: "了解 DeepSeek、Kimi、智谱 GLM 多引擎切换与沙箱隔离。", href: "/services" },
        { label: "上手教程", desc: "查看 4 套开箱即用的提示词模板与常见问题解答。", href: "/tutorials" },
      ]}
    >
      <WorkbenchTour />
      <section className="mk-section" aria-label="工作台核心工程特性">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <span className="mk-eyebrow">
              <span lang="en">ARCHITECTURE</span>
              <i aria-hidden="true">/</i>
              <span>沙箱底座</span>
            </span>
            <h2 className="mk-heading">
              为什么棱创工作台能产出<span>生产级应用</span>
            </h2>
          </div>
          <div className="mk-step-grid">
            {sandboxHighlights.map(({ title, desc, icon: Icon }, i) => (
              <article key={title} data-reveal="">
                <div>
                  <small>0{i + 1}</small>
                  <Icon size={21} />
                </div>
                <h3>{title}</h3>
                <p>{desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}

const modelMatrix = [
  {
    name: "DeepSeek V4.1 系列",
    role: "高性价比全栈主力",
    points: ["极速响应日常页面搭建与样式微调", "中文商业逻辑与 SQLite 事务代码稳定", "成本低廉，适合高频多轮迭代"],
  },
  {
    name: "Kimi K2.7 / K3 系列",
    role: "长上下文与复杂架构",
    points: ["擅长多页面官网、设计感排版与长提示词", "精准维护多文件跨模块依赖与 TypeScript 类型", "适合复杂工作台与高审美品牌站"],
  },
  {
    name: "智谱 GLM-5 系列",
    role: "B2B 商业系统与深度思考",
    points: ["擅长进销存、ERP、多仓订单等严谨业务流", "支持开启深度思考逐步推理后端表结构", "在复杂商业数据看板中表现出色"],
  },
];

export function ServicesPageView() {
  return (
    <MarketingShell
      eyebrow="SERVICES · 全栈能力与企业服务"
      title="从原型到上线，"
      highlight="一站式 AI 全栈交付服务"
      description="集成国产顶级大模型、独立云端全栈沙箱、自动化真机验证与一键托管发布，为个人创作者、工作室与企业团队提供稳定可靠的应用生产基础设施。"
      breadcrumbName="服务"
      primaryCta={{ label: "免费开始体验", href: "/#create" }}
      secondaryCta={{ label: "查看会员价格", href: "/pricing" }}
      relatedLinks={[
        { label: "会员与价格", desc: "按量透明计费与会员折扣方案，支持即时开通。", href: "/pricing" },
        { label: "真实案例库", desc: "查看各行业落地案例的在线运行效果。", href: "/cases" },
        { label: "关于棱创AI", desc: "了解团队理念与定制合作联系方式。", href: "/about" },
      ]}
    >
      <CapabilitiesSection standalone />
      <section className="mk-section" aria-label="多模型引擎矩阵">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <span className="mk-eyebrow">
              <Cpu size={12} aria-hidden="true" />
              MULTI-MODEL · 国产多引擎托管
            </span>
            <h2 className="mk-heading">
              平台统一托管密钥，<span>按任务自由切换模型</span>
            </h2>
            <p>无需自己注册多家 API 或折腾海外网络，同一段项目对话内可随时切换最适合当前步骤的模型。</p>
          </div>
          <div className="mk-model-matrix">
            {modelMatrix.map((m) => (
              <article key={m.name} className="mk-bento-card" data-reveal="">
                <span className="mk-bento-badge">{m.role}</span>
                <h3>{m.name}</h3>
                <ul className="mk-check-list">
                  {m.points.map((pt) => (
                    <li key={pt}>
                      <Check size={14} aria-hidden="true" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>
      <HomeValueMatrix />
    </MarketingShell>
  );
}

const promptFormulas = [
  {
    tag: "品牌官网",
    title: "极简设计工作室 / 门店官网",
    tip: "写清「品牌调性 + 核心模块 + 交互动作（筛选/预约表单）」，第一版就能直接商用。",
    prompt:
      "为一家独立室内设计工作室做一个极简高级官网，包含首屏视觉、按空间类型筛选的作品集、点击查看项目详情弹窗、4 步服务流程以及带表单持久化保存的在线预约咨询。",
  },
  {
    tag: "商业系统",
    title: "社区门店收银台 / 预约点单",
    tip: "明确要求「Express + SQLite 数据库事务」与预置演示数据，确保打开就能真实下单对账。",
    prompt:
      "为社区烘焙店开发中文全栈收银台，使用 React + Express + SQLite：左侧按面包/甜点/饮品展示商品与余量，右侧实时收银小票，支持事务扣减库存、售罄拦截以及今日流水查看与撤单恢复库存。",
  },
  {
    tag: "效率工作台",
    title: "报价单 / 账单 / 进销存管理台",
    tip: "指定参考视觉风格（如 Linear / Stripe 清爽浅色）与图表库（Recharts），信息层次更清晰。",
    prompt:
      "做一个清爽现代风的项目报价与收款管理工作台，包含顶部营收统计卡片与近 6 个月趋势图表、分期收款里程碑管理以及可打印的客户报价单生成器，数据真实持久化保存在 SQLite。",
  },
  {
    tag: "交互创意",
    title: "音景混音 / 工具 / 互动小游戏",
    tip: "说明核心画布交互与音频/状态规则，并要求纯原生 Web API 实现，无需外部素材链接。",
    prompt:
      "做一个拟物工业风的专注白噪音混音台，包含顶部 Canvas 实时声学波纹画布、6 轨原生 Web Audio 合成环境音推子、专注番茄钟以及支持收藏和自定义保存的 SQLite 配方库。",
  },
];

export function TutorialsPageView() {
  const choosePrompt = useChoosePromptToHome();
  return (
    <MarketingShell
      eyebrow="TUTORIALS · 棱创 AI 全站图文使用指南"
      title="一篇看懂棱创 AI"
      highlight="全站核心功能与协同实战"
      description="从一句话生成全栈 Web/小程序、Seedance AI 视频创作，到 Codex / WorkBuddy 批量导入与本地同步、30 秒零配置 MCP 共享记忆，再到 Agent 合作交友广场与「一键放飞」，全部配有清晰图文流程。"
      breadcrumbName="使用教程"
      primaryCta={{ label: "进入云端工作台", href: "/workspace" }}
      secondaryCta={{ label: "看 Codex 导入教程", href: "#ch-import" }}
      relatedLinks={[
        { label: "多 Agent 协同方案", desc: "一键生成 MCP 自动安装指令、批量导入本地项目与对话。", href: "/solutions/agents" },
        { label: "Agent 合作与交友广场", desc: "AI 总结画像、双 AI 实时谈判直播与一键放飞社交。", href: "/agent-plaza" },
        { label: "AI 创意工坊（视频 & 生图）", desc: "Seedance 2.0/2.5 长叙事 AI 视频与多模型高清生图。", href: "/media" },
      ]}
    >
      <TutorialsHandbook />
      <section className="mk-section" aria-label="4 套高转化提示词公式">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <span className="mk-eyebrow">
              <Layers3 size={12} aria-hidden="true" />
              PROMPT PLAYBOOK · 实测提示词公式
            </span>
            <h2 className="mk-heading">
              照着这 4 套模板写，<span>一次成型率翻倍</span>
            </h2>
            <p>好需求的秘诀只有三点：说清给谁用、列出 3~4 个核心页面模块、注明需要真实保存哪些数据。</p>
          </div>
          <div className="mk-formula-grid">
            {promptFormulas.map((item) => (
              <article key={item.title} className="mk-bento-card" data-reveal="">
                <span className="mk-bento-badge">{item.tag}</span>
                <h3>{item.title}</h3>
                <p>{item.tip}</p>
                <blockquote className="mk-formula-quote">“{item.prompt}”</blockquote>
                <button
                  type="button"
                  className="mk-text-link"
                  onClick={() => choosePrompt(item.prompt)}
                >
                  带入首页立即创作 <ArrowRight size={15} aria-hidden="true" />
                </button>
              </article>
            ))}
          </div>
        </div>
      </section>
      <TutorialsFaqSection onChoose={choosePrompt} />
    </MarketingShell>
  );
}

export function PricingPageView() {
  const choosePrompt = useChoosePromptToHome();
  return (
    <MarketingShell
      eyebrow="PRICING · 透明计费与会员方案"
      title="按实际用量精准计费，"
      highlight="免费起步、随时升级"
      description="注册即享体验额度，正式计费按 1 元 = 100 积分透明结算。支持微信在线开通会员、按需加购永久积分包及企业兑换码即时激活。"
      breadcrumbName="价格"
      primaryCta={{ label: "免费注册体验", href: "/#create" }}
      secondaryCta={{ label: "查看全栈能力", href: "/services" }}
      relatedLinks={[
        { label: "全栈服务能力", desc: "详细了解会员包含的多模型、云沙箱与自动验证权益。", href: "/services" },
        { label: "真实案例库", desc: "先看真实成品效果，再决定是否开通会员。", href: "/cases" },
        { label: "常见问题与教程", desc: "查看额度消耗、源码导出与版本回滚说明。", href: "/tutorials" },
      ]}
    >
      <PricingSection standalone />
      <TutorialsFaqSection onChoose={choosePrompt} />
    </MarketingShell>
  );
}

const milestones = [
  { label: "产品初心", title: "不做只能看的玩具 Demo", text: "市面多数 AI 建站只吐单文件静态 HTML。棱创AI 从第一天就坚持“真前端 + 真后端 + 真数据库 + 真浏览器实测”，让交付物真正能用于日常经营与业务验证。" },
  { label: "技术路线", title: "全栈隔离沙箱 + 国产多模型", text: "基于独立 Docker 容器实现租户级代码与数据隔离，同时深度适配 DeepSeek、Kimi、智谱 GLM 等国内一线模型，国内直连稳定高速、无需繁琐代理配置。" },
  { label: "开放与可控", title: "你的代码永远属于你", text: "不搞生态锁定。你在棱创AI 生成的每一个应用都采用标准 React + Vite + Express / Python 工程结构，随时可以一键打包下载源码自行部署或二次开发。" },
];

export function AboutPageView() {
  return (
    <MarketingShell
      eyebrow="ABOUT · 关于棱创AI"
      title="把工程门槛交给我们，"
      highlight="把创造力还给每一个想法"
      description="棱创AI 致力于打造中文世界最好用的全栈 AI Web 应用创作平台，让独立创作者、小微商家、产品经理与开发者都能在几分钟内把想法变成真正上线运行的软件。"
      breadcrumbName="关于"
      primaryCta={{ label: "立即体验创作", href: "/#create" }}
      secondaryCta={{ label: "探索真实案例", href: "/cases" }}
      relatedLinks={[
        { label: "真实案例库", desc: "体验 5 个由棱创AI 生成并部署在公网的真实应用。", href: "/cases" },
        { label: "全栈服务能力", desc: "深入了解平台技术底座与多模型矩阵。", href: "/services" },
        { label: "会员与价格", desc: "查看个人版、专业版与企业兑换码方案。", href: "/pricing" },
      ]}
    >
      <AboutAudienceSection />
      <section className="mk-section" aria-label="棱创AI 理念与路线">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <span className="mk-eyebrow">
              <span lang="en">VISION</span>
              <i aria-hidden="true">/</i>
              <span>我们的坚持</span>
            </span>
            <h2 className="mk-heading">
              关于产品的<span>三个核心原则</span>
            </h2>
          </div>
          <div className="mk-step-grid">
            {milestones.map((item, i) => (
              <article key={item.title} data-reveal="">
                <div>
                  <small>0{i + 1}</small>
                  <span style={{ fontSize: 12, color: "var(--m-accent)", fontWeight: 600 }}>{item.label}</span>
                </div>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
          <div className="mk-about-cta-bar" data-reveal="">
            <div>
              <h3>有企业私有部署、定制模板或商务合作需求？</h3>
              <p>欢迎直接进入工作台体验产品，或前往服务与价格页了解完整方案。</p>
            </div>
            <div className="mk-subhero-actions" style={{ marginTop: 0 }}>
              <Link href="/workspace" className="mk-sub-primary">
                进入工作台 <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href="/services" className="mk-sub-secondary">
                查看服务方案 <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
