import Link from "next/link";
import { useEffect, useState } from "react";
import { MembershipBadge } from "@/components/MembershipBadge";
import { PricingDialog, type PricingView, type PublicPricingPlan, type PublicPricingResponse } from "@/components/studio/PricingDialog";
import { api } from "@/lib/browser-api";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  Code2,
  Cpu,
  Eye,
  GitBranch,
  Layers3,
  Link2,
  MessageCircle,
  Rocket,
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export const marketingLinks = [
  ["首页", "/"],
  ["案例", "/cases"],
  ["工作台演示", "/workbench"],
  ["服务", "/services"],
  ["使用教程", "/tutorials"],
  ["价格", "/pricing"],
  ["关于", "/about"],
] as const;

const steps = [
  {
    title: "说清要给谁用",
    copy: "像给同事提需求一样写下页面和功能：要展示什么、需要哪些按钮、数据要不要保存。一句话就能开工，细节可以边做边补。",
    icon: MessageCircle,
  },
  {
    title: "自动实测，边试边改",
    copy: "每次写完代码，平台会自动跑通编译、后端接口和桌面/手机双端真浏览器点击验证。你直接在工作台试用，不顺手的地方随时改。",
    icon: Eye,
  },
  {
    title: "发链接，或带走源码",
    copy: "确认满意后一键发布，拿到独立网址发给客户或朋友；后续改版再发布，地址不变。也可以随时打包下载全套源码自己部署。",
    icon: Link2,
  },
];

function Chapter({ code, title }: { code: string; title: string }) {
  return (
    <div className="mk-eyebrow" data-reveal="">
      <Sparkles size={12} aria-hidden="true" />
      <span lang="en">{code}</span>
      <i aria-hidden="true">·</i>
      <span>{title}</span>
    </div>
  );
}

export function HowItWorks() {
  const stackBadges = [
    "React + TypeScript",
    "Python / Node.js 全栈",
    "SQLite 真实持久化",
    "DeepSeek · Kimi · GLM",
    "云端真浏览器自动实测",
    "一键发布固定链接",
  ];
  return (
    <>
      <div className="mk-eco-strip" aria-label="核心技术栈与能力">
        <div className="mk-container">
          <div className="mk-eco-pills">
            {stackBadges.map((item) => (
              <span key={item} className="mk-eco-pill">
                <i aria-hidden="true" />
                {item}
              </span>
            ))}
          </div>
        </div>
      </div>
      <section id="how" className="mk-section mk-how">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <Chapter code="WORKFLOW" title="三步上手" />
            <h2 className="mk-heading">
              从想法到可访问应用，<span>只需要三步</span>
            </h2>
            <p>
              省掉搭框架、装依赖、配服务器和调适配的繁琐步骤，把时间留给真正重要的业务和创意。
            </p>
          </div>
          <div className="mk-step-grid">
            {steps.map(({ title, copy, icon: Icon }, i) => (
              <article key={title}>
                <div>
                  <small>0{i + 1}</small>
                  <Icon size={21} />
                </div>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

const capabilities: {
  title: string;
  badge: string;
  text: string;
  tags: string[];
  icon: LucideIcon;
}[] = [
  {
    title: "前后端一体，真的能存数据",
    badge: "FULL-STACK",
    text: "不只生成静态展示页。需要记账统计、表单提交、预约登记或团队协作时，直接生成带 Python / Node.js 后端接口与持久化数据的完整应用，刷新页面记录不丢。",
    tags: ["React + TypeScript", "Python / Node.js", "访客隔离 / 多人共享"],
    icon: Code2,
  },
  {
    title: "交付前先替你跑一遍真实测试",
    badge: "AUTO VERIFY",
    text: "AI 写完代码不是盲丢出来。每轮改动都会在独立云沙箱里跑通语法编译、后端 API 断言以及桌面与手机双端 Chromium 真实点击检查，尽量把白屏和错位拦在前面。",
    tags: ["源码静态检查", "后端接口实测", "桌面 & 手机真机验证"],
    icon: ShieldCheck,
  },
  {
    title: "多模型切换，思考深度随手调",
    badge: "MULTI-MODEL",
    text: "内置 DeepSeek 与 Kimi 国产双引擎，平台统一托管密钥、合规直连。支持按每轮任务自由切换模型并调节思考强度——改文案配色用轻度几秒出稿，搭复杂前后端架构随时拉高深度推理。",
    tags: ["DeepSeek V4.1", "Kimi K2.7 / K3", "平台内置免配密钥"],
    icon: Cpu,
  },
  {
    title: "多分支并行改稿，源码随时带走",
    badge: "VERSION & EXPORT",
    text: "想基于现版试一套全新视觉？从任意历史版本开条新对话并行改，互不干扰。满意后再覆盖发布到同一个固定链接，随时一键打包完整源码与启动说明本地部署。",
    tags: ["多对话分支", "历史版本对比回滚", "完整源码 ZIP 下载"],
    icon: GitBranch,
  },
];

const personas: { title: string; role: string; text: string; icon: LucideIcon }[] = [
  {
    role: "实体小店与工作室",
    title: "菜单、预约与作品集",
    text: "几分钟搭出手机扫码即用的线上菜单、会员集点卡、服务报价单或作品集网站，自己随时改价上新。",
    icon: Store,
  },
  {
    role: "产品经理与创业者",
    title: "可交互、能存数据的 MVP",
    text: "跳过画死板原型图的阶段，直接做出带真实后端逻辑的可点 Demo，拿去内部评审或拉第一批用户实测。",
    icon: Rocket,
  },
  {
    role: "运营与个人效率控",
    title: "趁手的专属业务小工具",
    text: "选题排期表、活动报名统计、个人记账本、客户跟进清单，完全贴合自己平时的工作流，不再将就通用表格。",
    icon: Briefcase,
  },
  {
    role: "开发者与独立创作者",
    title: "快速起盘并导出二次开发",
    text: "把重复的页面排版、表单校验和 CRUD 后端交给 AI 搭好并测通，一键下载干净的多文件源码继续深度开发。",
    icon: Terminal,
  },
];

const guides = [
  {
    title: "完全不会写代码，真的能做出能用的应用吗？",
    note: "上手门槛",
    content:
      "可以。你不需要懂 React、Python 或服务器命令，只要像发微信一样说清「给谁用、页面上有什么、点了按钮该发生什么」就行。第一版出来后直接点开预览试用，不满意就继续提修改意见。",
    sample:
      "给我的独立咖啡馆做一个手机友好的菜单网页，展示 4 款招牌饮品、价格和售罄状态，店员可以一键切换售罄，底部附带一张会员集点卡。",
  },
  {
    title: "生成的应用带后端吗？刷新页面后数据会不会丢？",
    note: "后端与数据",
    content:
      "支持真后端。只要你的需求涉及保存账单、预约记录、客户列表或统计计算，工作台会自动生成 Python 或 Node.js 后端接口并接入平台持久存储，刷新或重新打开页面数据都在。需要多人共同维护时，还支持多访客共享数据。",
  },
  {
    title: "第一版不满意，或者想同时试两套设计风格怎么办？",
    note: "多轮迭代与分支",
    content:
      "小修改直接在当前对话里继续说就行；如果你想保留当前版本，同时大胆试一套全新风格，可以在右侧「版本历史」里点击「从此版新建对话」，两条分支互不影响，挑满意的那一版发布即可。",
  },
  {
    title: "做好的网页怎么发给别人用？后续改版链接会变吗？",
    note: "发布与热更新",
    content:
      "打开工作台右侧的「发布」，先试跑确认无误，点击发布就会生成一个独立网址，直接发微信或做成二维码都能访问。之后你继续改版并重新发布，老网址会自动展示最新版本，不用重新发链接。",
  },
  {
    title: "我能把源码下载下来自己部署吗？平台额度怎么算？",
    note: "源码与费用",
    content:
      "随时可以。在「源码」或「版本历史」里点击下载，即可获取完整的标准 React + Vite + Node.js 全栈工程与 README 启动说明。当前试运营期间平台内置的 DeepSeek 与 Kimi 均免费体验，无需自己配置 API Key。",
  },
];

const fallbackSubscriptions: PublicPricingPlan[] = [
  {
    id: "plan_free",
    kind: "subscription",
    tier: "free",
    name: "免费版",
    description: "先做出第一个完整应用，发给朋友或客户试用。",
    badge: null,
    priceFen: 0,
    originalPriceFen: null,
    durationDays: 0,
    grantCredits: 300,
    discountMultiplier: "1",
    maxProjects: 3,
    maxSandboxes: 1,
    features: ["注册即赠 300 体验积分", "最多 3 个可编辑项目", "同时运行 1 个云端沙箱", "1 个公开在线作品与完整源码导出"],
    isFeatured: false,
  },
  {
    id: "plan_vip_monthly",
    kind: "subscription",
    tier: "vip",
    name: "个人版",
    description: "适合持续打磨多个项目，长期托管线上作品。",
    badge: "最受欢迎",
    priceFen: 2900,
    originalPriceFen: 3900,
    durationDays: 30,
    grantCredits: 3500,
    discountMultiplier: "0.9",
    maxProjects: 15,
    maxSandboxes: 2,
    features: ["开通立赠 3,500 积分（约 ¥35 额度）", "调用全系模型享 9 折会员优惠", "最多 15 个可编辑项目", "支持 5 个长期在线公开作品"],
    isFeatured: true,
  },
  {
    id: "plan_pro_monthly",
    kind: "subscription",
    tier: "pro",
    name: "专业版",
    description: "多项目并行开发，更充裕的云端生成时长与托管配额。",
    badge: "高阶推荐",
    priceFen: 9900,
    originalPriceFen: 12900,
    durationDays: 30,
    grantCredits: 12500,
    discountMultiplier: "0.8",
    maxProjects: 50,
    maxSandboxes: 4,
    features: ["开通立赠 12,500 积分（约 ¥125 额度）", "调用全系模型享 8 折尊享优惠", "最多 50 个项目与 4 个并发沙箱", "支持 20 个长期在线公开作品与优先队列"],
    isFeatured: false,
  },
];

function planIconFor(tier: PublicPricingPlan["tier"]): LucideIcon {
  if (tier === "pro") return Wallet;
  if (tier === "vip") return Sparkles;
  return Layers3;
}

export function CapabilitiesSection({ standalone = false }: { standalone?: boolean }) {
  return (
    <section className="mk-section mk-services" id="services">
      <div className="mk-container">
        <Chapter code="CAPABILITIES" title="全栈核心能力" />
        <div className="mk-split-head" data-reveal="">
          <h2 className="mk-heading">
            不止做静态页面，
            <br />
            <span>而是交付能跑起来的完整应用</span>
          </h2>
          <p>
            前后端运行、自动真机检查、多模型推理与源码导出全部内置，
            <br />
            让每一次对话产出都更接近真实上线的成品。
            {!standalone && (
              <>
                {" "}
                <Link href="/services" className="mk-inline-more">
                  查看完整服务矩阵 <ArrowUpRight size={14} />
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="mk-bento-grid">
          {capabilities.map(({ title, badge, text, tags, icon: Icon }) => (
            <article key={title} className="mk-bento-card" data-reveal="">
              <div className="mk-bento-top">
                <span className="mk-bento-icon" aria-hidden="true">
                  <Icon size={21} />
                </span>
                <span className="mk-bento-badge" lang="en">{badge}</span>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
              <div className="mk-bento-tags">
                {tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const comparisonRows = [
  { dim: "启动门槛", traditional: "配置 Node / Python / 数据库 / 域名 SSL", lengchuang: "打开浏览器写中文需求即可开工" },
  { dim: "前后端联调", traditional: "前后端分离写接口、排查跨域与构建报错", lengchuang: "云沙箱自动生成 Express/Python + SQLite 并自检" },
  { dim: "上线交付周期", traditional: "数天至数周，修改一次需重新打包部署", lengchuang: "3~10 分钟生成初版，固定公网链接一键热更新" },
  { dim: "源码归属", traditional: "外包交付成本高，SaaS 模板常被锁定", lengchuang: "标准 React + TypeScript 源码随时一键导出" },
];

const hubCards = [
  { title: "真实案例库", desc: "体验 5 个公网在线全栈案例，复制完整提示词一键做同款。", href: "/cases", tag: "在线体验" },
  { title: "工作台演示", desc: "沉浸式感受对话改功能、双端视口切换与固定链接发布。", href: "/workbench", tag: "交互实演" },
  { title: "全栈服务能力", desc: "了解多模型矩阵、Docker 沙箱隔离与自动化浏览器验证。", href: "/services", tag: "技术架构" },
  { title: "零基础教程", desc: "4 套高转化中文提示词公式与常见问题，5 分钟上手。", href: "/tutorials", tag: "新手必看" },
  { title: "会员与价格", desc: "透明按量积分计费（1 元 = 100 积分），支持微信与兑换码。", href: "/pricing", tag: "透明计费" },
  { title: "关于棱创AI", desc: "了解我们的产品理念、技术路线与商务合作方式。", href: "/about", tag: "品牌故事" },
];

export function HomeValueMatrix() {
  return (
    <section className="mk-section mk-value-section" aria-labelledby="mk-value-title">
      <div className="mk-container">
        <div className="mk-center-head" data-reveal="">
          <Chapter code="WHY LENGCHUANG" title="为什么选择棱创AI" />
          <h2 id="mk-value-title" className="mk-heading">
            把数周工程交付，<span>压缩到几分钟对话</span>
          </h2>
          <p>
            面向个体经营者、产品团队与独立开发者，提供真正“能存数据、能过实测、能发公网”的商业级交付体验。
          </p>
        </div>

        <div className="mk-metrics-bar" data-reveal="">
          <div className="mk-metric-item">
            <strong>3~10 min</strong>
            <span>平均生成可交互全栈初版</span>
          </div>
          <div className="mk-metric-item">
            <strong>100%</strong>
            <span>标准源码支持随时 ZIP 导出</span>
          </div>
          <div className="mk-metric-item">
            <strong>3 大引擎</strong>
            <span>DeepSeek · Kimi · 智谱 GLM 自由切换</span>
          </div>
          <div className="mk-metric-item">
            <strong>0 运维</strong>
            <span>自带云沙箱、SQLite 持久化与公网域名</span>
          </div>
        </div>

        <div className="mk-compare-card" data-reveal="">
          <div className="mk-compare-head">
            <span>对比维度</span>
            <span>传统开发 / 外包</span>
            <span className="is-highlight">棱创AI 全栈工作台</span>
          </div>
          {comparisonRows.map((row) => (
            <div key={row.dim} className="mk-compare-row">
              <strong>{row.dim}</strong>
              <span className="is-muted">{row.traditional}</span>
              <span className="is-highlight">
                <Check size={14} aria-hidden="true" />
                {row.lengchuang}
              </span>
            </div>
          ))}
        </div>

        <div className="mk-hub-grid">
          {hubCards.map((item) => (
            <Link key={item.href} href={item.href} className="mk-hub-card" data-reveal="">
              <div className="mk-hub-top">
                <span>{item.tag}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export function AboutAudienceSection() {
  return (
    <section className="mk-section mk-about" id="about">
      <div className="mk-container">
        <Chapter code="WHO IT’S FOR" title="适用场景与关于我们" />
        <div className="mk-about-layout" data-reveal="">
          <div>
            <h2 className="mk-heading">
              不管会不会写代码，
              <br />
              <span>都能把脑子里的工具做出来</span>
            </h2>
          </div>
          <div className="mk-about-text">
            <p>
              很多好点子最后没落地，并不是想得不够清楚，而是卡在「为了一个具体需求，不值当去搭服务器、写接口、调手机兼容」。
            </p>
            <p>
              棱创AI想做的事很简单：把写代码、跑接口、测浏览器、发线上链接这些工程门槛全部包圆，让你把精力留在真正懂的业务和创意上。
            </p>
            <Link href="/cases">
              逛逛真实案例 <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
        <div className="mk-persona-grid">
          {personas.map(({ role, title, text, icon: Icon }) => (
            <article key={role} className="mk-persona-card" data-reveal="">
              <div className="mk-persona-head">
                <span className="mk-persona-icon" aria-hidden="true"><Icon size={18} /></span>
                <small>{role}</small>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function TutorialsFaqSection({ onChoose }: { onChoose: (prompt: string) => void }) {
  return (
    <section className="mk-section" id="tutorials">
      <div className="mk-container">
        <Chapter code="FAQ & GUIDE" title="常见问题与上手" />
        <div className="mk-guide-layout">
          <div data-reveal="">
            <BookOpen className="mk-section-icon" />
            <h2 className="mk-heading">
              第一次用？
              <br />
              <span>你关心的问题都在这里</span>
            </h2>
            <p className="mk-guide-sub">
              关于零代码上手、后端数据存储、版本回滚和源码导出的常见疑问，一页看明白。
            </p>
            <Link href="/tutorials" className="mk-inline-more" style={{ marginTop: 14, display: "inline-flex" }}>
              进入完整提示词教程页 <ArrowUpRight size={15} />
            </Link>
          </div>
          <div className="mk-guides">
            {guides.map(({ title, note, content, sample }, i) => (
              <details key={title} open={i === 0}>
                <summary>
                  <span>
                    <small>{note}</small>
                    {title}
                  </span>
                  <ChevronDown size={19} />
                </summary>
                <p>{content}</p>
                {sample && (
                  <button type="button" className="mk-text-link" onClick={() => onChoose(sample)}>
                    用这条需求试试 <ArrowRight size={15} />
                  </button>
                )}
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function PricingSection({ standalone = false }: { standalone?: boolean }) {
  const [dialogState, setDialogState] = useState<{ view: PricingView; planId?: string } | null>(null);
  const [subscriptions, setSubscriptions] = useState<PublicPricingPlan[]>(fallbackSubscriptions);
  const [pricingSettings, setPricingSettings] = useState({ creditsPerYuan: 100, trialFreeMode: true });

  useEffect(() => {
    let cancelled = false;
    api<PublicPricingResponse>("/api/pricing")
      .then((res) => {
        if (cancelled) return;
        if (res.subscriptions?.length) setSubscriptions(res.subscriptions);
        if (res.settings) {
          setPricingSettings({
            creditsPerYuan: res.settings.creditsPerYuan,
            trialFreeMode: res.settings.trialFreeMode,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="mk-section mk-pricing" id="pricing">
      <div className="mk-container">
        <Chapter code="PRICING" title="价格与用量" />
        <div className="mk-split-head" data-reveal="">
          <h2 className="mk-heading">会员方案<span>与积分套餐</span></h2>
          <p>
            {pricingSettings.trialFreeMode ? (
              <>试运营期间默认开启免费体验，暂不扣积分。<br />支持在线套餐预览、兑换码激活及全系国产模型与全栈沙箱能力。</>
            ) : (
              <>按实际模型 Token 消耗精准计费，1 元 = {pricingSettings.creditsPerYuan} 积分。<br />会员立赠大额通用积分并享模型调用折扣与更高沙箱并发配额。</>
            )}
            {!standalone && (
              <>
                {" "}
                <Link href="/pricing" className="mk-inline-more">
                  查看计费说明 <ArrowUpRight size={14} />
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="mk-plans">
          {subscriptions.map((plan) => {
            const Icon = planIconFor(plan.tier);
            const priceYuan = plan.priceFen / 100;
            const priceLabel = Number.isInteger(priceYuan) ? String(priceYuan) : priceYuan.toFixed(2);
            return (
              <article key={plan.id} className={plan.isFeatured ? "mk-plan mk-plan--featured mk-price-card" : "mk-plan mk-price-card"} data-reveal="">
                <div className="mk-plan-top">
                  <span className="mk-plan-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  {plan.badge && <span className="mk-plan-pill">{plan.badge}</span>}
                </div>
                <h3>
                  <span>{plan.name}</span>
                  {plan.tier && <MembershipBadge tier={plan.tier} />}
                </h3>
                <div className="mk-plan-price">
                  <strong>
                    <span className="mk-plan-currency">¥</span>
                    {priceLabel}
                    <small>{plan.durationDays > 0 ? ` / ${plan.durationDays} 天` : " / 月"}</small>
                  </strong>
                </div>
                <p>{plan.description || ""}</p>
                <ul>
                  {plan.features.map((item) => (
                    <li key={item}>
                      <span className="mk-plan-check" aria-hidden="true"><Check size={12} /></span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                {plan.priceFen === 0 ? (
                  <Link className="mk-plan-cta" href="/#create">
                    开始体验 <ArrowUpRight size={16} />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="mk-plan-cta"
                    onClick={() => setDialogState({ view: "plans", planId: plan.id })}
                  >
                    选择{plan.name} <ArrowRight size={15} />
                  </button>
                )}
              </article>
            );
          })}
        </div>
        <div className="mk-credit-note" data-reveal="">
          <div className="mk-credit-copy">
            <span className="mk-credit-badge">
              {pricingSettings.trialFreeMode ? "试运营免扣积分" : `1 元 = ${pricingSettings.creditsPerYuan} 积分`}
            </span>
            <h3>模型积分怎么用？</h3>
            <p>
              {pricingSettings.trialFreeMode
                ? `试运营期间，平台内置 DeepSeek 和 Kimi 暂不扣积分。正式计费按 1 元 = ${pricingSettings.creditsPerYuan} 积分结算，已支持兑换码立即激活权益。`
                : `按实际 Token 消耗折算积分（1 元 = ${pricingSettings.creditsPerYuan} 积分），可随时按需加购永久有效积分包或使用兑换码激活。`}
            </p>
          </div>
          <button
            type="button"
            className="mk-credit-action"
            aria-haspopup="dialog"
            onClick={() => setDialogState({ view: "credits" })}
          >
            积分充值与兑换 <ArrowRight size={15} />
          </button>
          {dialogState && (
            <PricingDialog
              initialView={dialogState.view}
              initialPlanId={dialogState.planId}
              onClose={() => setDialogState(null)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

export function MarketingDetails({ onChoose }: { onChoose: (prompt: string) => void }) {
  return (
    <>
      <CapabilitiesSection />
      <HomeValueMatrix />
      <AboutAudienceSection />
      <TutorialsFaqSection onChoose={onChoose} />
      <PricingSection />
    </>
  );
}
